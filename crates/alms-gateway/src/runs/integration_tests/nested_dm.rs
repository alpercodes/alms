// SPDX-License-Identifier: Apache-2.0

//! DM chains started from a web chat: where their ends are reported, and
//! that sibling DMs report once, together.
//!
//! Browser-test shape: the user asks Lead (web chat) for work; Lead DMs
//! Reviewer, and from inside that DM Lead DMs Coder. Both DMs carry the web
//! chat as Lead's source (#221): before that the bus recorded the
//! Lead<->Reviewer DM session as Lead's source for the Coder DM, so the end
//! was routed onto a `dm:` session, where a run cannot even start (the
//! shared DM session is keyed `(nil, ctx)`, and `get_or_create_with_id`
//! refuses to hand it to Lead under another context), and the web chat got
//! only the banner.
//!
//! Since DM-chain PR-D the first of the two ends no longer reports on its
//! own while the other DM is still working: it is held (banner only), and
//! the last end runs one report with both conversations.

use super::dm_end::seed_dm_run;
use super::{drain_events, subscribe_session};
use super::{marker_of_type, seed_agent, test_app_state_with_mock_llm};
use crate::runs::dm_holds::{HOLD_MAX_SECS, HeldDmEnds, HoldClock};
use crate::server::AppState;
use alms_coordinator::message_bus::{MessageSource, RunTrigger};
use alms_core::{AgentId, Run, SessionId};
use alms_tools::MessageSender;
use alms_tools::message_sender::ConversationEndReason;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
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

/// Drain the bus's pending triggers, keep the `ConversationEnded` ones, run
/// them through the real `run_trigger_loop`, and return them.
async fn deliver_end_triggers(
    state: &AppState,
    trigger_rx: &mut mpsc::Receiver<RunTrigger>,
) -> Vec<RunTrigger> {
    let mut ended = Vec::new();
    while let Ok(trigger) = trigger_rx.try_recv() {
        if matches!(trigger.source, MessageSource::ConversationEnded { .. }) {
            ended.push(trigger);
        }
    }
    let (replay_tx, replay_rx) = mpsc::channel(8);
    for trigger in ended.clone() {
        replay_tx.send(trigger).await.unwrap();
    }
    drop(replay_tx);
    crate::runs::notifications::run_trigger_loop(replay_rx, state.clone()).await;
    ended
}

/// The `source` of every `run_created` event received so far.
fn run_created_sources(events: &mut crate::server::ManagedSubscription<SessionId>) -> Vec<String> {
    drain_events(events)
        .into_iter()
        .filter(|e| e.event_type == "run_created")
        .filter_map(|e| {
            e.data
                .get("source")
                .and_then(|s| s.as_str())
                .map(String::from)
        })
        .collect()
}

/// A hold registry whose clock the test advances by hand.
fn manual_clock_holds() -> (Arc<HeldDmEnds>, Arc<AtomicU64>) {
    let base = Instant::now();
    let offset = Arc::new(AtomicU64::new(0));
    let reading = Arc::clone(&offset);
    let clock: HoldClock =
        Arc::new(move || base + Duration::from_secs(reading.load(Ordering::SeqCst)));
    (Arc::new(HeldDmEnds::with_clock(clock)), offset)
}

/// Lead, Reviewer and Coder; Lead's web chat; Lead -> Reviewer from the web
/// chat; from inside that DM Lead -> Coder; and Lead's DM run on the
/// Reviewer DM recorded as sending Coder the fix list. Delivery triggers
/// are dropped: the tests are about where the ends go.
struct Chain {
    state: AppState,
    shutdown: tokio_util::sync::CancellationToken,
    trigger_rx: mpsc::Receiver<RunTrigger>,
    lead: AgentId,
    reviewer: AgentId,
    coder: AgentId,
    web: SessionId,
    reviewer_dm: SessionId,
    coder_dm: SessionId,
}

impl Chain {
    async fn start(holds: Option<Arc<HeldDmEnds>>) -> Self {
        Self::start_with(holds, false).await
    }

    /// [`Self::start`], optionally after an earlier Lead<->Reviewer
    /// conversation from the web chat that has already ended and been
    /// reported: "an old topic", with Lead sending "an old action" to
    /// Archivist from inside it.
    async fn start_with(
        holds: Option<Arc<HeldDmEnds>>,
        earlier_reviewer_conversation: bool,
    ) -> Self {
        let (mut state, shutdown, _cr, mut trigger_rx, _dr) = test_app_state_with_mock_llm();
        if let Some(holds) = holds {
            state.held_dm_ends = holds;
        }
        let lead = seed_agent(&state, "lead");
        let reviewer = seed_agent(&state, "reviewer");
        let coder = seed_agent(&state, "coder");
        let web = state.session_manager.get_or_create(lead, "web").id;

        if earlier_reviewer_conversation {
            let pause = || std::thread::sleep(Duration::from_millis(5));
            let dm = state
                .message_bus
                .send(
                    "lead",
                    lead,
                    "reviewer",
                    reviewer,
                    "an old topic",
                    Some(web),
                )
                .await
                .expect("earlier send")
                .session_id;
            seed_dm_run(
                &state,
                dm,
                lead,
                "lead",
                &[(
                    "send_message",
                    serde_json::json!({"to": "archivist", "message": "an old action"}),
                    Some(serde_json::json!({"delivered": true})),
                )],
            );
            pause();
            state
                .message_bus
                .end_conversation(
                    "lead",
                    lead,
                    "reviewer",
                    reviewer,
                    ConversationEndReason::Ignored,
                )
                .await
                .expect("earlier end");
            deliver_end_triggers(&state, &mut trigger_rx).await;
            settled_runs(&state, web).await;
            pause();
        }

        let reviewer_dm = state
            .message_bus
            .send(
                "lead",
                lead,
                "reviewer",
                reviewer,
                "please review calc.py",
                Some(web),
            )
            .await
            .expect("outer send must succeed")
            .session_id;
        let coder_dm = state
            .message_bus
            .send(
                "lead",
                lead,
                "coder",
                coder,
                "please fix the floats; do not commit",
                Some(reviewer_dm),
            )
            .await
            .expect("nested send must succeed")
            .session_id;
        seed_dm_run(
            &state,
            reviewer_dm,
            lead,
            "lead",
            &[(
                "send_message",
                serde_json::json!({"to": "coder", "message": "please fix the floats; do not commit"}),
                Some(serde_json::json!({"delivered": true})),
            )],
        );
        while trigger_rx.try_recv().is_ok() {}

        Self {
            state,
            shutdown,
            trigger_rx,
            lead,
            reviewer,
            coder,
            web,
            reviewer_dm,
            coder_dm,
        }
    }

    /// Lead ends its DM with Reviewer and the end triggers are delivered.
    async fn lead_ends_reviewer_dm(&mut self) -> Vec<RunTrigger> {
        self.state
            .message_bus
            .end_conversation(
                "lead",
                self.lead,
                "reviewer",
                self.reviewer,
                ConversationEndReason::Ignored,
            )
            .await
            .expect("end must succeed");
        deliver_end_triggers(&self.state, &mut self.trigger_rx).await
    }

    /// `ender` ends the Lead<->Coder DM with `reason`; triggers delivered.
    async fn coder_dm_ends(
        &mut self,
        ender: Ender,
        reason: ConversationEndReason,
    ) -> Vec<RunTrigger> {
        let ((from, from_id), (to, to_id)) = match ender {
            Ender::Lead => (("lead", self.lead), ("coder", self.coder)),
            Ender::Coder => (("coder", self.coder), ("lead", self.lead)),
        };
        self.state
            .message_bus
            .end_conversation(from, from_id, to, to_id, reason)
            .await
            .expect("end must succeed");
        deliver_end_triggers(&self.state, &mut self.trigger_rx).await
    }

    /// No run on either `dm:` session.
    async fn assert_no_dm_session_runs(&self, when: &str) {
        let reviewer_runs = settled_runs(&self.state, self.reviewer_dm).await;
        let coder_runs = settled_runs(&self.state, self.coder_dm).await;
        assert!(
            reviewer_runs.is_empty() && coder_runs.is_empty(),
            "{when}: no run may land on a dm: session; reviewer: {reviewer_runs:?}, \
             coder: {coder_runs:?}"
        );
    }

    /// The Reviewer end was held: no web-chat run, its banner marker, one
    /// held end naming Coder as still open.
    async fn assert_reviewer_end_held(&self, triggers: &[RunTrigger]) {
        let lead_trigger = triggers
            .iter()
            .find(|t| t.agent_id == self.lead)
            .expect("lead is notified of its own end");
        assert!(
            matches!(
                &lead_trigger.source,
                MessageSource::ConversationEnded { open_sibling_dms, .. }
                    if open_sibling_dms == &["coder".to_string()]
            ),
            "the bus reports the Coder DM still open: {:?}",
            lead_trigger.source
        );
        assert!(
            settled_runs(&self.state, self.web).await.is_empty(),
            "the Reviewer end is held: no report runs on the web chat yet"
        );
        assert!(
            marker_of_type(&self.state, self.web, "dm_ended_notification").is_some(),
            "the held end still shows its banner on the web chat"
        );
        let group = self
            .state
            .held_dm_ends
            .snapshot(self.lead, self.web)
            .expect("the Reviewer end is held for lead on the web chat");
        assert_eq!(group.ends.len(), 1, "{group:?}");
        assert_eq!(group.ends[0].peer_name, "reviewer");
        assert_eq!(group.still_open, ["coder"]);
        self.assert_no_dm_session_runs("Reviewer end").await;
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

/// Reviewer DM ends first (held), then `ender` ends the Coder DM: exactly
/// one web-chat run, with both conversations and Lead's send to Coder,
/// folded toward Coder, and no banner marker for the Coder end (#1215 /
/// #1218: the run is the notification there).
async fn assert_chain_reports_once(ender: Ender) {
    let mut chain = Chain::start(None).await;
    let reviewer_end = chain.lead_ends_reviewer_dm().await;
    chain.assert_reviewer_end_held(&reviewer_end).await;
    let banner_before = chain
        .state
        .session_manager
        .get_history(chain.web)
        .unwrap()
        .iter()
        .filter(|m| {
            m.metadata.as_ref().and_then(|meta| meta.get("type"))
                == Some(&serde_json::json!("dm_ended_notification"))
        })
        .count();

    let mut web_events = subscribe_session(&chain.state, chain.web);
    let coder_end = chain
        .coder_dm_ends(ender, ConversationEndReason::Ignored)
        .await;

    // The plan for Lead's trigger: run on the web chat, combined, folded
    // toward Coder (the peer of the end that released the group).
    let lead_trigger = coder_end
        .iter()
        .find(|t| t.agent_id == chain.lead)
        .expect("lead is notified of the Coder end");
    assert_eq!(lead_trigger.session_id, chain.web);
    let plan = crate::runs::notifications::plan_triggered_runs(
        &lead_trigger.source,
        lead_trigger.session_id,
        &lead_trigger.context_id,
        Vec::new(),
        chain.lead,
        "test",
        crate::runs::notifications::HoldInputs {
            group_waiting: true,
            reader_known: true,
        },
    );
    assert_eq!(plan.held, crate::runs::notifications::HeldEndsPlan::Combine);
    assert_eq!(plan.targets.len(), 1);
    assert_eq!(plan.targets[0].dm_ended_peer.as_deref(), Some("coder"));

    let web_runs = settled_runs(&chain.state, chain.web).await;
    assert_eq!(
        web_runs.len(),
        1,
        "{ender:?} ends the Coder DM: exactly one report run on the web chat; got {web_runs:?}"
    );
    assert_eq!(web_runs[0].status(), alms_core::RunStatus::Completed);
    let input = &web_runs[0].input;
    assert!(
        input.starts_with("[DM conversations ended]"),
        "one combined report: {input}"
    );
    let reviewer_at = input
        .find("--- Conversation with \"reviewer\" (ended ")
        .expect("reviewer section");
    let coder_at = input
        .find("--- Conversation with \"coder\" (ended ")
        .expect("coder section");
    assert!(reviewer_at < coder_at, "ended first, listed first: {input}");
    assert!(
        input.contains("] You (lead): please review calc.py"),
        "the Reviewer transcript: {input}"
    );
    assert!(
        input.contains("] You (lead): please fix the floats; do not commit"),
        "the Coder transcript: {input}"
    );
    assert!(
        input.contains("] sent to \"coder\": \"please fix the floats; do not commit\""),
        "Lead's own send to Coder, made inside the Reviewer DM: {input}"
    );
    assert!(!input.contains("Still in progress"), "{input}");
    assert_eq!(
        run_created_sources(&mut web_events),
        ["notification:dm_ended:coder"]
    );

    let banner_after = chain
        .state
        .session_manager
        .get_history(chain.web)
        .unwrap()
        .iter()
        .filter(|m| {
            m.metadata.as_ref().and_then(|meta| meta.get("type"))
                == Some(&serde_json::json!("dm_ended_notification"))
        })
        .count();
    assert_eq!(
        banner_after, banner_before,
        "the report run is the notification for the Coder end: no second banner"
    );
    assert!(
        chain
            .state
            .held_dm_ends
            .snapshot(chain.lead, chain.web)
            .is_none(),
        "the group was released"
    );
    chain.assert_no_dm_session_runs("Coder end").await;
    chain.shutdown.cancel();
}

/// The browser-test chain: Lead ends the Reviewer DM, then the nested Coder
/// DM. One report reaches the web chat, after both.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn nested_dm_chain_reports_once_to_web_chat() {
    assert_chain_reports_once(Ender::Lead).await;
}

/// The same, with Coder ending its DM: Lead's peer notification releases.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn nested_dm_chain_peer_end_reports_once_to_web_chat() {
    assert_chain_reports_once(Ender::Coder).await;
}

/// A sibling that never ends does not keep the report back for good: at the
/// deadline the held end runs on its own, naming the DM still open.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn held_end_released_at_deadline_names_still_open_peer() {
    let (holds, clock) = manual_clock_holds();
    let mut chain = Chain::start(Some(holds)).await;
    let reviewer_end = chain.lead_ends_reviewer_dm().await;
    chain.assert_reviewer_end_held(&reviewer_end).await;

    clock.store(HOLD_MAX_SECS - 1, Ordering::SeqCst);
    crate::runs::notifications::release_expired_dm_holds(&chain.state).await;
    assert!(
        settled_runs(&chain.state, chain.web).await.is_empty(),
        "not before the deadline"
    );

    let mut web_events = subscribe_session(&chain.state, chain.web);
    clock.store(HOLD_MAX_SECS, Ordering::SeqCst);
    crate::runs::notifications::release_expired_dm_holds(&chain.state).await;
    let web_runs = settled_runs(&chain.state, chain.web).await;
    assert_eq!(web_runs.len(), 1, "{web_runs:?}");
    // Labelled by the most recently held peer; it folds no peer
    // (`held_release_target_folds_and_labels`).
    assert_eq!(
        run_created_sources(&mut web_events),
        ["notification:dm_ended:reviewer"]
    );
    let input = &web_runs[0].input;
    assert!(
        input.contains("--- Conversation with \"reviewer\" (ended ")
            && input.contains("] You (lead): please review calc.py")
            && input.contains("] sent to \"coder\""),
        "{input}"
    );
    assert!(
        input.contains(
            "Still in progress, not yet reported: conversation with \"coder\". Its outcome \
             will arrive in a later turn."
        ),
        "{input}"
    );
    assert!(
        !input.contains("--- Conversation with \"coder\""),
        "{input}"
    );
    assert!(
        chain
            .state
            .held_dm_ends
            .snapshot(chain.lead, chain.web)
            .is_none()
    );

    // The still-open DM's end, later, reports on its own.
    chain
        .coder_dm_ends(Ender::Lead, ConversationEndReason::Ignored)
        .await;
    let web_runs = settled_runs(&chain.state, chain.web).await;
    assert_eq!(web_runs.len(), 2, "{web_runs:?}");
    let later = web_runs
        .iter()
        .find(|run| run.input != *input)
        .expect("the Coder end's own report");
    assert!(
        later.input.starts_with("[DM conversation ended]"),
        "a single end, reported as before: {}",
        later.input
    );
    chain.assert_no_dm_session_runs("deadline").await;
    chain.shutdown.cancel();
}

/// The last sibling's DM is cut short: it keeps its #1258/#1300 shape (no
/// run of its own, the interrupted-end record on the web chat), and the
/// held Reviewer end is released as its own run, noting the cut.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn interrupted_last_sibling_releases_held_group_and_keeps_1300_record() {
    let mut chain = Chain::start(None).await;
    let reviewer_end = chain.lead_ends_reviewer_dm().await;
    chain.assert_reviewer_end_held(&reviewer_end).await;

    let mut web_events = subscribe_session(&chain.state, chain.web);
    chain
        .coder_dm_ends(
            Ender::Coder,
            ConversationEndReason::Errored {
                message: "429 rate limited".to_string(),
                interrupted: true,
            },
        )
        .await;

    let web_runs = settled_runs(&chain.state, chain.web).await;
    assert_eq!(
        web_runs.len(),
        1,
        "only the released group runs: {web_runs:?}"
    );
    // Labelled by, and folded toward, the interrupted peer
    // (`held_release_target_folds_and_labels`).
    assert_eq!(
        run_created_sources(&mut web_events),
        ["notification:dm_ended:coder"]
    );
    let input = &web_runs[0].input;
    assert!(
        input.contains("--- Conversation with \"reviewer\" (ended ")
            && input.contains("] You (lead): please review calc.py"),
        "{input}"
    );
    assert!(
        !input.contains("--- Conversation with \"coder\""),
        "the cut-short conversation is not reported as ended normally: {input}"
    );
    assert!(
        input.contains(
            "Your conversation with \"coder\" was cut short before it finished (the run \
             failed: 429 rate limited)"
        ),
        "{input}"
    );
    let record = marker_of_type(
        &chain.state,
        chain.web,
        crate::runs::notifications::INTERRUPTED_END_MARKER_TYPE,
    )
    .expect("the #1300 record for the interrupted end");
    let alms_session::Content::Text(text) = &record.content else {
        panic!("text record");
    };
    assert!(text.contains("\"coder\" was cut short"), "{text}");
    assert!(
        chain
            .state
            .held_dm_ends
            .snapshot(chain.lead, chain.web)
            .is_none()
    );
    chain.assert_no_dm_session_runs("interrupted").await;
    chain.shutdown.cancel();
}

/// A held end is rendered at release time, after its pair may have started
/// a new conversation in the same DM session. The release lists only the
/// ended conversation: transcript and actions are bounded by the end's own
/// marker, not by the session's latest end.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn held_end_reports_only_its_own_conversation_after_the_pair_restarts() {
    let pause = || std::thread::sleep(Duration::from_millis(5));
    let mut chain = Chain::start(None).await;
    let reviewer_end = chain.lead_ends_reviewer_dm().await;
    chain.assert_reviewer_end_held(&reviewer_end).await;
    pause();

    // Reviewer opens a new conversation with Lead; Lead's DM run in it
    // messages a third agent.
    chain
        .state
        .message_bus
        .send(
            "reviewer",
            chain.reviewer,
            "lead",
            chain.lead,
            "round two: one more thing",
            None,
        )
        .await
        .expect("new conversation");
    seed_dm_run(
        &chain.state,
        chain.reviewer_dm,
        chain.lead,
        "lead",
        &[(
            "send_message",
            serde_json::json!({"to": "tester", "message": "second round only"}),
            Some(serde_json::json!({"delivered": true})),
        )],
    );
    while chain.trigger_rx.try_recv().is_ok() {}

    chain
        .coder_dm_ends(Ender::Lead, ConversationEndReason::Ignored)
        .await;
    let web_runs = settled_runs(&chain.state, chain.web).await;
    assert_eq!(web_runs.len(), 1, "{web_runs:?}");
    let input = &web_runs[0].input;
    assert!(
        input.contains("] You (lead): please review calc.py")
            && input.contains("] sent to \"coder\""),
        "the ended conversation is reported: {input}"
    );
    assert!(
        !input.contains("round two") && !input.contains("second round only"),
        "the pair's next conversation is not part of the held end: {input}"
    );
    chain.shutdown.cancel();
}

/// A lone DM end is untouched by holds: one run on the web chat with the
/// single-end prompt, and no banner marker there (#1215 / #1218).
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn single_dm_end_unchanged_routing_and_banner_suppression() {
    let (state, shutdown, _cr, mut trigger_rx, _dr) = test_app_state_with_mock_llm();
    let lead = seed_agent(&state, "lead");
    let reviewer = seed_agent(&state, "reviewer");
    let web = state.session_manager.get_or_create(lead, "web").id;
    let dm = state
        .message_bus
        .send(
            "lead",
            lead,
            "reviewer",
            reviewer,
            "please review",
            Some(web),
        )
        .await
        .expect("send")
        .session_id;
    while trigger_rx.try_recv().is_ok() {}
    state
        .message_bus
        .end_conversation(
            "lead",
            lead,
            "reviewer",
            reviewer,
            ConversationEndReason::Ignored,
        )
        .await
        .expect("end");
    let triggers = deliver_end_triggers(&state, &mut trigger_rx).await;
    let lead_trigger = triggers.iter().find(|t| t.agent_id == lead).unwrap();
    assert!(matches!(
        &lead_trigger.source,
        MessageSource::ConversationEnded { open_sibling_dms, ended_marker: Some(_), .. }
            if open_sibling_dms.is_empty()
    ));

    let web_runs = settled_runs(&state, web).await;
    assert_eq!(web_runs.len(), 1, "{web_runs:?}");
    assert!(
        web_runs[0].input.starts_with("[DM conversation ended]"),
        "the single-end prompt: {}",
        web_runs[0].input
    );
    assert!(marker_of_type(&state, web, "dm_ended_notification").is_none());
    assert!(state.held_dm_ends.snapshot(lead, web).is_none());
    assert!(settled_runs(&state, dm).await.is_empty());
    shutdown.cancel();
}

/// The other side of the window: a held end's section starts after the
/// pair's PREVIOUS end. Lead already had a conversation with Reviewer from
/// the web chat, ended and reported; the held Reviewer end of this chain
/// must not repeat its transcript or its actions in the combined report.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn held_end_reports_only_its_own_conversation_not_an_earlier_one() {
    let mut chain = Chain::start_with(None, true).await;
    let earlier = settled_runs(&chain.state, chain.web).await;
    assert_eq!(earlier.len(), 1, "the earlier conversation was reported");
    assert!(earlier[0].input.contains("an old topic"));

    chain.lead_ends_reviewer_dm().await;
    assert!(
        chain
            .state
            .held_dm_ends
            .snapshot(chain.lead, chain.web)
            .is_some(),
        "the Reviewer end is held"
    );
    chain
        .coder_dm_ends(Ender::Lead, ConversationEndReason::Ignored)
        .await;

    let web_runs = settled_runs(&chain.state, chain.web).await;
    assert_eq!(web_runs.len(), 2, "{web_runs:?}");
    let combined = web_runs
        .iter()
        .find(|run| run.input.starts_with("[DM conversations ended]"))
        .expect("the combined report");
    let input = &combined.input;
    assert!(
        input.contains("] You (lead): please review calc.py")
            && input.contains("] sent to \"coder\""),
        "this conversation is reported: {input}"
    );
    assert!(
        !input.contains("an old topic") && !input.contains("an old action"),
        "the pair's earlier conversation is not part of the held end: {input}"
    );
    chain.shutdown.cancel();
}

/// An interrupted sibling end that leaves others open keeps the group
/// waiting, and its peer leaves the still-open list: at the deadline the
/// note names only the DM that is really still open.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn interrupted_sibling_refreshes_the_still_open_list() {
    let (holds, clock) = manual_clock_holds();
    let mut chain = Chain::start(Some(holds)).await;
    let tester = seed_agent(&chain.state, "tester");
    chain
        .state
        .message_bus
        .send(
            "lead",
            chain.lead,
            "tester",
            tester,
            "please run the tests",
            Some(chain.web),
        )
        .await
        .expect("tester send");
    while chain.trigger_rx.try_recv().is_ok() {}

    chain.lead_ends_reviewer_dm().await;
    let group = chain
        .state
        .held_dm_ends
        .snapshot(chain.lead, chain.web)
        .expect("held");
    assert_eq!(group.still_open, ["coder", "tester"]);

    chain
        .coder_dm_ends(
            Ender::Coder,
            ConversationEndReason::Errored {
                message: "429 rate limited".to_string(),
                interrupted: true,
            },
        )
        .await;
    assert!(
        settled_runs(&chain.state, chain.web).await.is_empty(),
        "Tester is still open: the group keeps waiting"
    );

    clock.store(HOLD_MAX_SECS, Ordering::SeqCst);
    crate::runs::notifications::release_expired_dm_holds(&chain.state).await;
    let web_runs = settled_runs(&chain.state, chain.web).await;
    assert_eq!(web_runs.len(), 1, "{web_runs:?}");
    let input = &web_runs[0].input;
    assert!(
        input.contains(
            "Still in progress, not yet reported: conversation with \"tester\". Its outcome \
             will arrive in a later turn."
        ),
        "only Tester is still open: {input}"
    );
    assert!(!input.contains("\"coder\" and"), "{input}");
    chain.shutdown.cancel();
}

/// The last sibling's end resolves to a scheduled job's episode: it is
/// reported in the job (#1198), and the held Reviewer end is released on the
/// web chat at once, as its own run, instead of waiting for the deadline.
/// That run is folded toward, and labelled with, the routed peer.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn job_routed_last_sibling_releases_held_group() {
    use alms_core::RunId;

    let mut chain = Chain::start(None).await;
    let job_id = super::create_recurring_job(&chain.state, chain.lead, "ship the fix");
    let job_session = chain
        .state
        .session_manager
        .get_or_create(chain.lead, format!("job_{}", job_id.0))
        .id;
    let turn1 = RunId::new();
    chain
        .state
        .job_episodes
        .open(job_id, job_session, chain.lead, turn1);
    assert!(matches!(
        chain
            .state
            .job_episodes
            .on_run_complete(job_id, turn1, vec![chain.coder_dm], vec![]),
        crate::runs::job_episode::RunCompletion::Open
    ));

    let reviewer_end = chain.lead_ends_reviewer_dm().await;
    chain.assert_reviewer_end_held(&reviewer_end).await;

    let mut web_events = subscribe_session(&chain.state, chain.web);
    chain
        .coder_dm_ends(Ender::Coder, ConversationEndReason::Ignored)
        .await;

    let job_runs = settled_runs(&chain.state, job_session).await;
    assert_eq!(
        job_runs.len(),
        1,
        "the Coder end continues the job: {job_runs:?}"
    );
    assert_eq!(job_runs[0].job_id, Some(job_id));

    let web_runs = settled_runs(&chain.state, chain.web).await;
    assert_eq!(web_runs.len(), 1, "the held ends, released: {web_runs:?}");
    let input = &web_runs[0].input;
    assert!(
        input.contains("--- Conversation with \"reviewer\" (ended ")
            && input.contains("] You (lead): please review calc.py"),
        "{input}"
    );
    assert!(
        !input.contains("--- Conversation with \"coder\""),
        "the Coder end is the job's: {input}"
    );
    assert!(
        input.contains(
            "Your conversation with \"coder\" has also ended; it is reported in the \
             scheduled job it belongs to, not here."
        ),
        "{input}"
    );
    assert_eq!(
        run_created_sources(&mut web_events),
        ["notification:dm_ended:coder"],
        "labelled by, and folded toward, the routed peer"
    );
    assert!(
        chain
            .state
            .held_dm_ends
            .snapshot(chain.lead, chain.web)
            .is_none()
    );
    chain.assert_no_dm_session_runs("job-routed").await;
    chain.shutdown.cancel();
}
