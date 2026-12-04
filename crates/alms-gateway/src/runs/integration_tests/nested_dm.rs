// SPDX-License-Identifier: Apache-2.0

//! A DM started from inside another DM: where its end is reported.
//!
//! Browser-test shape: the user asks Lead (web chat) for work; Lead DMs
//! Reviewer, and from inside that DM Lead DMs Coder. When the Coder DM ends,
//! its outcome must reach the web chat the chain started from. Before the
//! fix the bus recorded the Lead<->Reviewer DM session as Lead's source for
//! the Coder DM, so the end was routed onto a `dm:` session, where a run
//! cannot even start: the shared DM session is keyed `(nil, ctx)`, and
//! `get_or_create_with_id` refuses to hand it to Lead under another
//! context ("already registered for another context"). The web chat got
//! only the banner.

use super::{marker_of_type, seed_agent, test_app_state_with_mock_llm};
use crate::server::AppState;
use alms_coordinator::message_bus::MessageSource;
use alms_core::{AgentId, Run, SessionId};
use alms_tools::MessageSender;
use alms_tools::message_sender::ConversationEndReason;
use std::time::Duration;
use tokio::sync::mpsc;

/// Wait until every run on `session_id` is terminal, then return them.
async fn settled_runs(state: &AppState, session_id: SessionId) -> Vec<Run> {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    loop {
        let runs = state.run_manager.list_by_session(session_id, 10);
        if runs.iter().all(|run| run.status().is_terminal()) {
            return runs;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "timed out waiting for runs on {session_id:?} to settle: {runs:?}"
        );
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
}

/// Which side ends the nested Lead<->Coder DM.
#[derive(Clone, Copy, Debug)]
enum Ender {
    /// Lead ends it: Lead's report is its self-notification.
    Lead,
    /// Coder ends it: Lead's report is the peer notification.
    Coder,
}

/// Lead (web chat) -> Reviewer, then from inside dm:lead:reviewer
/// Lead -> Coder; `ender` ends the Coder DM and the end triggers run through
/// `run_trigger_loop`. Lead's report must run once on the web chat, with
/// the #1215/#1218 banner marker suppressed there (the run is the visible
/// notification), and no run may land on either `dm:` session.
async fn assert_nested_dm_end_reports_to_web_chat(ender: Ender) {
    let (state, shutdown_token, _cr, mut trigger_rx, _dr) = test_app_state_with_mock_llm();
    let lead_id = seed_agent(&state, "lead");
    let reviewer_id = seed_agent(&state, "reviewer");
    let coder_id = seed_agent(&state, "coder");

    let web_session_id = state.session_manager.get_or_create(lead_id, "web").id;

    let outer = state
        .message_bus
        .send(
            "lead",
            lead_id,
            "reviewer",
            reviewer_id,
            "please review",
            Some(web_session_id),
        )
        .await
        .expect("outer send must succeed");
    let outer_dm = outer.session_id;

    // Lead's run on the Lead<->Reviewer DM sends to Coder.
    let inner = state
        .message_bus
        .send(
            "lead",
            lead_id,
            "coder",
            coder_id,
            "please fix the floats; do not commit",
            Some(outer_dm),
        )
        .await
        .expect("nested send must succeed");
    let inner_dm = inner.session_id;

    // Drop the two delivery triggers (reviewer's and coder's DM runs); this
    // test is about where the end goes.
    while trigger_rx.try_recv().is_ok() {}

    let ((from, from_id), (to, to_id)): ((&str, AgentId), (&str, AgentId)) = match ender {
        Ender::Lead => (("lead", lead_id), ("coder", coder_id)),
        Ender::Coder => (("coder", coder_id), ("lead", lead_id)),
    };
    state
        .message_bus
        .end_conversation(from, from_id, to, to_id, ConversationEndReason::Ignored)
        .await
        .expect("end must succeed");

    let mut ended = Vec::new();
    while let Ok(trigger) = trigger_rx.try_recv() {
        if matches!(trigger.source, MessageSource::ConversationEnded { .. }) {
            ended.push(trigger);
        }
    }
    let lead_trigger = ended
        .iter()
        .find(|t| t.agent_id == lead_id)
        .expect("lead started the nested DM from a chain with an origin, so it is notified");
    let (lead_target, lead_target_ctx) = (lead_trigger.session_id, lead_trigger.context_id.clone());

    let (replay_tx, replay_rx) = mpsc::channel(8);
    for trigger in ended {
        replay_tx.send(trigger).await.unwrap();
    }
    drop(replay_tx);
    crate::runs::notifications::run_trigger_loop(replay_rx, state.clone()).await;

    let web_runs = settled_runs(&state, web_session_id).await;
    let outer_runs = settled_runs(&state, outer_dm).await;
    let inner_runs = settled_runs(&state, inner_dm).await;

    assert!(
        outer_runs.is_empty() && inner_runs.is_empty(),
        "{ender:?} ends: no end-notification run may land on a dm: session; \
         outer: {outer_runs:?}, inner: {inner_runs:?}, web chat: {web_runs:?}"
    );
    assert_eq!(
        web_runs.len(),
        1,
        "{ender:?} ends: exactly one report run on the web chat; got {web_runs:?}"
    );
    assert_eq!(
        web_runs[0].status(),
        alms_core::RunStatus::Completed,
        "{ender:?} ends: the web-chat report run must complete; got {:?}",
        web_runs[0]
    );
    assert_eq!(
        lead_target, web_session_id,
        "{ender:?} ends: lead's notification must target the web chat the chain \
         started from, not context {lead_target_ctx:?}"
    );
    assert!(
        web_runs[0].input.contains("coder"),
        "{ender:?} ends: the report run is about the Coder DM; input: {}",
        web_runs[0].input
    );
    // Before the fix the banner marker was ALL the web chat got. Now the run
    // is the visible notification there, so the marker is suppressed, as for
    // a single DM (#1215 / #1218).
    assert!(
        marker_of_type(&state, web_session_id, "dm_ended_notification").is_none(),
        "{ender:?} ends: the run is the notification on the web chat, so no banner \
         marker is persisted there"
    );

    shutdown_token.cancel();
}

/// Lead ends the nested Coder DM: its self-notification reports on the web
/// chat.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn nested_dm_end_reports_to_the_web_chat_it_started_from() {
    assert_nested_dm_end_reports_to_web_chat(Ender::Lead).await;
}

/// Coder ends the nested DM: Lead's peer notification reports on the web
/// chat.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn nested_dm_peer_end_reports_to_the_web_chat_it_started_from() {
    assert_nested_dm_end_reports_to_web_chat(Ender::Coder).await;
}
