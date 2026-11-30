// SPDX-License-Identifier: Apache-2.0

//! One episodic summary per DM burst, not one per bounce.
//!
//! Every completed run asks for an episodic summary of its session. In a DM
//! with implicit replies (#1154) every bounce is a run, and two agents can
//! bounce several times a second. A summary per bounce cost one summary LLM
//! call per message, and because the calls are fire-and-forget, the next
//! bounce's call started before the last one had written its row: the
//! optimistic upsert on `session_summaries.last_run_id` (#1123) then
//! conflicted, reloaded and regenerated, so overlapping bounces each paid for
//! two or three calls.
//!
//! [`DmSummaryDebouncer`] holds a DM session's requests per
//! `(agent, session)` row and summarises them in one call once the session has
//! been quiet for [`DM_SUMMARY_QUIET`], via
//! [`alms_runtime::episodic::coalesce_summary_requests`], which keeps every
//! turn's input and output. One worker task per row does all of that row's
//! writes, so the row's upserts never race each other. Bounces that arrive
//! while a call is in flight are queued for the worker's next round.
//!
//! [`DM_SUMMARY_MAX_WAIT`] caps the wait so a DM that never goes quiet still
//! gets a summary. Gateway shutdown skips the wait. Each worker counts as an
//! in-flight task, so the shutdown drain waits for it to write its summary.
//!
//! The summary is still written, for both participants: `read_session`,
//! `list_my_sessions` and the episodic memory other sessions inject all read
//! it (`source_type = "dm"`, label "DM with {peer}"). It is written later, at
//! about [`DM_SUMMARY_QUIET`] after the last bounce, and covers every turn. A
//! read in the middle of a burst sees the summary as of the previous batch.
//! The DM-ended prompt does not depend on it: it carries the transcript.

use super::lifecycle::{InFlightGuard, report_summary_outcome};
use crate::server::RunManager;
use alms_core::{AgentId, SessionId};
use alms_runtime::LlmClient;
use alms_runtime::episodic::{
    PersistSummaryRequest, coalesce_summary_requests, generate_and_persist_summary,
};
use alms_session::SessionManager;
use dashmap::DashMap;
use dashmap::mapref::entry::Entry;
use std::sync::Arc;
use std::time::Duration;
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;
use tracing::{debug, info};

/// How long a DM session must be quiet before its pending turns are summarised.
///
/// A DM bounce is one LLM turn per side, so a live conversation produces a run
/// for each participant every few seconds. Ten seconds spans that, so a
/// conversation is usually summarised once per participant, shortly after it
/// stops.
pub(crate) const DM_SUMMARY_QUIET: Duration = Duration::from_secs(10);

/// The longest a DM turn waits for its summary while the session keeps
/// bouncing.
pub(crate) const DM_SUMMARY_MAX_WAIT: Duration = Duration::from_secs(60);

/// The session-summary row a pending batch belongs to.
type RowKey = (AgentId, SessionId);

/// Requests waiting for one row's next summary call.
struct Pending {
    /// In run order. Empty while the worker's call for the last batch runs.
    requests: Vec<PersistSummaryRequest>,
    /// The newest request's summary client. Each run resolves its own, and a
    /// settings change between bounces should reach the call that follows it.
    llm: LlmClient,
    /// When the oldest request in `requests` arrived. `None` when empty.
    first_at: Option<Instant>,
    /// When the newest request arrived.
    last_at: Instant,
}

/// Coalesces DM sessions' episodic summaries. See the [module docs](self).
///
/// Cheap to clone; clones share their pending map.
#[derive(Clone)]
pub(crate) struct DmSummaryDebouncer {
    /// One entry per row with a live worker. A request finding its row here
    /// joins the batch; one finding none starts the worker.
    pending: Arc<DashMap<RowKey, Pending>>,
    quiet: Duration,
    max_wait: Duration,
}

impl std::fmt::Debug for DmSummaryDebouncer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DmSummaryDebouncer")
            .field("live_rows", &self.pending.len())
            .field("quiet", &self.quiet)
            .field("max_wait", &self.max_wait)
            .finish()
    }
}

impl Default for DmSummaryDebouncer {
    fn default() -> Self {
        Self::with_timing(DM_SUMMARY_QUIET, DM_SUMMARY_MAX_WAIT)
    }
}

impl DmSummaryDebouncer {
    /// A debouncer with its own quiet window and wait cap, for tests.
    pub(crate) fn with_timing(quiet: Duration, max_wait: Duration) -> Self {
        Self {
            pending: Arc::new(DashMap::new()),
            quiet,
            max_wait,
        }
    }

    /// Queue `req` for its row's next summary, starting the row's worker if it
    /// has none.
    pub(crate) fn submit(
        &self,
        session_manager: Arc<SessionManager>,
        run_manager: RunManager,
        shutdown: CancellationToken,
        llm: LlmClient,
        req: PersistSummaryRequest,
    ) {
        let key = (req.agent_id, req.session_id);
        let now = Instant::now();
        match self.pending.entry(key) {
            Entry::Occupied(mut entry) => {
                let pending = entry.get_mut();
                if pending.requests.is_empty() {
                    pending.first_at = Some(now);
                }
                pending.requests.push(req);
                pending.llm = llm;
                pending.last_at = now;
                debug!(
                    agent_id = %key.0.0,
                    session_id = %key.1.0,
                    pending = pending.requests.len(),
                    "DM summary deferred: joins the pending batch"
                );
                return;
            }
            Entry::Vacant(entry) => {
                entry.insert(Pending {
                    requests: vec![req],
                    llm,
                    first_at: Some(now),
                    last_at: now,
                });
            }
        }

        // Counted from before the spawn, so a drain that starts now waits.
        run_manager.track_in_flight();
        let this = self.clone();
        tokio::spawn(async move {
            let _in_flight = InFlightGuard {
                run_manager: run_manager.clone(),
            };
            let mut worker = WorkerExit {
                pending: Arc::clone(&this.pending),
                key,
                done: false,
            };
            this.run_worker(key, &session_manager, &run_manager, &shutdown)
                .await;
            worker.done = true;
        });
    }

    /// Summarise the row's batches until a call finishes with nothing new
    /// queued behind it.
    async fn run_worker(
        &self,
        key: RowKey,
        session_manager: &SessionManager,
        run_manager: &RunManager,
        shutdown: &CancellationToken,
    ) {
        loop {
            self.wait_until_due(key, shutdown).await;

            // Take the batch, leaving the (now empty) entry in place so
            // requests arriving during the call queue for the next round
            // instead of starting a second worker.
            let Some((requests, llm)) = self.pending.get_mut(&key).map(|mut pending| {
                pending.first_at = None;
                (std::mem::take(&mut pending.requests), pending.llm.clone())
            }) else {
                return;
            };
            let turns = requests.len();
            if let Some(req) = coalesce_summary_requests(requests) {
                info!(
                    agent_id = %key.0.0,
                    session_id = %key.1.0,
                    turns,
                    "Summarising DM turns in one call"
                );
                let outcome = generate_and_persist_summary(session_manager, &llm, req).await;
                report_summary_outcome(run_manager, key.1, key.0, outcome);
            }

            // Under the shard lock, so a request cannot slip in between the
            // check and the removal and be left without a worker.
            if self
                .pending
                .remove_if(&key, |_, pending| pending.requests.is_empty())
                .is_some()
            {
                return;
            }
        }
    }

    /// Sleep until the row has been quiet for `quiet`, its oldest request has
    /// waited `max_wait`, or the gateway starts shutting down.
    async fn wait_until_due(&self, key: RowKey, shutdown: &CancellationToken) {
        loop {
            let Some(due) = self.pending.get(&key).map(|pending| {
                let quiet_at = pending.last_at + self.quiet;
                let cap_at = pending.first_at.unwrap_or(pending.last_at) + self.max_wait;
                quiet_at.min(cap_at)
            }) else {
                return;
            };
            if shutdown.is_cancelled() || Instant::now() >= due {
                return;
            }
            tokio::select! {
                _ = tokio::time::sleep_until(due) => {}
                _ = shutdown.cancelled() => return,
            }
        }
    }

    /// Rows with a live worker. For tests.
    #[cfg(test)]
    pub(crate) fn live_rows(&self) -> usize {
        self.pending.len()
    }
}

/// Drops a row's entry if its worker ends without doing so itself (a panic in
/// the summary call). Otherwise the entry would stay, every later request
/// would join it, and that row would never be summarised again.
struct WorkerExit {
    pending: Arc<DashMap<RowKey, Pending>>,
    key: RowKey,
    done: bool,
}

impl Drop for WorkerExit {
    fn drop(&mut self) {
        if !self.done {
            self.pending.remove(&self.key);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::server::AppState;
    use alms_core::RunId;
    use alms_core::config::RunSummaryMode;
    use alms_test_support::{Canned, ScriptedLlm};

    const SUMMARY_TEXT: &str = "Tester and Buddy traded octopus facts.";

    fn summary_reply() -> Canned {
        Canned::json(
            200,
            serde_json::json!({
                "id": "s", "object": "chat.completion", "created": 1, "model": "m",
                "choices": [{
                    "index": 0,
                    "message": {"role": "assistant", "content": SUMMARY_TEXT},
                    "finish_reason": "stop",
                }],
            })
            .to_string(),
        )
    }

    /// A SQLite-backed state whose DM summaries go quiet after `quiet`.
    fn state_with(quiet: Duration, max_wait: Duration) -> AppState {
        let mut state = crate::test_support::TestAppState::new()
            .in_memory_sqlite()
            .build();
        state.dm_summaries = DmSummaryDebouncer::with_timing(quiet, max_wait);
        state
    }

    fn summary_client(llm: &ScriptedLlm) -> LlmClient {
        LlmClient::new(alms_runtime::LlmConfig {
            base_url: llm.base_url(),
            api_key: "dummy-key".into(),
            default_model: "summary-model".into(),
            timeout_secs: 5,
            ..alms_runtime::LlmConfig::default()
        })
        .unwrap()
    }

    fn request(
        agent_id: AgentId,
        session_id: SessionId,
        context_id: &str,
        n: usize,
    ) -> PersistSummaryRequest {
        PersistSummaryRequest {
            mode: RunSummaryMode::Llm,
            agent_id,
            session_id,
            run_id: RunId::new(),
            run_input: format!("buddy says fact {n}"),
            run_output: format!("tester answers {n}"),
            run_reasoning: None,
            context_id: context_id.into(),
            summary_model: Some("summary-model".into()),
            agent_name: "tester".into(),
            summary_max_tokens: 1000,
        }
    }

    /// The DM session both agents share, and its context id.
    fn dm_session(state: &AppState) -> (SessionId, String) {
        let context_id = alms_core::dm_context_id("tester", "buddy");
        let id = SessionId::deterministic_dm("tester", "buddy");
        let session = state.session_manager.get_or_create_shared(id, &context_id);
        (session.id, context_id)
    }

    fn stored_last_run_id(state: &AppState, agent_id: AgentId, session_id: SessionId) -> RunId {
        state
            .session_manager
            .load_session_summary(agent_id, session_id)
            .unwrap()
            .expect("the DM keeps its summary")
            .last_run_id
            .expect("the summary names the run it covers")
    }

    /// The browser test: eight bounces in about a second each started a
    /// summary call, and the overlapping upserts conflicted. A burst now
    /// costs one call, and the row it writes covers the newest run.
    #[tokio::test]
    async fn a_burst_of_dm_bounces_is_summarised_once() {
        let llm = ScriptedLlm::always(summary_reply()).await;
        let state = state_with(Duration::from_millis(200), Duration::from_secs(10));
        let agent_id = AgentId::new();
        let (session_id, context_id) = dm_session(&state);

        let mut newest = None;
        for n in 0..5 {
            let req = request(agent_id, session_id, &context_id, n);
            newest = Some(req.run_id);
            super::super::lifecycle::spawn_run_summary(&state, summary_client(&llm), req);
        }

        assert!(
            state.run_manager.wait_drain(Duration::from_secs(10)).await,
            "the DM summary worker did not finish"
        );
        assert_eq!(llm.calls(), 1, "five bounces, one summary call");
        assert_eq!(
            stored_last_run_id(&state, agent_id, session_id),
            newest.unwrap()
        );

        let body: serde_json::Value = serde_json::from_str(&llm.request_bodies().await[0]).unwrap();
        let prompt = body["messages"][1]["content"].as_str().unwrap();
        for n in 0..5 {
            assert!(
                prompt.contains(&format!("buddy says fact {n}"))
                    && prompt.contains(&format!("tester answers {n}")),
                "the one call sees every turn; turn {n} missing from: {prompt}"
            );
        }
        assert_eq!(state.dm_summaries.live_rows(), 0, "the worker cleans up");
    }

    /// Bounces that land while a summary call is in flight wait for that call
    /// and go into the next one. They never start a second call of their own
    /// on the same row, so the row's upserts cannot race.
    #[tokio::test]
    async fn bounces_during_a_call_wait_for_the_next_one() {
        let llm = ScriptedLlm::always(summary_reply().after(Duration::from_millis(400))).await;
        let state = state_with(Duration::from_millis(100), Duration::from_secs(10));
        let agent_id = AgentId::new();
        let (session_id, context_id) = dm_session(&state);
        let spawn = |n| {
            let req = request(agent_id, session_id, &context_id, n);
            let run_id = req.run_id;
            super::super::lifecycle::spawn_run_summary(&state, summary_client(&llm), req);
            run_id
        };

        spawn(0);
        // Past the quiet window: the first call is on the wire.
        let deadline = Instant::now() + Duration::from_secs(5);
        while llm.calls() == 0 {
            assert!(Instant::now() < deadline, "the first call never started");
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        spawn(1);
        let newest = spawn(2);
        assert_eq!(
            llm.calls(),
            1,
            "no call of their own while one is in flight"
        );

        assert!(state.run_manager.wait_drain(Duration::from_secs(10)).await);
        assert_eq!(llm.calls(), 2, "the two late bounces share the second call");
        assert_eq!(stored_last_run_id(&state, agent_id, session_id), newest);
    }

    /// Shutdown does not wait out the quiet window, and the drain still sees
    /// the summary written.
    #[tokio::test]
    async fn shutdown_writes_the_pending_dm_summary_at_once() {
        let llm = ScriptedLlm::always(summary_reply()).await;
        let state = state_with(Duration::from_secs(600), Duration::from_secs(600));
        let agent_id = AgentId::new();
        let (session_id, context_id) = dm_session(&state);
        let req = request(agent_id, session_id, &context_id, 0);
        let run_id = req.run_id;
        super::super::lifecycle::spawn_run_summary(&state, summary_client(&llm), req);

        state.shutdown_token.cancel();
        assert!(
            state.run_manager.wait_drain(Duration::from_secs(5)).await,
            "shutdown must not wait out the quiet window"
        );
        assert_eq!(llm.calls(), 1);
        assert_eq!(stored_last_run_id(&state, agent_id, session_id), run_id);
    }

    /// Only DM sessions are coalesced: a chat session still summarises every
    /// run as it completes.
    #[tokio::test]
    async fn a_chat_session_still_summarises_every_run() {
        let llm = ScriptedLlm::always(summary_reply()).await;
        let state = state_with(Duration::from_secs(600), Duration::from_secs(600));
        let agent_id = AgentId::new();
        let session = state.session_manager.get_or_create(agent_id, "web");

        for n in 0..3 {
            let req = request(agent_id, session.id, &session.context_id, n);
            super::super::lifecycle::spawn_run_summary(&state, summary_client(&llm), req);
            // One at a time, so the optimistic upsert never has to retry and
            // the count is exactly one call per run.
            assert!(state.run_manager.wait_drain(Duration::from_secs(10)).await);
        }

        assert_eq!(llm.calls(), 3);
        assert_eq!(state.dm_summaries.live_rows(), 0);
    }
}
