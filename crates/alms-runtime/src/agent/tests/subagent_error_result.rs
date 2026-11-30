// SPDX-License-Identifier: Apache-2.0

//! #214 (#920 decision): a subagent's provider error reaches the parent's
//! tool result as `<label> (<provider>, HTTP <status>): <provider message>` — the same
//! text in the live `tool_end`, the persisted tool-result row and the next
//! LLM request — and never the provider's raw envelope.

use super::base_runtime;
use crate::agent::*;
use crate::events::RuntimeEvent;
use crate::llm_client::LlmClient;
use crate::llm_types::*;
use alms_core::AlmsError;
use alms_sandbox::error::SandboxResult;
use alms_sandbox::{SandboxError, Tool};
use alms_session::{Content, SessionConfig, SessionManager};
use alms_test_support::{Canned, ScriptedLlm};
use serde_json::Value;

const OPENROUTER_400: &str = r#"{"error":{"message":"anthropic/claude-does-not-exist is not a valid model ID","code":400},"user_id":"user_2dTsecretAccount"}"#;
const EXPECTED: &str = "LLM request rejected (openrouter, HTTP 400): anthropic/claude-does-not-exist is not a valid model ID";

/// Stands in for `invoke_agent` whose subagent's LLM call was rejected:
/// the typed error crosses the sandbox boundary exactly as in production.
#[derive(Debug)]
struct FailingSubagentTool;

#[async_trait::async_trait]
impl Tool for FailingSubagentTool {
    fn name(&self) -> &str {
        "mock_invoke_agent"
    }
    fn description(&self) -> &str {
        "test"
    }
    fn parameters(&self) -> Value {
        serde_json::json!({"type": "object", "properties": {}})
    }
    async fn execute(&self, _params: Value) -> SandboxResult<Value> {
        Err(SandboxError::from(AlmsError::llm_api_error(
            "openrouter",
            400,
            OPENROUTER_400,
        )))
    }
    fn is_builtin(&self) -> bool {
        false
    }
}

#[tokio::test]
async fn subagent_provider_error_reaches_the_parent_as_label_and_message() {
    let tool_call = concat!(
        "data: {\"id\":\"t1\",\"object\":\"chat.completion.chunk\",\"created\":1,",
        "\"model\":\"m\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",",
        "\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"type\":\"function\",",
        "\"function\":{\"name\":\"mock_invoke_agent\",\"arguments\":\"{}\"}}]},",
        "\"finish_reason\":\"tool_calls\"}]}\n\n",
        "data: [DONE]\n\n"
    );
    let reply = concat!(
        "data: {\"id\":\"t2\",\"object\":\"chat.completion.chunk\",\"created\":2,",
        "\"model\":\"m\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",",
        "\"content\":\"The subagent failed.\"},\"finish_reason\":\"stop\"}]}\n\n",
        "data: [DONE]\n\n"
    );
    let llm = ScriptedLlm::in_order(vec![Canned::sse(tool_call), Canned::sse(reply)]).await;
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let tools = crate::tools::ToolRegistry::new();
    tools.register(std::sync::Arc::new(FailingSubagentTool));
    let runtime = AgentRuntime {
        config: AgentConfig {
            posture: Posture::FullControl,
            ..AgentConfig::default()
        },
        tools,
        event_sender: Some(tx),
        ..base_runtime(
            LlmClient::new(LlmConfig {
                base_url: llm.base_url(),
                api_key: "dummy-key".to_string(),
                default_model: "test-model".to_string(),
                timeout_secs: 5,
                stream_chunk_timeout_secs: 5,
                ..LlmConfig::default()
            })
            .unwrap(),
        )
    };
    let session_manager = SessionManager::new(SessionConfig::default());

    runtime
        .run(&session_manager, "test-subagent-error", "delegate this")
        .await
        .expect("the parent run itself succeeds");

    // Live: the tool block's `tool_end` payload.
    let mut tool_end_error = None;
    while let Ok(event) = rx.try_recv() {
        if let RuntimeEvent::ToolEnd { ok, result, .. } = event {
            assert!(!ok);
            tool_end_error = result["error"].as_str().map(str::to_string);
        }
    }
    assert_eq!(tool_end_error.as_deref(), Some(EXPECTED), "live tool_end");

    // Reload: the persisted tool-result row.
    let session = session_manager.get_or_create(runtime.agent_id, "test-subagent-error");
    let history = session_manager.get_history(session.id).unwrap();
    let persisted: Vec<&Value> = history
        .iter()
        .filter_map(|m| match &m.content {
            Content::ToolResult { result, .. } => Some(result),
            _ => None,
        })
        .collect();
    assert_eq!(persisted.len(), 1, "{history:#?}");
    let persisted_text = persisted[0]
        .as_str()
        .map(str::to_string)
        .unwrap_or_else(|| persisted[0].to_string());
    assert!(
        persisted_text.contains(&format!("Error: {EXPECTED}")),
        "persisted tool result: {persisted_text}"
    );
    let wire = serde_json::to_string(&history).unwrap();
    assert!(!wire.contains("user_2dT"), "no envelope in history: {wire}");

    // What the parent model read on its next turn.
    let bodies = llm.request_bodies().await;
    assert_eq!(bodies.len(), 2);
    assert!(
        bodies[1].contains("is not a valid model ID") && !bodies[1].contains("user_2dT"),
        "second request: {}",
        bodies[1]
    );
}
