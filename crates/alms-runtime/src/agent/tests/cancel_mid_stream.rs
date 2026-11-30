// SPDX-License-Identifier: Apache-2.0

//! A Stop while the answer is streaming keeps the partial answer on reload.
//!
//! Live, the chat keeps the half-written text above "(run cancelled)". The
//! session used to record only `[Run cancelled by user]`: the cancel arm in
//! `call_llm_with_cancellation` dropped the streaming future and the text it
//! had accumulated with it.

use super::base_runtime;
use crate::agent::*;
use crate::events::RuntimeEvent;
use crate::llm_client::LlmClient;
use crate::llm_types::*;
use alms_core::AlmsError;
use alms_session::{Content, Role, SessionConfig, SessionManager};
use alms_test_support::{RawServer, Wire};

const CONTEXT_ID: &str = "test-cancel-mid-stream";
const PARTIAL: &str = "Here is the first half of a long answer";
const THINKING: &str = "Planning the answer";

/// One SSE chunk carrying a reasoning delta, then one carrying the visible
/// text, then the connection held open with no `finish_reason`: the stream
/// is mid-answer for as long as the test needs.
async fn streaming_then_stalling_llm() -> RawServer {
    let chunk = |delta: &str| {
        format!(
            "data: {{\"id\":\"c\",\"object\":\"chat.completion.chunk\",\"created\":0,\
             \"model\":\"m\",\"choices\":[{{\"index\":0,\"delta\":{delta},\
             \"finish_reason\":null}}]}}\n\n"
        )
    };
    let body = format!(
        "{}{}",
        chunk(&format!(
            "{{\"role\":\"assistant\",\"reasoning_content\":\"{THINKING}\"}}"
        )),
        chunk(&format!("{{\"content\":\"{PARTIAL}\"}}")),
    );
    RawServer::serve(vec![vec![
        Wire::Headers {
            status: 200,
            content_type: "text/event-stream",
            content_length: None,
        },
        Wire::Body(body),
        Wire::Hold,
    ]])
    .await
}

fn runtime_for(
    llm: &RawServer,
    cancel_token: tokio_util::sync::CancellationToken,
    tx: tokio::sync::mpsc::UnboundedSender<RuntimeEvent>,
) -> AgentRuntime {
    let llm = LlmClient::new(LlmConfig {
        base_url: llm.base_url(),
        api_key: "dummy-key".to_string(),
        default_model: "test-model".to_string(),
        timeout_secs: 30,
        stream_chunk_timeout_secs: 30,
        ..LlmConfig::default()
    })
    .unwrap();
    AgentRuntime {
        event_sender: Some(tx),
        cancel_token: Some(cancel_token),
        ..base_runtime(llm)
    }
}

fn text_of(content: &Content) -> Option<&str> {
    match content {
        Content::Text(t) => Some(t.as_str()),
        _ => None,
    }
}

#[tokio::test]
async fn cancel_mid_stream_persists_the_partial_answer_before_the_marker() {
    let llm = streaming_then_stalling_llm().await;
    let cancel_token = tokio_util::sync::CancellationToken::new();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let runtime = runtime_for(&llm, cancel_token.clone(), tx);
    let session_manager = SessionManager::new(SessionConfig::default());

    // Press Stop once the visible text has reached the UI.
    let stopper = tokio::spawn(async move {
        while let Some(event) = rx.recv().await {
            if matches!(event, RuntimeEvent::TokenDelta { .. }) {
                cancel_token.cancel();
                return true;
            }
        }
        false
    });

    let result = tokio::time::timeout(
        std::time::Duration::from_secs(20),
        runtime.run(&session_manager, CONTEXT_ID, "write a long answer"),
    )
    .await
    .expect("the cancel must end the run");
    assert!(stopper.await.unwrap(), "the stream reached the UI");
    assert!(
        matches!(result, Err(AlmsError::CancelledWithToolCalls { .. })),
        "got {result:?}"
    );

    let session = session_manager.get_or_create(runtime.agent_id, CONTEXT_ID);
    let history = session_manager.get_history(session.id).unwrap();
    let tail: Vec<(Role, Option<&str>)> = history
        .iter()
        .rev()
        .take(2)
        .rev()
        .map(|m| (m.role, text_of(&m.content)))
        .collect();
    assert_eq!(
        tail,
        vec![
            (Role::Assistant, Some(PARTIAL)),
            (Role::Assistant, Some("[Run cancelled by user]")),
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
    let assistant: Vec<&str> = context
        .iter()
        .filter(|m| m.role == "assistant")
        .filter_map(|m| m.content.as_deref())
        .collect();
    assert_eq!(
        assistant,
        vec![format!("{PARTIAL}\n\n[Run cancelled by user]")],
        "context: {context:?}"
    );
}

/// A cancel before anything streamed records the marker alone, as before.
#[tokio::test]
async fn cancel_before_any_delta_records_only_the_marker() {
    let llm = RawServer::serve(vec![vec![Wire::Hold]]).await;
    let cancel_token = tokio_util::sync::CancellationToken::new();
    let (tx, _rx) = tokio::sync::mpsc::unbounded_channel();
    let runtime = runtime_for(&llm, cancel_token.clone(), tx);
    let session_manager = SessionManager::new(SessionConfig::default());

    let canceller = {
        let token = cancel_token.clone();
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            token.cancel();
        })
    };
    let result = tokio::time::timeout(
        std::time::Duration::from_secs(20),
        runtime.run(&session_manager, CONTEXT_ID, "hello"),
    )
    .await
    .expect("the cancel must end the run");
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
    assert_eq!(assistant, vec![Some("[Run cancelled by user]")]);
}
