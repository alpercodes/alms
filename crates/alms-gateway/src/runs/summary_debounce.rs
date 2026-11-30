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
//! `(agent, session)` row and summarises them in one call once the row has
//! been quiet for [`DM_SUMMARY_QUIET`], via
//! [`alms_runtime::episodic::coalesce_summary_requests`]. That keeps the
//! turns in order, each message with its reply, and the summarizer prompt
//! keeps the first and the newest turns when a long batch overflows its
//! budget, leaving out the middle. One worker
//! task per row does all of that row's writes, so the row's upserts never
//! race each other. Bounces that arrive while a call is in flight are queued
//! for the worker's next round.
//!
//! The summary settings (mode, model, client and its API key) are resolved
//! when the batch fires, from the live configuration, as a run starting then
//! would resolve them ([`super::lifecycle::current_summary_settings`]). A key
//! removed with `DELETE /auth/keys/{provider}` after the last bounce is
//! therefore not sent, although the call goes out after the runs it covers
//! have ended. Before the call the worker also checks that the agent and the
//! DM session still exist, and deleting an agent drops its pending batches
//! ([`DmSummaryDebouncer::forget_agent`]), so a deleted agent's summary is
//! neither paid for nor written back as an orphan row.
//!
//! [`DM_SUMMARY_MAX_WAIT`] caps the wait so a DM that never goes quiet still
//! gets a summary. Gateway shutdown skips the wait. Each worker counts as an
//! in-flight task, so the shutdown drain waits for it to write its summary.
//! A crash or kill is different: the turns still waiting, up to
//! [`DM_SUMMARY_MAX_WAIT`]'s worth, never reach episodic memory, because the
//! next batch only adds its own turns to the stored summary. Before this
//! debouncer a crash lost at most the one summary call in flight.
//!
//! The summary is still written, for both participants: `read_session`,
//! `list_my_sessions` and the episodic memory other sessions inject all read
//! it (`source_type = "dm"`, label "DM with {peer}"). It is written later, at
//! least [`DM_SUMMARY_QUIET`] after the row's last bounce and at most
//! [`DM_SUMMARY_MAX_WAIT`] after its oldest pending one. A read in the middle
//! of a burst sees the summary as of the previous batch. The DM-ended prompt
//! does not depend on it: it carries the transcript.

use super::lifecycle::{InFlightGuard, current_summary_settings, report_summary_outcome};
use crate::server::AppState;
use alms_core::config::RunSummaryMode;
use alms_core::{AgentId, SessionId};
use alms_runtime::episodic::{
    PersistSummaryRequest, coalesce_summary_requests, generate_and_persist_summary,
};
use dashmap::DashMap;
use dashmap::mapref::entry::Entry;
use std::sync::Arc;
use std::time::Duration;
use tokio::time::Instant;
use tracing::{debug, info, warn};

/// How long a DM summary row must be quiet before its pending turns are
/// summarised.
///
/// Consecutive requests on one row are two LLM turns apart: the peer's
/// turn, then this agent's. With a model taking 5-8s per turn that is 10-16s,
/// so 15s keeps most live conversations in one batch per participant. A
/// slower conversation still gets a summary every few exchanges, which is
/// fewer calls than one per bounce, and never two calls on one row at once.
pub(crate) const DM_SUMMARY_QUIET: Duration = Duration::from_secs(15);

/// The longest a DM turn waits for its summary while the row keeps
/// bouncing.
pub(crate) const DM_SUMMARY_MAX_WAIT: Duration = Duration::from_secs(60);

/// The session-summary row a pending batch belongs to.
type RowKey = (AgentId, SessionId);

/// Requests waiting for one row's next summary call.
struct Pending {
    /// In run order. Empty while the worker's call for the last batch runs.
    requests: Vec<PersistSummaryRequest>,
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
    /// has none. The worker uses `state` to resolve the summary settings and
    /// to persist the summary.
    pub(crate) fn submit(&self, state: &AppState, req: PersistSummaryRequest) {
        let key = (req.agent_id, req.session_id);
        let now = Instant::now();
        match self.pending.entry(key) {
            Entry::Occupied(mut entry) => {
                let pending = entry.get_mut();
                if pending.requests.is_empty() {
                    pending.first_at = Some(now);
                }
                pending.requests.push(req);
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
                    first_at: Some(now),
                    last_at: now,
                });
            }
        }

        // Counted from before the spawn, so a drain that starts now waits.
        state.run_manager.track_in_flight();
        let this = self.clone();
        let state = state.clone();
        tokio::spawn(async move {
            let _in_flight = InFlightGuard {
                run_manager: state.run_manager.clone(),
            };
            let mut worker = WorkerExit {
                pending: Arc::clone(&this.pending),
                key,
                done: false,
            };
            this.run_worker(key, &state).await;
            worker.done = true;
        });
    }

    /// Drop every batch still waiting for `agent_id`'s summary rows. Called
    /// when the agent is deleted: its `session_summaries` rows are deleted
    /// with it (#992), and a batch firing afterwards would pay for a call and
    /// write one back. A worker whose batch was dropped finds it empty and
    /// exits.
    pub(crate) fn forget_agent(&self, agent_id: AgentId) {
        for mut entry in self.pending.iter_mut() {
            if entry.key().0 == agent_id && !entry.requests.is_empty() {
                debug!(
                    agent_id = %agent_id.0,
                    dropped = entry.requests.len(),
                    "Dropping a deleted agent's pending DM summary"
                );
                entry.requests.clear();
                entry.first_at = None;
            }
        }
    }

    /// Summarise the row's batches until a call finishes with nothing new
    /// queued behind it.
    async fn run_worker(&self, key: RowKey, state: &AppState) {
        loop {
            self.wait_until_due(key, &state.shutdown_token).await;

            // Take the batch, leaving the (now empty) entry in place so
            // requests arriving during the call queue for the next round
            // instead of starting a second worker.
            let Some(requests) = self.pending.get_mut(&key).map(|mut pending| {
                pending.first_at = None;
                std::mem::take(&mut pending.requests)
            }) else {
                return;
            };
            let turns = requests.len();
            if let Some(req) = coalesce_summary_requests(requests) {
                summarise_batch(state, key, turns, req).await;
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
    async fn wait_until_due(&self, key: RowKey, shutdown: &tokio_util::sync::CancellationToken) {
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

/// Make one batch's summary call, if its agent and session still exist,
/// with settings resolved now.
async fn summarise_batch(
    state: &AppState,
    key: RowKey,
    turns: usize,
    mut req: PersistSummaryRequest,
) {
    let (agent_id, session_id) = key;
    if let Some(store) = state.session_manager.store() {
        // `Ok(None)` is "gone": drop the batch. An `Err` says nothing about
        // that (a busy or locked database, say), so it is logged and the
        // call goes ahead: dropping a live agent's summary on a transient
        // read error would lose those turns for good, and the upsert has
        // its own retries.
        let checks = [
            (
                "agent",
                store.load_agent_by_id(agent_id).map(|r| r.is_some()),
            ),
            (
                "session",
                store.load_session_by_id(session_id).map(|r| r.is_some()),
            ),
        ];
        for (what, exists) in checks {
            match exists {
                Ok(true) => {}
                Ok(false) => {
                    debug!(
                        agent_id = %agent_id.0,
                        session_id = %session_id.0,
                        "DM summary dropped: the {what} is gone"
                    );
                    return;
                }
                Err(e) => warn!(
                    agent_id = %agent_id.0,
                    session_id = %session_id.0,
                    error = %e,
                    "Could not check that the DM summary's {what} still exists; summarising anyway"
                ),
            }
        }
    }

    let settings = match current_summary_settings(state, agent_id) {
        Ok(settings) => settings,
        Err(e) => {
            warn!(
                agent_id = %agent_id.0,
                session_id = %session_id.0,
                error = %e,
                "DM summary dropped: the agent's summary settings do not resolve"
            );
            return;
        }
    };
    if settings.mode == RunSummaryMode::Off {
        return;
    }
    req.mode = settings.mode;
    req.summary_model = settings.model;
    req.summary_max_tokens = settings.max_tokens;

    info!(
        agent_id = %agent_id.0,
        session_id = %session_id.0,
        turns,
        "Summarising DM turns in one call"
    );
    let outcome = generate_and_persist_summary(&state.session_manager, &settings.client, req).await;
    report_summary_outcome(&state.run_manager, session_id, agent_id, outcome);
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
    use alms_core::RunId;
    use alms_core::registry::AgentRecord;
    use alms_test_support::{Canned, ScriptedLlm};

    const SUMMARY_TEXT: &str = "Tester and Buddy traded octopus facts.";
    const DUMMY_KEY: &str = "dummy-summary-key";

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

    /// A gateway whose runs and summaries go to `llm` on a provider `local`
    /// with a dummy key, two registered agents, and DM summaries that go
    /// quiet after `quiet`.
    struct Harness {
        state: AppState,
        tester: AgentId,
        buddy: AgentId,
        dm: SessionId,
        dm_context: String,
    }

    fn harness(llm: &ScriptedLlm, quiet: Duration, max_wait: Duration) -> Harness {
        let mut providers = std::collections::BTreeMap::new();
        providers.insert(
            "local".to_string(),
            alms_core::config::ProviderEntry {
                kind: alms_core::config::ProviderKind::OpenAiCompatible,
                base_url: llm.base_url(),
                api_key_env: None,
                api_key: Some(DUMMY_KEY.to_string()),
                model: None,
                auth_scheme: alms_core::config::AuthScheme::Bearer,
                quirks: alms_core::config::ProviderQuirks::default(),
            },
        );
        let mut state = crate::test_support::TestAppState::new()
            .in_memory_sqlite()
            .llm_config(alms_runtime::LlmConfig {
                provider: "local".to_string(),
                api_key: DUMMY_KEY.to_string(),
                base_url: llm.base_url(),
                default_model: "local-model".to_string(),
                timeout_secs: 5,
                providers,
                ..alms_runtime::LlmConfig::default()
            })
            .build();
        state.dm_summaries = DmSummaryDebouncer::with_timing(quiet, max_wait);
        {
            let mut config = state.agent_config.write();
            config.context_config.run_summary_mode = RunSummaryMode::Llm;
            config.context_config.summary_provider = None;
            config.context_config.summary_model = Some("summary-model".to_string());
        }
        let store = state.session_manager.store().unwrap().clone();
        let tester = AgentRecord::for_test("tester");
        let buddy = AgentRecord::for_test("buddy");
        store.create_agent(&tester).unwrap();
        store.create_agent(&buddy).unwrap();
        let dm_context = alms_core::dm_context_id("tester", "buddy");
        let dm = state
            .session_manager
            .get_or_create_shared(SessionId::deterministic_dm("tester", "buddy"), &dm_context)
            .id;
        Harness {
            state,
            tester: tester.id,
            buddy: buddy.id,
            dm,
            dm_context,
        }
    }

    impl Harness {
        /// What `execute_run` hands over for one completed run. The client
        /// passed is a dead one: a DM summary must not use it.
        fn bounce(&self, agent_id: AgentId, n: usize) -> RunId {
            let req = request(agent_id, self.dm, &self.dm_context, n);
            let run_id = req.run_id;
            super::super::lifecycle::spawn_run_summary(&self.state, dead_client(), req);
            run_id
        }

        async fn drain(&self) {
            assert!(
                self.state
                    .run_manager
                    .wait_drain(Duration::from_secs(10))
                    .await,
                "the DM summary worker did not finish"
            );
        }

        fn stored(&self, agent_id: AgentId) -> Option<alms_session::SessionSummary> {
            self.state
                .session_manager
                .load_session_summary(agent_id, self.dm)
                .unwrap()
        }
    }

    /// A client nothing listens behind, standing in for the one the run
    /// resolved at its start.
    fn dead_client() -> alms_runtime::LlmClient {
        alms_runtime::LlmClient::new(alms_runtime::LlmConfig {
            base_url: "http://127.0.0.1:9".into(),
            api_key: "stale-key".into(),
            default_model: "stale-model".into(),
            timeout_secs: 1,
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
            summary_model: Some("stale-model".into()),
            agent_name: "tester".into(),
            summary_max_tokens: 1000,
            prior_turns: Vec::new(),
        }
    }

    /// The browser test: eight bounces in about a second each started a
    /// summary call, and the overlapping upserts conflicted. A burst now
    /// costs one call, and the row it writes covers the newest run.
    #[tokio::test]
    async fn a_burst_of_dm_bounces_is_summarised_once() {
        let llm = ScriptedLlm::always(summary_reply()).await;
        let h = harness(&llm, Duration::from_millis(200), Duration::from_secs(10));

        let mut newest = None;
        for n in 0..5 {
            newest = Some(h.bounce(h.tester, n));
        }
        let newest = newest.unwrap();
        h.drain().await;

        assert_eq!(llm.calls(), 1, "five bounces, one summary call");
        assert_eq!(h.stored(h.tester).unwrap().last_run_id, Some(newest));
        let body: serde_json::Value = serde_json::from_str(&llm.request_bodies().await[0]).unwrap();
        let prompt = body["messages"][1]["content"].as_str().unwrap();
        for n in 0..5 {
            assert!(
                prompt.contains(&format!("buddy says fact {n}"))
                    && prompt.contains(&format!("tester answers {n}")),
                "the one call sees every turn; turn {n} missing from: {prompt}"
            );
        }
        assert_eq!(h.state.dm_summaries.live_rows(), 0, "the worker cleans up");
    }

    /// Bounces that land while a summary call is in flight wait for that call
    /// and go into the next one. They never start a second call of their own
    /// on the same row, so the row's upserts cannot race.
    #[tokio::test]
    async fn bounces_during_a_call_wait_for_the_next_one() {
        let llm = ScriptedLlm::always(summary_reply().after(Duration::from_millis(400))).await;
        let h = harness(&llm, Duration::from_millis(100), Duration::from_secs(10));

        h.bounce(h.tester, 0);
        let deadline = Instant::now() + Duration::from_secs(5);
        while llm.calls() == 0 {
            assert!(Instant::now() < deadline, "the first call never started");
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        h.bounce(h.tester, 1);
        let newest = h.bounce(h.tester, 2);
        assert_eq!(
            llm.calls(),
            1,
            "no call of their own while one is in flight"
        );

        h.drain().await;
        assert_eq!(llm.calls(), 2, "the two late bounces share the second call");
        assert_eq!(h.stored(h.tester).unwrap().last_run_id, Some(newest));
    }

    /// A row that never goes quiet is still summarised, every `max_wait`.
    #[tokio::test]
    async fn a_row_that_never_goes_quiet_is_summarised_at_the_cap() {
        let llm = ScriptedLlm::always(summary_reply()).await;
        let h = harness(&llm, Duration::from_millis(200), Duration::from_millis(500));

        let start = Instant::now();
        let mut first_call_at = None;
        for n in 0..12 {
            h.bounce(h.tester, n);
            tokio::time::sleep(Duration::from_millis(100)).await;
            if first_call_at.is_none() && llm.calls() > 0 {
                first_call_at = Some(start.elapsed());
            }
        }
        let burst_ended = start.elapsed();
        h.drain().await;

        let first = first_call_at.expect("a call while the burst was still going");
        assert!(
            first < burst_ended,
            "first call at {first:?}, burst {burst_ended:?}"
        );
        assert!(llm.calls() >= 2, "got {} calls", llm.calls());
    }

    /// Both participants of one DM have their own row: one call each, both
    /// rows written, and no conflicted upsert.
    #[tokio::test]
    async fn both_participants_get_their_own_summary() {
        let llm = ScriptedLlm::always(summary_reply()).await;
        let h = harness(&llm, Duration::from_millis(200), Duration::from_secs(10));

        let mut tester_newest = None;
        let mut buddy_newest = None;
        for n in 0..3 {
            tester_newest = Some(h.bounce(h.tester, n));
            buddy_newest = Some(h.bounce(h.buddy, n));
        }
        h.drain().await;

        // A conflicted upsert regenerates the summary with another call, so
        // exactly two calls also means neither row's write was retried.
        assert_eq!(llm.calls(), 2, "one call per row");
        assert_eq!(h.stored(h.tester).unwrap().last_run_id, tester_newest);
        assert_eq!(h.stored(h.buddy).unwrap().last_run_id, buddy_newest);
    }

    /// The summary goes out with the key as it is when the batch fires, not
    /// the one the run started with: a key removed after the last bounce is
    /// not sent (Tim's N1 on #217).
    #[tokio::test]
    async fn the_summary_client_is_resolved_when_the_batch_fires() {
        let llm = ScriptedLlm::always(summary_reply()).await;
        let h = harness(&llm, Duration::from_millis(200), Duration::from_secs(10));
        h.state
            .secrets
            .write()
            .set_key("local", "sk-stored-then-removed")
            .unwrap();

        h.bounce(h.tester, 0);
        h.state.secrets.write().remove_key("local").unwrap();
        h.drain().await;

        let auth = llm.request_headers("authorization").await;
        assert_eq!(
            auth.len(),
            1,
            "the batch went to the live client, not the dead one"
        );
        let sent = auth[0].clone().unwrap_or_default();
        assert!(
            !sent.contains("sk-stored-then-removed"),
            "a key removed before the batch fired must not be sent: {sent}"
        );
        assert!(
            sent.contains(DUMMY_KEY),
            "the provider entry's key instead: {sent}"
        );
    }

    /// A deleted agent's pending batch is dropped: no call, no orphan row
    /// (Tim's N2 on #217).
    #[tokio::test]
    async fn a_deleted_agents_pending_summary_is_dropped() {
        let llm = ScriptedLlm::always(summary_reply()).await;
        let h = harness(&llm, Duration::from_millis(200), Duration::from_secs(10));

        h.bounce(h.tester, 0);
        h.state.dm_summaries.forget_agent(h.tester);
        h.bounce(h.buddy, 0);
        // Deleted behind the debouncer's back too: the worker checks.
        h.state
            .session_manager
            .store()
            .unwrap()
            .delete_agent(h.buddy)
            .unwrap();
        h.drain().await;

        assert_eq!(llm.calls(), 0, "nothing paid for a deleted agent");
        assert!(h.stored(h.tester).is_none());
        assert!(h.stored(h.buddy).is_none(), "no orphan row");
        assert_eq!(h.state.dm_summaries.live_rows(), 0);
    }

    /// Shutdown does not wait out the quiet window, and the drain still sees
    /// the summary written.
    #[tokio::test]
    async fn shutdown_writes_the_pending_dm_summary_at_once() {
        let llm = ScriptedLlm::always(summary_reply()).await;
        let h = harness(&llm, Duration::from_secs(600), Duration::from_secs(600));
        let run_id = h.bounce(h.tester, 0);

        h.state.shutdown_token.cancel();
        assert!(
            h.state.run_manager.wait_drain(Duration::from_secs(5)).await,
            "shutdown must not wait out the quiet window"
        );
        assert_eq!(llm.calls(), 1);
        assert_eq!(h.stored(h.tester).unwrap().last_run_id, Some(run_id));
    }

    /// Only DM sessions are coalesced: a chat session still summarises every
    /// run as it completes, with the client the run resolved.
    #[tokio::test]
    async fn a_chat_session_still_summarises_every_run() {
        let llm = ScriptedLlm::always(summary_reply()).await;
        let h = harness(&llm, Duration::from_secs(600), Duration::from_secs(600));
        let session = h.state.session_manager.get_or_create(h.tester, "web");
        let client = alms_runtime::LlmClient::new(alms_runtime::LlmConfig {
            base_url: llm.base_url(),
            api_key: DUMMY_KEY.into(),
            default_model: "summary-model".into(),
            timeout_secs: 5,
            ..alms_runtime::LlmConfig::default()
        })
        .unwrap();

        for n in 0..3 {
            let req = request(h.tester, session.id, &session.context_id, n);
            super::super::lifecycle::spawn_run_summary(&h.state, client.clone(), req);
            // One at a time, so the optimistic upsert never has to retry and
            // the count is exactly one call per run.
            h.drain().await;
        }

        assert_eq!(llm.calls(), 3);
        assert_eq!(h.state.dm_summaries.live_rows(), 0);
    }
}
