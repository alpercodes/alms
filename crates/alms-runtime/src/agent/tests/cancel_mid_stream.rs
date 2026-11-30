// SPDX-License-Identifier: Apache-2.0

//! A Stop (or a stream fault) while the answer is streaming keeps the
//! partial answer on reload.
//!
//! Live, the chat keeps the half-written text above "(run cancelled)". The
//! session used to record only `[Run cancelled by user]`: the cancel arm in
//! `call_llm_with_cancellation` dropped the streaming future and the text it
//! had accumulated with it. A stream that faulted mid-answer lost its text
//! the same way, leaving only `[Run failed: …]`.

use super::base_runtime;
use crate::agent::*;
use crate::events::RuntimeEvent;
use crate::llm_client::LlmClient;
use crate::llm_types::*;
use alms_core::{AgentId, AlmsError, SessionId};
use alms_session::{Content, Message, Role, SessionConfig, SessionManager};
use alms_test_support::{RawServer, Wire};

const CONTEXT_ID: &str = "test-cancel-mid-stream";
const PARTIAL: &str = "Here is the first half of a long answer";
const THINKING: &str = "Planning the answer";
const CANCELLED: &str = "[Run cancelled by user]";

/// One OpenAI-style SSE chunk with the given `delta` object and no
/// `finish_reason`.
fn chunk(delta: &str) -> String {
    format!(
        "data: {{\"id\":\"c\",\"object\":\"chat.completion.chunk\",\"created\":0,\
         \"model\":\"m\",\"choices\":[{{\"index\":0,\"delta\":{delta},\
         \"finish_reason\":null}}]}}\n\n"
    )
}

fn reasoning_chunk() -> String {
    chunk(&format!(
        "{{\"role\":\"assistant\",\"reasoning_content\":\"{THINKING}\"}}"
    ))
}

fn text_chunk() -> String {
    chunk(&format!("{{\"content\":\"{PARTIAL}\"}}"))
}

/// Serve `chunks`, then hold the connection open: the stream stays
/// mid-answer until the client cancels or its chunk timeout fires.
async fn stalling_llm(chunks: &[String]) -> RawServer {
    RawServer::serve(vec![vec![
        Wire::Headers {
            status: 200,
            content_type: "text/event-stream",
            content_length: None,
        },
        Wire::Body(chunks.concat()),
        Wire::Hold,
    ]])
    .await
}

fn runtime_for(
    llm: &RawServer,
    cancel_token: tokio_util::sync::CancellationToken,
    tx: tokio::sync::mpsc::UnboundedSender<RuntimeEvent>,
    stream_chunk_timeout_secs: u64,
) -> AgentRuntime {
    let llm = LlmClient::new(LlmConfig {
        base_url: llm.base_url(),
        api_key: "dummy-key".to_string(),
        default_model: "test-model".to_string(),
        timeout_secs: 30,
        stream_chunk_timeout_secs,
        ..LlmConfig::default()
    })
    .unwrap();
    AgentRuntime {
        event_sender: Some(tx),
        cancel_token: Some(cancel_token),
        ..base_runtime(llm)
    }
}

/// Press Stop on the first event `trigger` accepts. Resolves to whether it
/// fired.
fn stop_on(
    mut rx: tokio::sync::mpsc::UnboundedReceiver<RuntimeEvent>,
    cancel_token: tokio_util::sync::CancellationToken,
    trigger: fn(&RuntimeEvent) -> bool,
) -> tokio::task::JoinHandle<bool> {
    tokio::spawn(async move {
        while let Some(event) = rx.recv().await {
            if trigger(&event) {
                cancel_token.cancel();
                return true;
            }
        }
        false
    })
}

fn on_token(event: &RuntimeEvent) -> bool {
    matches!(event, RuntimeEvent::TokenDelta { .. })
}

fn on_reasoning(event: &RuntimeEvent) -> bool {
    matches!(event, RuntimeEvent::ReasoningDelta { .. })
}

async fn bounded<T>(fut: impl std::future::Future<Output = T>) -> T {
    tokio::time::timeout(std::time::Duration::from_secs(20), fut)
        .await
        .expect("the run must end")
}

fn text_of(content: &Content) -> Option<&str> {
    match content {
        Content::Text(t) => Some(t.as_str()),
        _ => None,
    }
}

fn last_two(history: &[Message]) -> Vec<(Role, Option<&str>)> {
    history[history.len() - 2..]
        .iter()
        .map(|m| (m.role, text_of(&m.content)))
        .collect()
}

fn assistant_texts(context: &[LlmMessage]) -> Vec<&str> {
    context
        .iter()
        .filter(|m| m.role == "assistant")
        .filter_map(|m| m.content.as_deref())
        .collect()
}

#[tokio::test]
async fn cancel_mid_stream_persists_the_partial_answer_before_the_marker() {
    let llm = stalling_llm(&[reasoning_chunk(), text_chunk()]).await;
    let cancel_token = tokio_util::sync::CancellationToken::new();
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
    let runtime = runtime_for(&llm, cancel_token.clone(), tx, 30);
    let session_manager = SessionManager::new(SessionConfig::default());
    let stopper = stop_on(rx, cancel_token, on_token);

    let result = bounded(runtime.run(&session_manager, CONTEXT_ID, "write a long answer")).await;
    assert!(stopper.await.unwrap(), "the stream reached the UI");
    assert!(
        matches!(result, Err(AlmsError::CancelledWithToolCalls { .. })),
        "got {result:?}"
    );

    let session = session_manager.get_or_create(runtime.agent_id, CONTEXT_ID);
    let history = session_manager.get_history(session.id).unwrap();
    assert_eq!(
        last_two(&history),
        vec![
            (Role::Assistant, Some(PARTIAL)),
            (Role::Assistant, Some(CANCELLED)),
        ],
        "a reload shows the partial answer above the cancel marker"
    );
    let partial = &history[history.len() - 2];
    assert_eq!(
        partial.metadata.as_ref().unwrap()["reasoning_blocks"][0]["text"],
        THINKING,
        "the reasoning shown live is kept for the reload's thinking panel"
    );

    // The next turn's context reads the truncated answer marked as
    // cancelled: one assistant turn, partial text then the marker.
    let context = runtime
        .build_context(&session_manager, &session.id, CONTEXT_ID, "go on")
        .await
        .unwrap();
    assert_eq!(
        assistant_texts(&context),
        vec![format!("{PARTIAL}\n\n{CANCELLED}")],
        "context: {context:?}"
    );
}

/// A cancel before anything streamed records the marker alone, as before.
#[tokio::test]
async fn cancel_before_any_delta_records_only_the_marker() {
    let llm = RawServer::serve(vec![vec![Wire::Hold]]).await;
    let cancel_token = tokio_util::sync::CancellationToken::new();
    let (tx, _rx) = tokio::sync::mpsc::unbounded_channel();
    let runtime = runtime_for(&llm, cancel_token.clone(), tx, 30);
    let session_manager = SessionManager::new(SessionConfig::default());

    let canceller = {
        let token = cancel_token.clone();
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            token.cancel();
        })
    };
    let result = bounded(runtime.run(&session_manager, CONTEXT_ID, "hello")).await;
    canceller.await.unwrap();
    assert!(
        matches!(result, Err(AlmsError::CancelledWithToolCalls { .. })),
        "got {result:?}"
    );

    let session = session_manager.get_or_create(runtime.agent_id, CONTEXT_ID);
    let history = session_manager.get_history(session.id).unwrap();
    let assistant: Vec<Option<&str>> = history
        .iter()
        .filter(|m| m.role == Role::Assistant)
        .map(|m| text_of(&m.content))
        .collect();
    assert_eq!(assistant, vec![Some(CANCELLED)]);
}

/// A Stop during the thinking phase, before any visible text: the reasoning
/// is kept as the existing reasoning-only row (empty text plus
/// `reasoning_blocks`) for the reload's thinking panel, and the next
/// context, which drops empty rows, holds the marker alone.
#[tokio::test]
async fn cancel_during_reasoning_keeps_a_reasoning_only_row() {
    let llm = stalling_llm(&[reasoning_chunk()]).await;
    let cancel_token = tokio_util::sync::CancellationToken::new();
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
    let runtime = runtime_for(&llm, cancel_token.clone(), tx, 30);
    let session_manager = SessionManager::new(SessionConfig::default());
    let stopper = stop_on(rx, cancel_token, on_reasoning);

    let result = bounded(runtime.run(&session_manager, CONTEXT_ID, "think hard")).await;
    assert!(stopper.await.unwrap(), "the reasoning reached the UI");
    assert!(
        matches!(result, Err(AlmsError::CancelledWithToolCalls { .. })),
        "got {result:?}"
    );

    let session = session_manager.get_or_create(runtime.agent_id, CONTEXT_ID);
    let history = session_manager.get_history(session.id).unwrap();
    assert_eq!(
        last_two(&history),
        vec![
            (Role::Assistant, Some("")),
            (Role::Assistant, Some(CANCELLED))
        ],
    );
    assert_eq!(
        history[history.len() - 2].metadata.as_ref().unwrap()["reasoning_blocks"][0]["text"],
        THINKING,
    );

    let context = runtime
        .build_context(&session_manager, &session.id, CONTEXT_ID, "go on")
        .await
        .unwrap();
    assert_eq!(
        assistant_texts(&context),
        vec![CANCELLED],
        "context: {context:?}"
    );
}

/// A tool call still streaming when Stop lands never ran, so it is not
/// stored: no `ToolCall` row, and nothing the next context would rebuild as
/// an interrupted call. The text streamed alongside it is kept.
#[tokio::test]
async fn cancel_with_a_half_streamed_tool_call_stores_only_the_text() {
    // The tool-call delta goes out first, so by the time the text delta
    // triggers the Stop the stream has already accumulated it.
    let tool_delta = chunk(
        "{\"role\":\"assistant\",\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\
         \"type\":\"function\",\"function\":{\"name\":\"echo\",\
         \"arguments\":\"{\\\"text\\\":\\\"hal\"}}]}",
    );
    let llm = stalling_llm(&[tool_delta, text_chunk()]).await;
    let cancel_token = tokio_util::sync::CancellationToken::new();
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
    let runtime = runtime_for(&llm, cancel_token.clone(), tx, 30);
    let session_manager = SessionManager::new(SessionConfig::default());
    let stopper = stop_on(rx, cancel_token, on_token);

    let result = bounded(runtime.run(&session_manager, CONTEXT_ID, "use a tool")).await;
    assert!(stopper.await.unwrap(), "the stream reached the UI");
    assert!(
        matches!(result, Err(AlmsError::CancelledWithToolCalls { ref tool_calls }) if tool_calls.is_empty()),
        "got {result:?}"
    );

    let session = session_manager.get_or_create(runtime.agent_id, CONTEXT_ID);
    let history = session_manager.get_history(session.id).unwrap();
    assert!(
        !history.iter().any(|m| matches!(
            m.content,
            Content::ToolCall { .. } | Content::ToolResult { .. }
        )),
        "no tool row may be stored for a call that never ran: {history:#?}"
    );
    assert_eq!(
        last_two(&history),
        vec![
            (Role::Assistant, Some(PARTIAL)),
            (Role::Assistant, Some(CANCELLED)),
        ],
    );

    let context = runtime
        .build_context(&session_manager, &session.id, CONTEXT_ID, "go on")
        .await
        .unwrap();
    assert!(
        context
            .iter()
            .all(|m| m.tool_calls.is_none() && m.role != "tool"),
        "no tool call or synthetic interrupted result in the next context: {context:?}"
    );
    assert_eq!(
        assistant_texts(&context),
        vec![format!("{PARTIAL}\n\n{CANCELLED}")],
    );
}

/// In a DM session the partial takes the DM reasoning shape (`Role::User`,
/// `message_type: "reasoning"`, the agent's own `from_agent` and `run_id`),
/// like any mid-run text there. The agent's own next context merges it with
/// the marker; the peer's context does not contain it.
#[tokio::test]
async fn cancel_mid_stream_in_a_dm_stores_the_partial_as_reasoning() {
    let llm = stalling_llm(&[text_chunk()]).await;
    let cancel_token = tokio_util::sync::CancellationToken::new();
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
    let run_id = alms_core::RunId::new();
    let bob = AgentRuntime {
        agent_name: Some("bob".to_string()),
        dm_implicit_reply: true,
        run_id: Some(run_id),
        ..runtime_for(&llm, cancel_token.clone(), tx, 30)
    };
    let session_manager = SessionManager::new(SessionConfig::default());
    let dm_context = "dm:alice:bob";
    let session_id = SessionId::deterministic_dm("alice", "bob");
    let _ = session_manager.get_or_create_shared(session_id, dm_context);
    session_manager
        .append_message(
            session_id,
            Message {
                id: uuid::Uuid::new_v4().to_string(),
                role: Role::User,
                content: Content::Text("Tell me a long story".to_string()),
                timestamp: alms_core::Timestamp::now(),
                metadata: Some(serde_json::json!({
                    "from_agent": "alice",
                    "from_agent_id": AgentId::new().0.to_string(),
                    "message_type": "dm",
                })),
            },
        )
        .unwrap();
    let stopper = stop_on(rx, cancel_token, on_token);

    let result = bounded(bob.run_on_session(
        &session_manager,
        session_id,
        dm_context,
        "Tell me a long story",
    ))
    .await;
    assert!(stopper.await.unwrap(), "the stream reached the UI");
    assert!(
        matches!(result, Err(AlmsError::CancelledWithToolCalls { .. })),
        "got {result:?}"
    );

    let history = session_manager.get_history(session_id).unwrap();
    assert_eq!(
        last_two(&history),
        vec![(Role::User, Some(PARTIAL)), (Role::User, Some(CANCELLED))],
        "DM rows are all Role::User"
    );
    let partial_meta = history[history.len() - 2].metadata.as_ref().unwrap();
    assert_eq!(partial_meta["message_type"], "reasoning");
    assert_eq!(partial_meta["from_agent"], "bob");
    assert_eq!(partial_meta["run_id"], run_id.0.to_string());
    let marker_meta = history[history.len() - 1].metadata.as_ref().unwrap();
    assert_eq!(marker_meta["from_agent"], "bob");

    let own = bob
        .build_context(&session_manager, &session_id, dm_context, "")
        .await
        .unwrap();
    assert_eq!(
        assistant_texts(&own),
        vec![format!("{PARTIAL}\n\n{CANCELLED}")],
        "bob's own context: {own:?}"
    );

    let (alice_tx, _alice_rx) = tokio::sync::mpsc::unbounded_channel();
    let alice = AgentRuntime {
        agent_name: Some("alice".to_string()),
        ..runtime_for(
            &llm,
            tokio_util::sync::CancellationToken::new(),
            alice_tx,
            30,
        )
    };
    let peer = alice
        .build_context(&session_manager, &session_id, dm_context, "")
        .await
        .unwrap();
    assert!(
        peer.iter()
            .all(|m| !m.content.as_deref().unwrap_or("").contains(PARTIAL)),
        "the peer's context must not carry bob's partial: {peer:?}"
    );
}

/// A stream that faults mid-answer (here a chunk stall) and is not rescued
/// by the buffered fallback (the scripted server answers the re-issue with
/// the same stalled event stream, so it fails too) keeps
/// its partial ahead of the `[Run failed: …]` marker, as a cancel does. No
/// `StreamReset` went out, so the partial is what the UI still shows.
#[tokio::test]
async fn stream_failure_mid_answer_persists_the_partial_before_the_failure_marker() {
    let llm = stalling_llm(&[text_chunk()]).await;
    let (tx, _rx) = tokio::sync::mpsc::unbounded_channel();
    let runtime = runtime_for(&llm, tokio_util::sync::CancellationToken::new(), tx, 1);
    let session_manager = SessionManager::new(SessionConfig::default());

    let result = bounded(runtime.run(&session_manager, CONTEXT_ID, "write a long answer")).await;
    assert!(
        matches!(result, Err(AlmsError::FailedWithToolCalls { .. })),
        "got {result:?}"
    );

    let session = session_manager.get_or_create(runtime.agent_id, CONTEXT_ID);
    let history = session_manager.get_history(session.id).unwrap();
    let tail = last_two(&history);
    assert_eq!(tail[0], (Role::Assistant, Some(PARTIAL)), "{history:#?}");
    assert_eq!(tail[1].0, Role::Assistant);
    let marker = tail[1].1.expect("text marker");
    assert!(marker.starts_with("[Run failed:"), "{marker}");

    let context = runtime
        .build_context(&session_manager, &session.id, CONTEXT_ID, "go on")
        .await
        .unwrap();
    assert_eq!(
        assistant_texts(&context),
        vec![format!("{PARTIAL}\n\n{marker}")],
    );
}
