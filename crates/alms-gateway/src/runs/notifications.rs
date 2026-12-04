// SPDX-License-Identifier: Apache-2.0

//! DM notification routing, scheduler integration, and trigger loops.

use super::dm_own_actions::{DM_OWN_ACTIONS_MAX_CHARS, format_own_dm_actions};
use super::job_episode::{self, EPISODE_DEADLINE_SECS, RunCompletion};
use super::{RunParams, find_user_facing_session};
use crate::cron_utils;
use crate::server::AppState;
use crate::sse::SseEventData;
use alms_core::{AgentId, JobId, JobSchedule, JobStatus, Run, RunId, RunStatus, SessionId};
use alms_session::job_store::{DispatchFailureOutcome, RecordRunOutcome};
use alms_tools::message_sender::ConversationEndReason;
use chrono::Utc;
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use tracing::{debug, error, info, instrument, warn};

use super::lifecycle::execute_run_guarded;
const JOB_DISPATCH_MAX_ATTEMPTS: u32 = 3;
const JOB_DISPATCH_RETRY_BASE_SECS: u64 = 5;
/// Bounded retry budget for the durable episode-close job write (#1233).
pub(super) const JOB_REARM_MAX_ATTEMPTS: u32 = 3;
/// Base backoff between episode-close write retries. Short on purpose: the
/// write is a local SQLite statement, and `close_episode` holds the job's
/// completion/cancellation gate across the retries.
const JOB_REARM_RETRY_BASE_MS: u64 = 100;

// ---------------------------------------------------------------------------
// Scheduler integration
// ---------------------------------------------------------------------------

/// Receives fired job IDs from the scheduler and dispatches agent runs.
///
/// Admission is awaited on this dedicated producer task. The admitted run
/// executes as queue work, so the loop can receive the next firing once the
/// work is submitted without spawning an unbounded task per firing.
pub(crate) async fn scheduler_fire_loop(mut rx: mpsc::UnboundedReceiver<JobId>, state: AppState) {
    while let Some(job_id) = rx.recv().await {
        let Some(job) = state.job_store.get(job_id) else {
            continue;
        };
        if job.status().is_terminal() {
            continue;
        }
        let Ok(reservation) = state.agent_queue.reserve(job.agent_id).await else {
            break;
        };
        if dispatch_job_firing(&state, job_id, reservation)
            .await
            .is_break()
        {
            break;
        }
    }
}

/// Put one job firing on its agent's queue, visibly (#181).
///
/// The job's `Run` exists, `Queued`, from the moment the firing is admitted,
/// and `run_created` carries its real queue position. A firing that lands
/// while the agent is mid-run waits behind that run by design (one run at a
/// time per agent), and it used to wait invisibly: the `Run` was created
/// inside the queue work item, so until the agent got to it `GET /runs` had
/// nothing and the log said only "Scheduled job fired". Two agents read
/// that as a broken scheduler.
///
/// Same shape as [`enqueue_triggered_run`]: reserve first (the caller does),
/// then register the run under the admission guard and the job cancellation
/// gate ([`admit_job_run`]), then submit held on a start signal so
/// `run_created` is published before the run can start. Normal priority, as
/// before: a firing still yields only to other normal-priority work.
///
/// Returns `Break` only when the queue has closed under the firing, which
/// happens at shutdown.
#[instrument(level = "info", skip(state, reservation), fields(job_id = %job_id))]
async fn dispatch_job_firing(
    state: &AppState,
    job_id: JobId,
    reservation: crate::session_queue::Reservation,
) -> std::ops::ControlFlow<()> {
    let admitted = match admit_job_run(state, job_id).await {
        Ok(Some(admitted)) => admitted,
        Ok(None) => return std::ops::ControlFlow::Continue(()),
        Err(dispatch_error) => {
            drop(reservation);
            record_job_dispatch_failure(state, job_id, dispatch_error).await;
            return std::ops::ControlFlow::Continue(());
        }
    };
    let (run_id, session_id, agent_id) = (admitted.run_id, admitted.session_id, admitted.agent_id);

    let (start_tx, start_rx) = tokio::sync::oneshot::channel();
    let work_state = state.clone();
    let receipt = match reservation.submit(Box::pin(async move {
        let _ = start_rx.await;
        admitted.execute(work_state).await;
    })) {
        Ok(receipt) => receipt,
        Err(error) => {
            abandon_admitted_job_run(state, job_id, run_id, session_id).await;
            warn!(
                ?error,
                run_id = %run_id.0,
                "Scheduled job queue closed before dispatch"
            );
            return std::ops::ControlFlow::Break(());
        }
    };
    // Same count `create_run` reports for a normal-priority run: submitted
    // normal work ahead of this one, plus the run the agent is on now, which
    // has already left the pending queue.
    let agent_running = state.run_manager.agent_has_running_run(agent_id);
    let queued_behind = receipt.queued_ahead() + usize::from(agent_running);
    info!(
        run_id = %run_id.0,
        queued_behind,
        "Job fired -> run {} queued",
        run_id.0
    );

    let event_state = state.clone();
    let event_task = tokio::spawn(async move {
        event_state
            .run_manager
            .send_session_event(
                session_id,
                run_id,
                SseEventData::run_created(
                    run_id,
                    session_id,
                    true,
                    Some("job".to_string()),
                    queued_behind,
                ),
            )
            .await;
        let _ = start_tx.send(());
    });
    let _ = event_task.await;
    std::ops::ControlFlow::Continue(())
}

/// A job firing admitted to its agent's queue: its `Run` is registered
/// `Queued` with a cancel token, and its episode is open with this run as
/// turn 1. What remains is to execute it once the agent is free.
pub(super) struct AdmittedJobRun {
    job_id: JobId,
    run_id: RunId,
    session_id: SessionId,
    agent_id: alms_core::AgentId,
    input: String,
    context_id: String,
    cancel_token: CancellationToken,
}

impl AdmittedJobRun {
    /// Run the turn. Awaits completion; errors are handled inside
    /// `execute_run`, whose exit hooks drive the episode from here on.
    ///
    /// The episode's clock starts here, not at admission: the D6 catch-up
    /// and the 4-hour deadline measure the episode, and the queue wait
    /// before this point is not part of it (see
    /// [`job_episode::JobEpisodeTracker::start_turn_one`]).
    pub(super) async fn execute(self, state: AppState) {
        state.job_episodes.start_turn_one(self.job_id, self.run_id);
        execute_run_guarded(
            state,
            RunParams {
                run_id: self.run_id,
                session_id: self.session_id,
                agent_id: self.agent_id,
                input: self.input,
                context_id: self.context_id,
                cancel_token: self.cancel_token,
                is_peer_message: false,
                is_system_triggered: true,
                input_pre_persisted: false,
                dm_ended_peer: None,
            },
        )
        .await;
    }
}

/// Register a firing's run before it waits on the agent queue (#181).
///
/// `Ok(None)` means the firing is skipped: the job is gone or terminal, or
/// its episode is still open (the D6 absorb guard). `Err` is a dispatch
/// failure -- the job session was deleted under the admission guard, or the
/// run could not be registered durably -- and goes through the bounded
/// dispatch retry.
///
/// The run and the episode are created together under
/// `job_trigger_cancellation_gate`, the gate `DELETE /jobs` holds while it
/// records operator intent, removes the episode and sweeps
/// `cancel_runs_for_job`. The terminal re-check sits under it for the reason
/// `enqueue_triggered_run`'s operator-cancel check does: a cancellation
/// either lands first, and the firing is skipped, or lands after and finds
/// the queued run and the episode to cancel. Before #181 the run was created
/// after dequeue with no gate, so a `DELETE` landing between the fire path's
/// status check and its run insert missed the run, which then spent a turn.
///
/// The episode opens here rather than at dequeue, so the queued run is turn
/// 1 from the start:
/// - a second firing during the wait is absorbed into the D6 catch-up
///   instead of queueing a second run;
/// - `GET /jobs` shows the open episode while the firing waits;
/// - a `DELETE /jobs` that lands during the wait finds the episode under the
///   gate, together with the run.
///
/// The episode's clock does not start here. The D6 missed-tick window and
/// the 4-hour deadline both count from when turn 1 starts
/// ([`AdmittedJobRun::execute`]). The queued turn runs after any tick that
/// passes during the wait, so that tick is not missed, and the wait is not
/// part of the episode's time budget.
pub(super) async fn admit_job_run(
    state: &AppState,
    job_id: JobId,
) -> alms_core::AlmsResult<Option<AdmittedJobRun>> {
    // The job may have been cancelled between scheduling and firing.
    let Some(job) = state.job_store.get(job_id) else {
        info!("Skipping fired job — not found in store");
        return Ok(None);
    };
    if job.status().is_terminal() {
        info!("Skipping fired job — already cancelled");
        return Ok(None);
    }

    // #1198 D6 defensive guard: a firing that lands while the job's episode
    // is still open (unreachable under re-arm-at-close, but a future
    // scheduler change or a bootstrap past-due re-fire could produce it) is
    // absorbed into the episode's coalesced catch-up dirty-bit instead of
    // overlapping on the shared job session.
    if state.job_episodes.absorb_fire_if_open(job_id) {
        return Ok(None);
    }

    // Use a stable context_id so each job accumulates session history across firings.
    let context_id = format!("job_{}", job_id.0);
    let session = state
        .session_manager
        .get_or_create(job.agent_id, &context_id);
    let session_id = session.id;

    let admission_guard =
        super::lifecycle::acquire_run_admission_guard(&state.run_admission_gates, session_id).await;
    state.session_manager.get(session_id)?;

    let run = Run::for_job(session_id, job.agent_id, job.prompt.clone(), job_id);
    let run_id = run.run_id;
    let cancel_token = CancellationToken::new();
    let job_trigger_cancellation_gate = state.job_trigger_cancellation_gate.lock();
    if state
        .job_store
        .get(job_id)
        .is_none_or(|job| job.status().is_terminal())
    {
        info!("Skipping fired job — cancelled during admission");
        return Ok(None);
    }
    // Registered before the insert so the run is cancellable (by
    // `POST /runs/{id}/cancel` and by `DELETE /jobs`) for its whole queued
    // life, not only once it starts.
    state
        .run_manager
        .register_cancel_token(run_id, cancel_token.clone());
    if let Err(error) = state.run_manager.insert_run(run.clone()) {
        state.run_manager.remove_cancel_token(run_id);
        return Err(error);
    }
    // #1198: open the job episode with this run as turn 1. From here on,
    // completion bookkeeping (card + record_run + recurring re-arm) is
    // owned by `close_episode`, driven by `finish_episode_run` at every
    // `execute_run` exit — the episode stays open across triggered DMs and
    // background subagents until quiescence or the 4-hour deadline.
    state
        .job_episodes
        .open(job_id, session_id, job.agent_id, run_id);
    drop(job_trigger_cancellation_gate);
    drop(admission_guard);

    Ok(Some(AdmittedJobRun {
        job_id,
        run_id,
        session_id,
        agent_id: job.agent_id,
        input: run.input,
        context_id,
        cancel_token,
    }))
}

/// Undo an admitted firing whose work item never reached the queue (it
/// closed under us, which happens at shutdown).
///
/// The run is marked failed and the episode is dropped without closing it.
/// Closing would run the completion block -- card, `record_run`, re-arm --
/// for a turn that never happened, and would mark a one-shot `Completed`.
/// Dropped, the job keeps the `next_run_at` it fired on, and the next boot's
/// catch-up re-fires it (`bootstrap_fire_at`).
async fn abandon_admitted_job_run(
    state: &AppState,
    job_id: JobId,
    run_id: RunId,
    session_id: SessionId,
) {
    state.job_episodes.remove(job_id);
    if let Err(persistence_error) = state
        .run_manager
        .try_mark_run_as_failed(run_id, "Run queue closed before dispatch".to_string())
    {
        state
            .run_manager
            .send_event(
                run_id,
                session_id,
                SseEventData::run_error(
                    run_id,
                    &format!(
                        "Scheduled run dispatch failure could not be persisted: {persistence_error}"
                    ),
                ),
            )
            .await;
    }
    state.run_manager.remove_cancel_token(run_id);
}

/// Bounded retry for a firing that could not be admitted.
async fn record_job_dispatch_failure(
    state: &AppState,
    job_id: JobId,
    dispatch_error: alms_core::AlmsError,
) {
    error!("Job {} run dispatch failed: {}", job_id, dispatch_error);
    let Some(job) = state.job_store.get(job_id) else {
        return;
    };
    if job.status().is_terminal() {
        return;
    }
    let multiplier = 1u64 << job.retry_count().min(6);
    let delay_secs = JOB_DISPATCH_RETRY_BASE_SECS.saturating_mul(multiplier);
    let retry_at =
        Utc::now() + chrono::Duration::seconds(delay_secs.try_into().unwrap_or(i64::MAX));
    match state.job_store.record_dispatch_failure(
        job_id,
        dispatch_error.to_string(),
        retry_at,
        JOB_DISPATCH_MAX_ATTEMPTS,
    ) {
        Ok(DispatchFailureOutcome::RetryScheduled { attempt, retry_at }) => {
            state
                .scheduler
                .schedule_once(
                    job_id,
                    tokio::time::Instant::now() + std::time::Duration::from_secs(delay_secs),
                )
                .await;
            warn!(
                %job_id,
                attempt,
                max_attempts = JOB_DISPATCH_MAX_ATTEMPTS,
                %retry_at,
                "Scheduled bounded retry after job dispatch failure"
            );
        }
        Ok(DispatchFailureOutcome::Exhausted { attempts }) => {
            error!(%job_id, attempts, "Job dispatch retry budget exhausted");
        }
        Ok(DispatchFailureOutcome::RefusedTerminal | DispatchFailureOutcome::NotFound) => {}
        Err(error) => {
            error!(%job_id, %error, "Failed to persist job dispatch failure");
        }
    }
}

// ---------------------------------------------------------------------------
// Job episodes (#1198): deferred completion, quiescence, deadline sweep
// ---------------------------------------------------------------------------

/// Completion-card statistics for a closed episode.
pub(super) struct EpisodeCloseStats {
    pub turns: usize,
    pub dm_count: usize,
    pub subagent_count: usize,
    pub timed_out: bool,
    /// Pending items left open at a deadline-forced close (0 for
    /// quiescent closes). Detach-and-complete: these keep running on
    /// their own lifecycle.
    pub detached: usize,
}

/// Feed one episode-run exit into the tracker and run the close side
/// effects when the episode reaches quiescence.
///
/// MUST be called from **every** `execute_run` exit for job-stamped runs —
/// the five sites are the pre-cancel early exit, the resolve-failure exit,
/// the token-budget rejection exit, the runtime-construction failure exit,
/// and the common terminal tail. A missed exit leaks the episode's
/// `in_flight_runs` reservation and stalls the close until the deadline
/// sweep (see the design doc, step 4).
pub(super) async fn finish_episode_run(
    state: &AppState,
    job_id: Option<JobId>,
    run_id: RunId,
    tool_calls: &[alms_core::ToolCallRecord],
) {
    let Some(job_id) = job_id else { return };
    let opened_dms = job_episode::dms_opened(tool_calls);
    let opened_subagents = job_episode::subagents_spawned(tool_calls);
    match state
        .job_episodes
        .on_run_complete(job_id, run_id, opened_dms, opened_subagents)
    {
        RunCompletion::Closed(episode) => {
            info!(
                job_id = %job_id,
                run_id = %run_id.0,
                turns = episode.runs.len(),
                "Job episode quiescent — closing"
            );
            close_episode(state, *episode, false).await;
        }
        RunCompletion::Open => {
            debug!(
                job_id = %job_id,
                run_id = %run_id.0,
                "Episode run completed — episode stays open (pending work / in-flight runs)"
            );
        }
        RunCompletion::Untracked => {}
    }
}

/// Release a continuation reservation when admission ends before a durable
/// run exists. If it was the episode's final outstanding work item, perform
/// the normal close side effects immediately.
async fn abandon_episode_continuation(state: &AppState, job_id: Option<JobId>) {
    let Some(job_id) = job_id else { return };
    match state.job_episodes.abandon_reserved_continuation(job_id) {
        RunCompletion::Closed(episode) => {
            info!(
                job_id = %job_id,
                "Abandoned continuation admission was the episode's final reservation"
            );
            close_episode(state, *episode, false).await;
        }
        RunCompletion::Open => {
            debug!(
                job_id = %job_id,
                "Released abandoned continuation reservation; episode remains open"
            );
        }
        RunCompletion::Untracked => {}
    }
}

/// Close a job episode: completion card, `record_run`, and the recurring
/// re-arm / coalesced catch-up (D6). `timed_out` marks a deadline-forced
/// close (D5 detach-and-complete) — the card carries a deadline note and
/// the pending items are left running.
///
/// Owns what used to be `fire_job_run`'s post-run block, generalized from
/// "after the one turn" to "after the whole episode".
pub(super) async fn close_episode(
    state: &AppState,
    episode: job_episode::JobEpisode,
    timed_out: bool,
) {
    let job_id = episode.job_id;

    // A completion and DELETE /jobs are mutually exclusive visible outcomes.
    // Hold the gate through the notification fanout so a cancellation cannot
    // win after the pre-check yet before the card is emitted.
    let job_completion_cancellation_gate = state.job_completion_cancellation_gate(job_id);
    let job_completion_cancellation_guard = job_completion_cancellation_gate.lock().await;
    // Guard: if the job was cancelled (or deleted) while the episode was
    // open, do not notify / overwrite the Cancelled status / re-arm.
    // Generalizes the pre-#1198 cancelled-during-run guard.
    let Some(job) = state.job_store.get(job_id) else {
        info!(job_id = %job_id, "Job disappeared during episode — skipping close");
        return;
    };
    if job.status().is_terminal() {
        info!(job_id = %job_id, "Job was cancelled during episode — skipping close");
        return;
    }

    // The card's run handle is the episode's final run (turn 1 when no
    // async work happened — the pre-#1198 shape).
    let last_run = episode
        .runs
        .last()
        .copied()
        .unwrap_or_else(alms_core::RunId::new);
    let stats = EpisodeCloseStats {
        turns: episode.runs.len(),
        dm_count: episode.dm_total,
        subagent_count: episode.subagent_total,
        timed_out,
        detached: episode.pending_count(),
    };

    // -- Job completion notification --
    // Send a notification to the agent's most recent user-facing session
    // so the user can see that the job ran (even if they weren't watching
    // the hidden job_* session).
    notify_job_completion(
        state,
        job.agent_id,
        &job.prompt,
        last_run,
        job_id,
        Some(&stats),
    )
    .await;

    // Update the job record and re-arm. The S1 guard (#1202, Tim's review):
    // `notify_job_completion` above AWAITED between the Cancelled pre-check
    // and this write — a `DELETE /jobs` landing in that window used to flip
    // the job `Cancelled -> Active` and re-arm it (a cancelled recurring
    // job resurrected). The store's absorbing-`Cancelled` guard now refuses
    // the stale write, and every re-arm below is gated on `Recorded`.
    record_and_rearm(state, &job, &episode, timed_out).await;
    drop(job_completion_cancellation_guard);
}

/// Record the episode's run on the job and re-arm recurring schedules —
/// the D6 coalesced catch-up when >=1 cron tick elapsed during the
/// episode, otherwise the normal next-tick arm.
///
/// Split out of [`close_episode`] so the S1 race shape is directly
/// testable: the caller holds a `job` snapshot read BEFORE the completion
/// fanout, and a `DELETE /jobs` may have landed since. Correctness does
/// not depend on the snapshot's freshness — `JobStore::record_run`'s
/// absorbing-`Cancelled` guard refuses the stale write atomically (same
/// entry lock as `cancel`), and the `Recorded` gate here skips the
/// scheduler re-arm on refusal.
pub(super) async fn record_and_rearm(
    state: &AppState,
    job: &alms_core::job::Job,
    episode: &job_episode::JobEpisode,
    timed_out: bool,
) {
    let job_id = episode.job_id;
    let now = Utc::now();
    match &job.schedule {
        JobSchedule::Once { .. } => {
            // A one-shot closes as Completed. Refusal means another terminal
            // transition (normally operator cancellation) won the race.
            match record_run_with_retry(
                state,
                job_id,
                now,
                JobStatus::Completed,
                None,
                Some(if timed_out {
                    alms_core::JobTerminalReason::DeadlineReached
                } else {
                    alms_core::JobTerminalReason::Completed
                }),
            )
            .await
            {
                Ok(RecordRunOutcome::Recorded) => {}
                Ok(outcome) => {
                    info!(job_id = %job_id, ?outcome, "record_run not applied at episode close")
                }
                Err(error) => {
                    // #1233: the one-shot ran but could not be marked
                    // terminal. Nothing durable can be written — the store is
                    // what is failing — so the honest outcome is: count it,
                    // and say plainly that a restart will replay this job.
                    state.job_store.record_rearm_failure();
                    error!(
                        job_id = %job_id,
                        attempts = JOB_REARM_MAX_ATTEMPTS,
                        %error,
                        "One-shot job completion could not be persisted after the retry budget. \
                         The job stays non-terminal and WILL RE-FIRE at the next daemon restart; \
                         run `DELETE /jobs/{job_id}` to suppress the replay (#1233)"
                    );
                }
            }
        }
        JobSchedule::Recurring { cron } => {
            // D6: coalesced catch-up. If at least one cron tick elapsed
            // while the episode was open (or the defensive fire-path guard
            // absorbed a firing), fire exactly ONE catch-up now — missed
            // ticks never queue individually (identical prompts; see the
            // design doc § D6).
            let missed = episode.catch_up_queued
                || cron_utils::next_after(cron, episode.started_at)
                    .map(|t| t <= now)
                    .unwrap_or(false);
            if missed {
                match record_run_with_retry(state, job_id, now, JobStatus::Active, Some(now), None)
                    .await
                {
                    Ok(RecordRunOutcome::Recorded) => {
                        // Route through the scheduler with a zero delay so the
                        // catch-up reuses the normal fire path (cancellation
                        // checks, per-agent queueing, the absorb guard).
                        state
                            .scheduler
                            .schedule_once(job_id, tokio::time::Instant::now())
                            .await;
                        info!(
                            job_id = %job_id,
                            "Episode outlived >=1 cron tick — coalesced catch-up fired (D6)"
                        );
                    }
                    Ok(outcome) => {
                        info!(
                            job_id = %job_id,
                            ?outcome,
                            "Job cancelled/removed during episode close — catch-up skipped (S1)"
                        );
                    }
                    Err(error) => rearm_after_failed_close(state, job_id, cron, now, &error).await,
                }
            } else {
                let next = cron_utils::next_after(cron, now);
                if next.is_none() {
                    warn!("Recurring cron '{}' has no future occurrences", cron);
                }
                match record_run_with_retry(state, job_id, now, JobStatus::Active, next, None).await
                {
                    Ok(RecordRunOutcome::Recorded) => {
                        if let Some(next) = next {
                            let delay = (next - now).to_std().unwrap_or(std::time::Duration::ZERO);
                            let instant = tokio::time::Instant::now() + delay;
                            state.scheduler.schedule_once(job_id, instant).await;
                            info!("Recurring job re-armed for {}", next);
                        }
                    }
                    Ok(outcome) => {
                        info!(
                            job_id = %job_id,
                            ?outcome,
                            "Job cancelled/removed during episode close — re-arm skipped (S1)"
                        );
                    }
                    Err(error) => rearm_after_failed_close(state, job_id, cron, now, &error).await,
                }
            }
        }
    }
}

/// Persist an episode-close job write under a bounded retry budget (#1233).
///
/// `JobStore::transition_job` persists BEFORE committing to memory, so an
/// `Err` here means neither SQLite nor memory advanced: the job is still
/// `Active` with `next_run_at` pinned to the tick that already fired. Before
/// this budget existed, the caller's only response was an `error!` line, so a
/// single transient SQLite failure silently stopped a recurring job until the
/// next daemon restart (Tim's S1 on #1225, carried forward through #1230).
///
/// The only other `Err` source is lifecycle-revision exhaustion at
/// `MAX_LIFECYCLE_REVISION` (`i64::MAX`), which is unreachable in practice;
/// retrying it is harmless because the retries are bounded and sub-second.
async fn record_run_with_retry(
    state: &AppState,
    job_id: JobId,
    ran_at: chrono::DateTime<Utc>,
    new_status: JobStatus,
    next_run_at: Option<chrono::DateTime<Utc>>,
    terminal_reason: Option<alms_core::JobTerminalReason>,
) -> alms_core::AlmsResult<RecordRunOutcome> {
    let mut attempt = 1u32;
    loop {
        let result = state.job_store.record_run_with_reason(
            job_id,
            ran_at,
            new_status,
            next_run_at,
            terminal_reason,
        );
        match result {
            Ok(outcome) => return Ok(outcome),
            Err(error) if attempt < JOB_REARM_MAX_ATTEMPTS => {
                warn!(
                    %job_id,
                    attempt,
                    max_attempts = JOB_REARM_MAX_ATTEMPTS,
                    %error,
                    "Episode-close job write failed — retrying"
                );
                let backoff = JOB_REARM_RETRY_BASE_MS.saturating_mul(1u64 << (attempt - 1));
                tokio::time::sleep(std::time::Duration::from_millis(backoff)).await;
                attempt += 1;
            }
            Err(error) => return Err(error),
        }
    }
}

/// Keep a recurring job alive after its episode-close write exhausted the
/// retry budget (#1233).
///
/// The guarantee is deliberately narrower than a clean close, because the
/// durable store is exactly what is failing: nothing new can be persisted.
/// What this does guarantee is that the job does not *silently stop*.
///
/// - The job is re-armed **in memory** at its next cron occurrence, so the
///   schedule keeps running. The next occurrence is used rather than an
///   immediate catch-up so a persistently failing store cannot turn every
///   close into another immediate firing.
/// - The failure is counted in `job_rearm_failures_total`, surfaced by
///   `GET /operations/metrics`, so the degradation is observable rather than
///   buried in a log line.
/// - **Both SQLite and memory keep the stale `next_run_at`.**
///   `JobStore::transition_job` persists before `*entry = candidate`, so a
///   failed write advances neither. The in-memory job is what `GET /jobs`
///   serves, so the API reports a `next_run_at` in the *past* while the
///   scheduler is actually armed for the next occurrence, and `jobs-tab.js`
///   renders that past date verbatim — this is the symptom an operator sees
///   first. The next successful run overwrites it; a restart before then
///   replays that tick through the staggered boot catch-up (#1235).
async fn rearm_after_failed_close(
    state: &AppState,
    job_id: JobId,
    cron: &str,
    now: chrono::DateTime<Utc>,
    error: &alms_core::AlmsError,
) {
    state.job_store.record_rearm_failure();
    let Some(next) = cron_utils::next_after(cron, now) else {
        error!(
            %job_id,
            attempts = JOB_REARM_MAX_ATTEMPTS,
            %error,
            "Episode-close job write failed after the retry budget and cron '{cron}' has no \
             future occurrence — the job is stopped (#1233)"
        );
        return;
    };
    let delay = (next - now).to_std().unwrap_or(std::time::Duration::ZERO);
    state
        .scheduler
        .schedule_once(job_id, tokio::time::Instant::now() + delay)
        .await;
    error!(
        %job_id,
        attempts = JOB_REARM_MAX_ATTEMPTS,
        %error,
        next_fire_at = %next,
        "Episode-close job write failed after the retry budget — job re-armed IN MEMORY ONLY. \
         The persisted next_run_at is stale until the next successful run (#1233)"
    );
}

/// The D5 deadline sweep: force-close episodes past their 4-hour deadline
/// with detach-and-complete semantics (the job completes with a deadline
/// note; still-live pending work keeps running, never force-cancelled).
///
/// Races degrade gracefully: a run completing after the sweep removed its
/// episode reports `Untracked` and finishes as a plain run; a later
/// DM/subagent resolution misses and falls back to default routing.
pub(crate) async fn job_episode_sweep_loop(state: AppState) {
    let mut ticker = tokio::time::interval(std::time::Duration::from_secs(
        job_episode::EPISODE_SWEEP_INTERVAL_SECS,
    ));
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tokio::select! {
            _ = state.shutdown_token.cancelled() => break,
            _ = ticker.tick() => {
                for episode in state.job_episodes.take_expired() {
                    warn!(
                        job_id = %episode.job_id,
                        pending = episode.pending_count(),
                        in_flight_runs = episode.in_flight_runs,
                        "Job episode deadline reached — detach-and-complete (#1198 D5)"
                    );
                    close_episode(&state, episode, true).await;
                }
                release_expired_dm_holds(&state).await;
            }
        }
    }
}

/// The run that reports a held group on its own, and its source label.
///
/// It runs on the chat the group was held for. Its fold (#1299) is
/// `folded_peer`:
///
/// - **Deadline**: `None`. A timer caused this turn, not a peer's message or
///   end, so there is no cap -> end -> re-open loop to stop, and the report
///   asks the agent to follow up with exactly these peers (a promised
///   re-review, a DM still open).
/// - **Cut short**: the interrupted peer. That end is what woke the agent,
///   like any end that releases a group, and re-opening with a peer whose
///   run just died is the reflex the fold exists to stop.
/// - **Routed elsewhere** (the last sibling's end resolved to a job
///   episode): the routed peer, for the same reason. Its end woke the
///   agent here as well as in the job.
///
/// The label is `notification:dm_ended:<folded peer>`, or with no fold
/// `notification:dm_ended:<most recently held peer>`.
pub(super) fn held_release_target(
    group: &super::dm_holds::HeldGroup,
    folded_peer: Option<&str>,
) -> (TriggeredRunTarget, String) {
    let label_peer = folded_peer.map(str::to_string).or_else(|| {
        group
            .ends
            .iter()
            .max_by_key(|end| end.ended_at)
            .map(|end| end.peer_name.clone())
    });
    (
        TriggeredRunTarget {
            session_id: group.session_id,
            context_id: group.context_id.clone(),
            job_id: None,
            dm_ended_peer: folded_peer.map(str::to_string),
        },
        format!(
            "notification:dm_ended:{}",
            label_peer.as_deref().unwrap_or_default()
        ),
    )
}

/// Release every held DM-end group past `dm_holds::HOLD_MAX_SECS` as its own
/// report run on the chat it was held for, naming the sibling DMs that are
/// still open (DM-chain PR-D). Called by [`job_episode_sweep_loop`] each
/// tick; a still-open sibling that ends later is reported on its own.
///
/// The run folds no peer ([`held_release_target`]).
pub(super) async fn release_expired_dm_holds(state: &AppState) {
    for group in state.held_dm_ends.take_expired() {
        let reader = state
            .session_manager
            .store()
            .and_then(|store| store.load_agent_by_id(group.agent_id).ok())
            .flatten()
            .map(|record| record.name);
        let Some(reader) = reader else {
            warn!(
                agent_id = %group.agent_id.0,
                session_id = %group.session_id.0,
                held = group.ends.len(),
                "Held DM ends reached their deadline but the agent is gone — dropped"
            );
            continue;
        };
        let (target, label) = held_release_target(&group, None);
        warn!(
            agent_id = %group.agent_id.0,
            session_id = %group.session_id.0,
            held = group.ends.len(),
            still_open = ?group.still_open,
            "Held DM ends reached their deadline with sibling DMs still open — \
             reporting them now"
        );
        let input = super::dm_holds::build_ends_report(
            state,
            group.agent_id,
            &reader,
            group.ends,
            &group.still_open,
            None,
        );
        enqueue_triggered_run(
            state,
            group.agent_id,
            target.session_id,
            input,
            target.context_id,
            label,
            false,
            target.job_id,
            target.dm_ended_peer,
        )
        .await;
    }
}

/// Character cap for the job-name label shown on the completion card.
const JOB_NAME_MAX_CHARS: usize = 60;

/// Send a job-completion notification to the agent's most recent user-facing
/// session. This makes job runs visible in the chat without creating a full
/// notification run (which would trigger another LLM call).
async fn notify_job_completion(
    state: &AppState,
    agent_id: alms_core::AgentId,
    job_prompt: &str,
    run_id: RunId,
    job_id: JobId,
    episode: Option<&EpisodeCloseStats>,
) {
    // Determine the outcome from the completed run. `fetchable` marks the
    // Completed arm — the only case where the full text lives on
    // `run.output` and is therefore retrievable via GET /runs/{run_id}
    // (#1196). Failed/cancelled text isn't fetchable, so those arms never
    // signal a fetch regardless of capping.
    let (status, raw_summary, fetchable) = match state.run_manager.get_run(run_id) {
        Some(run) => match run.status() {
            RunStatus::Completed => ("success", run.output.unwrap_or_default(), true),
            RunStatus::Failed => (
                "error",
                run.error.unwrap_or_else(|| "unknown error".to_string()),
                false,
            ),
            RunStatus::Cancelled => ("cancelled", "run was cancelled".to_string(), false),
            RunStatus::Queued | RunStatus::Running => {
                // Shouldn't happen — execute_run already returned.
                ("unknown", "run still in progress".to_string(), false)
            }
        },
        None => ("error", "run record not found".to_string(), false),
    };

    // #1198 D5: a deadline-forced close prepends a note so the card (and
    // the persisted marker) say WHY the job completed with work still
    // open. The run-derived status is kept — the final turn itself may
    // have succeeded; only the episode's wait was cut short.
    //
    // N1 (Tim on #1202): the note is applied BEFORE the cap. The SSE
    // constructor re-caps its summary at the same JOB_SUMMARY_MAX_CHARS —
    // capping first and prepending after made an at-cap deadline close
    // diverge between the live SSE payload (note pushed the text over the
    // cap, tail re-clipped) and the persisted marker (kept the full text).
    // Composing first and capping once keeps both surfaces byte-identical.
    let raw_summary = match episode {
        Some(stats) if stats.timed_out => format!(
            "[Episode deadline reached after {}h — {} pending task(s) detached]\n{raw_summary}",
            EPISODE_DEADLINE_SECS / 3600,
            stats.detached,
        ),
        _ => raw_summary,
    };

    // Single cap for both surfaces: JOB_SUMMARY_MAX_CHARS (4000, #1196) so
    // "Show more" reveals a useful chunk inline while a runaway output (or
    // provider error body — S2 #1196) can't land untruncated in session
    // history. `truncated` keeps the #1196 contract: "the full output is
    // fetchable via GET /runs/{run_id}" — only the Completed arm signals it.
    let (summary, capped) =
        crate::sse::truncate_chars(&raw_summary, crate::sse::JOB_SUMMARY_MAX_CHARS);
    let truncated = fetchable && capped;

    // Find the agent's most recent user-facing session (exclude internal sessions).
    let Some(target) = find_user_facing_session(&state.session_manager, agent_id) else {
        debug!(
            "No user-facing session for agent {} — skipping job notification",
            agent_id
        );
        return;
    };
    let target_session_id = target.id;

    // Build the display label for the prompt. Collapse any newlines to spaces
    // FIRST so the label is single-line: the marker text is
    // `[Scheduled job {label}] {job_name}\n{summary}`, and the frontend splits
    // name-vs-summary on the first newline. A prompt with a newline in its
    // leading ~60 chars would otherwise leak its tail into the summary (#1196
    // defect b). Truncation is char-based via `truncate_chars`.
    let single_line_prompt = job_prompt.replace(['\n', '\r'], " ");
    let (job_name, _) = crate::sse::truncate_chars(&single_line_prompt, JOB_NAME_MAX_CHARS);

    // Deep-link handle to the job's hidden session — the same context id
    // `admit_job_run` uses (`job_{job_id}`) so consumers can resolve the run's
    // originating session.
    let job_session_id = format!("job_{}", job_id.0);

    // #1217: the context handle above is NOT a `SessionId` — `GET /session/{id}`
    // (`Path<SessionId>`) can't resolve it, so the card's "Go to job session"
    // button 400s when it navigates by the handle. Resolve the job session's
    // real random `SessionId` here (the same `(agent_id, "job_{id}")` key
    // `admit_job_run` creates it under) and emit THAT so the button navigates
    // by a value the session endpoint accepts. `None` if the hidden session
    // isn't resident (e.g. evicted) — the card then just omits the button.
    let job_session_uuid = state
        .session_manager
        .session_id_for_context(agent_id, &job_session_id)
        .map(|sid| sid.0.to_string());

    // Send SSE event to the target session so connected UI clients see it.
    state
        .run_manager
        .send_session_event(
            target_session_id,
            alms_core::RunId::new(), // no associated run on this session
            SseEventData::job_completed(
                target_session_id,
                &job_name,
                status,
                &summary,
                run_id,
                job_id,
                &job_session_id,
                job_session_uuid.as_deref(),
                truncated,
            ),
        )
        .await;

    // Persist a marker message to the session history so it appears on reload.
    let label = match status {
        "success" => "completed",
        "error" => "failed",
        _ => "finished",
    };
    super::markers::persist_lifecycle_marker(
        &state.session_manager,
        target_session_id,
        "job_notification",
        format!("[Scheduled job {label}] {job_name}\n{summary}"),
        // Deep-link handles (#1196): run_id lets the card fetch the full
        // persisted output via GET /runs/{run_id}; job_id / job_session_id
        // identify the firing job and its hidden session. `job_session_uuid`
        // (#1217) is the hidden session's real `SessionId` — the reload mirror
        // of the SSE field, and the value the card's "Go to job session"
        // button navigates by (the `job_session_id` context handle is not a
        // `SessionId`). `truncated` is the authoritative "there is more to
        // fetch" flag the card keys on (the reload mirror of the SSE field).
        {
            let mut meta = serde_json::json!({
                "job_status": status,
                "run_id": run_id.0.to_string(),
                "job_id": job_id.0.to_string(),
                "job_session_id": job_session_id,
                "job_session_uuid": job_session_uuid,
                "truncated": truncated,
            });
            // #1198: episode stats (additive — pre-episode markers simply
            // lack the key, and consumers treat it as optional).
            if let Some(stats) = episode {
                meta["episode"] = serde_json::json!({
                    "turns": stats.turns,
                    "dm_count": stats.dm_count,
                    "subagent_count": stats.subagent_count,
                    "timed_out": stats.timed_out,
                    "detached": stats.detached,
                });
            }
            meta
        },
    );

    info!(
        "Job notification sent to session {} (status={status})",
        target_session_id.0
    );
}

/// Forward a `dm_conversation_ended` signal to the agent's user-facing
/// web-chat session. Two separable concerns:
///
/// - The `dm_conversation_ended` SSE event is emitted **unconditionally**.
///   It is the ONLY path that clears the "Chatting with {peer}" status on
///   the web-chat (`clearAgentPhase`): `dm_lifecycle.rs` emits
///   `dm_conversation_ended` on the DM-session stream (which the operator is
///   not viewing), and the source-session notification run *re-asserts* the
///   DM phase (#688 preservation) rather than clearing it. So the phase-clear
///   is not optional for any agent whose DM has ended (#1215 C1).
///
/// - A persisted `dm_ended_notification` marker is the reloadable visible
///   "DM ended" banner. It is persisted UNLESS the resolved user-facing
///   `target` is itself one of `run_target_session_ids` — i.e. unless the
///   notification run lands on this exact chat, where the run is already the
///   visible notification and a marker would duplicate it ("initiator gets
///   both", #1215). Keying on the FINAL run targets (computed AFTER the #1205
///   episode-routing override) makes the predicate complete over every case:
///   a pure recipient (run on the invisible `notifications:` session), an
///   internal `job_*` source, a DIFFERENT user-facing chat than the target,
///   or an episode-rerouted run on a job session — in all of them `target` is
///   not among the run targets, so the marker persists (#1218 P2). Since #1258
///   an *interrupted* end (cancel, or a run that died mid-turn) produces no run
///   on the trigger's own target. The only run targets it can still have are
///   #1198 job-episode continuations, and `runs/mod.rs` classifies `job_*`
///   sessions as internal, so they can never be the `find_user_facing_session`
///   target — for an interrupted end the marker is therefore always the
///   delivery.
///
/// `detail` is the failure text of an `errored` end. It rides on both surfaces
/// (SSE field + marker metadata) because an interrupted end no longer spends an
/// LLM turn explaining itself — the banner is where the operator learns *why*
/// (#1258).
///
/// Closed gap (#1258 → #1300): an agent with no user-facing session at all — a
/// purely background or channel-driven one — gets `None` from
/// `find_user_facing_session`, and this function early-returns, so the
/// OPERATOR-facing marker is still not written for it. That used to mean an
/// interrupted end existed only as the bus's (reader-invisible) `dm_ended`
/// row, where pre-#1258 it had at least landed a run on
/// `notifications:{agent}`. #1300 writes the agent's own record on the
/// trigger's own target instead — including creating the deterministic
/// `notifications:` session when the trigger is that agent's first, which is
/// exactly the case this paragraph described. See
/// `persist_interrupted_end_marker`. What remains open is narrower and
/// operator-facing only: such an agent has no chat for a banner to appear in,
/// which is what having no user-facing session means.
pub(super) async fn notify_dm_ended_to_webchat(
    state: &AppState,
    agent_id: alms_core::AgentId,
    peer_name: &str,
    reason: &str,
    detail: Option<&str>,
    context_id: &str,
    run_target_session_ids: &[SessionId],
) {
    info!(
        agent_id = %agent_id,
        peer = %peer_name,
        reason = %reason,
        "notify_dm_ended_to_webchat called — looking for user-facing session"
    );

    // Find the agent's most recent user-facing session (exclude internal sessions).
    let Some(target) = find_user_facing_session(&state.session_manager, agent_id) else {
        info!(
            agent_id = %agent_id,
            "No user-facing session for agent — skipping DM ended web-chat notification"
        );
        return;
    };
    let target_session_id = target.id;

    // Decide marker persistence FIRST: suppress it when the notification run
    // lands on THIS exact target session (target is among the run targets),
    // because then the run is already the visible notification here and a
    // marker would duplicate it ("initiator gets both", #1215). Persist in
    // every other case: pure recipient (run on the invisible notifications:
    // session), an internal job_* source, a DIFFERENT user-facing chat than
    // this target, or an episode-rerouted run on a job session (#1205) -- in
    // all of them the run is elsewhere, so the web-chat needs the marker
    // (#1218 P2).
    let persist_marker = !run_target_session_ids.contains(&target_session_id);

    // Emit the phase-clear SSE (unconditional -- the C1 fix: the only path
    // that clears "Chatting with {peer}" on the web-chat). `suppress_banner`
    // mirrors the marker decision: whenever the marker is suppressed, the LIVE
    // `dm_ended` banner is suppressed too, so a live viewer of a source-having
    // chat sees only the notification run, not run + banner (the live half of
    // "initiator gets both", #1215). DM-session emitters never set this, so the
    // DM-session-view banner is unaffected.
    let dummy_run_id = RunId::new();
    state
        .run_manager
        .send_session_event(
            target_session_id,
            dummy_run_id,
            SseEventData::dm_conversation_ended_webchat(
                target_session_id,
                "system",
                peer_name,
                reason,
                context_id,
                !persist_marker,
                detail,
            ),
        )
        .await;

    // Persist the reloadable marker (same condition as the banner suppression).
    if persist_marker {
        // Mirrors the frontend's `DM_END_REASON_LABELS` so the persisted text
        // and the rendered banner agree. `user_cancelled` / `errored` used to
        // fall through raw here because those ends always came with a run that
        // explained them in prose; since #1258 they do not, so the marker is
        // the explanation and must read like one.
        let reason_text = match reason {
            "ignored" => "no further replies",
            "depth_exceeded" => "message limit reached",
            "user_cancelled" => "cancelled by user",
            "errored" => "run failed",
            other => other,
        };
        let content = match detail {
            Some(detail) => format!(
                "[DM conversation ended] Conversation with {peer_name} ended \
                 ({reason_text}: {detail})."
            ),
            None => format!(
                "[DM conversation ended] Conversation with {peer_name} ended ({reason_text})."
            ),
        };
        super::markers::persist_lifecycle_marker(
            &state.session_manager,
            target_session_id,
            "dm_ended_notification",
            content,
            {
                let mut meta = serde_json::json!({
                    "peer": peer_name,
                    "reason": reason,
                    "context_id": context_id,
                });
                // Reload mirror of the SSE `detail` field. Absent (not null)
                // for every non-`errored` end, so pre-#1258 markers keep the
                // exact same shape.
                if let Some(detail) = detail {
                    meta["detail"] = serde_json::json!(detail);
                }
                meta
            },
        );
    }

    info!(
        persist_marker,
        "DM ended notification forwarded to web-chat session {} (peer={peer_name}, reason={reason})",
        target_session_id.0
    );
}

/// Forward a `dm_activity_started` event to the agent's user-facing
/// web-chat session so the status bar can show "Chatting with {peer}".
///
/// This mirrors [`notify_dm_ended_to_webchat`]: find the most recent
/// user-facing session and emit a lightweight SSE event.  No marker
/// message is persisted because DM activity is transient — the status
/// bar resets when the DM run ends.
///
/// See #651.
async fn notify_dm_started_to_webchat(
    state: &AppState,
    agent_id: alms_core::AgentId,
    peer_name: &str,
    context_id: &str,
) {
    let Some(target) = find_user_facing_session(&state.session_manager, agent_id) else {
        debug!(
            agent_id = %agent_id,
            "No user-facing session for agent — skipping DM started notification"
        );
        return;
    };
    let target_session_id = target.id;

    let dummy_run_id = RunId::new();
    state
        .run_manager
        .send_session_event(
            target_session_id,
            dummy_run_id,
            SseEventData::dm_activity_started(target_session_id, peer_name),
        )
        .await;

    debug!(
        "DM activity started forwarded to web-chat session {} (peer={peer_name}, context={context_id})",
        target_session_id.0
    );
}

/// Forward a DM `status` event to the agent's user-facing web-chat
/// session as a `dm_activity_status` event.
///
/// Only key phases (`executing_tools`, `calling_llm`) are forwarded to
/// avoid flooding the webchat stream with noise.
///
/// **Note**: `forward_runtime_events` in `tools.rs` now caches the webchat
/// session lookup and emits `dm_activity_status` events directly, so this
/// function is no longer called. Kept for potential future use.
///
/// See #651.
#[allow(dead_code)]
async fn notify_dm_status_to_webchat(
    session_manager: &alms_session::SessionManager,
    run_manager: &crate::server::RunManager,
    agent_id: alms_core::AgentId,
    peer_name: &str,
    phase: &str,
    detail: Option<String>,
) {
    let Some(target) = find_user_facing_session(session_manager, agent_id) else {
        return;
    };
    let target_session_id = target.id;

    let dummy_run_id = RunId::new();
    run_manager
        .send_session_event(
            target_session_id,
            dummy_run_id,
            SseEventData::dm_activity_status(target_session_id, peer_name, phase, detail),
        )
        .await;
}

// ---------------------------------------------------------------------------
// Subagent completion notifications
// ---------------------------------------------------------------------------

/// Receives background subagent completion events and creates follow-up
/// runs on the parent agent's session so the parent is automatically notified.
///
/// This mirrors `scheduler_fire_loop`: each notification is enqueued via
/// `SessionQueue` to respect per-session FIFO ordering.
///
/// A `Cancelled` completion outside an open job episode depends on where the
/// cancel came from (#121, PR #190):
///
/// - **Cancelled directly** (`POST /sessions/{id}/subagent/cancel`,
///   [`alms_coordinator::SubagentCompletion::cancelled_directly`]): a
///   notification run starts, and its input tells the parent the operator
///   cancelled the subagent deliberately and not to redo its work unprompted
///   ([`format_directly_cancelled_notification`]).
/// - **Stopped** (the parent run's token fired — Stop, an approval deny, DM
///   cancel, `DELETE /jobs`, shutdown — or `DELETE /jobs` teardown stopped
///   it): no run starts. A model-visible `subagent_cancelled` record is
///   queued on the parent agent's queue instead
///   ([`queue_cancelled_subagent_record`]). If the queue is already closed
///   for shutdown, the record is dropped.
///
/// Inside an open job episode, either kind keeps its continuation run. A
/// direct cancel's continuation run gets the same input as the notification
/// run outside an episode, with its warning against unrequested rework. A
/// job's runs have no approval gate (a `guarded` agent runs them promoted to
/// Autonomous), which is where that rework costs the most. A stopped
/// subagent's continuation run gets the plain completion notification.
pub(crate) async fn completion_notification_loop(
    mut rx: mpsc::UnboundedReceiver<alms_coordinator::SubagentCompletion>,
    state: AppState,
) {
    while let Some(completion) = rx.recv().await {
        let session_id = completion.parent_session_id;
        let agent_id = completion.parent_agent_id;

        // Verify the parent session still exists.
        let context_id = match state.session_manager.get(session_id) {
            Ok(session) => session.context_id,
            Err(_) => {
                warn!(
                    session_id = %session_id.0,
                    task_id = %completion.task_id.0,
                    "Parent session not found for subagent completion notification — skipping"
                );
                continue;
            }
        };

        let status_str = match completion.status {
            alms_coordinator::TaskStatus::Completed => "done",
            alms_coordinator::TaskStatus::Failed => "fail",
            alms_coordinator::TaskStatus::Cancelled => "cancelled",
            _ => "done",
        };

        // ORDERING INVARIANT — DO NOT REORDER (issue #1041, codex P2 on PR #1049):
        // The history marker MUST be persisted BEFORE the SSE
        // `subagent_completed` event is dispatched. `send_session_event`
        // advances the per-session SSE event log (`last_event_id`), and
        // `GET /sessions/{id}/messages` reads `last_event_id` BEFORE it
        // reads message history (see `routes.rs::get_session_messages`
        // comment around the `latest_session_event_id` call). If we fired
        // the SSE event first, a reload landing between the two writes
        // would observe an `last_event_id` past the completion event
        // alongside a history snapshot that lacks the marker. The reconnect
        // would then skip the completion event on replay and Iris's chip
        // rehydration logic would leave the subagent stuck in "running"
        // until another full reload. Persisting the marker first ensures
        // that whenever the SSE event is visible to a reloader, the marker
        // is already in history; live SSE subscribers tolerate the duplicate
        // (they may briefly see the marker before the event, which the
        // frontend dedupes by subagent session id).
        {
            let name = completion.subagent_name.as_deref().unwrap_or("subagent");
            let label = match status_str {
                "fail" => "failed",
                "cancelled" => "cancelled",
                _ => "completed",
            };

            // Build the metadata object with all fields the frontend needs
            // so it can reconstruct the full SubagentCompletionCard
            // (session_id, task, tool_count, duration, summary, token_usage)
            // instead of a plain system message.
            let mut meta = serde_json::json!({
                "subagent_name": name,
                "status": status_str,
                "session_id": completion.subagent_session_id.0.to_string(),
                "summary": &completion.summary,
            });
            // Carry the parent's invoke_agent invocation id (#1125, A1-2) into
            // the persisted marker so a reload that replays history (rather than
            // the live SSE event) can still resolve the completion to the right
            // SubagentBar entry by invocation id. Mirrors the SSE field; omitted
            // when the emitter doesn't carry the id (legacy callers).
            if let Some(inv) = completion.parent_tool_invocation_id {
                meta["tool_invocation_id"] = serde_json::json!(inv.to_string());
            }
            if let Some(ref task) = completion.task_description {
                meta["task_description"] = serde_json::json!(task);
            }
            if let Some(tc) = completion.tool_count {
                meta["tool_count"] = serde_json::json!(tc);
            }
            if let Some(ms) = completion.duration_ms {
                meta["duration_ms"] = serde_json::json!(ms);
            }
            if let Some(ref usage) = completion.token_usage {
                let mut token_usage = serde_json::json!({
                    "prompt_tokens": usage.prompt_tokens,
                    "completion_tokens": usage.completion_tokens,
                });
                // Reasoning tokens only appear on the wire when the provider
                // reports them separately (OpenAI o-series, DeepSeek, xAI).
                // Absent otherwise so non-reasoning subagents stay
                // byte-identical to pre-#768 completion markers.
                if let Some(rt) = usage.reasoning_tokens {
                    token_usage["reasoning_tokens"] = serde_json::json!(rt);
                }
                // Cache tokens (#766) only appear for Anthropic subagents.
                // Same skip-when-None contract as reasoning_tokens — keeps
                // non-Anthropic markers byte-identical to pre-#766.
                if let Some(cc) = usage.cache_creation_input_tokens {
                    token_usage["cache_creation_input_tokens"] = serde_json::json!(cc);
                }
                if let Some(cr) = usage.cache_read_input_tokens {
                    token_usage["cache_read_input_tokens"] = serde_json::json!(cr);
                }
                meta["token_usage"] = token_usage;
            }

            super::markers::persist_lifecycle_marker(
                &state.session_manager,
                session_id,
                "subagent_completion",
                format!("Subagent '{}' {}.", name, label),
                meta,
            );
        }

        // Notify session subscribers that a subagent completed. This
        // updates the SubagentBar and shows a system message BEFORE the
        // notification run starts. Must run AFTER the history marker is
        // persisted — see the ORDERING INVARIANT block above.
        state
            .run_manager
            .send_session_event(
                session_id,
                alms_core::RunId::new(), // no run yet
                SseEventData::subagent_completed(
                    session_id,
                    completion
                        .parent_tool_invocation_id
                        .map(crate::sse::ToolInvocationId),
                    completion.subagent_name.clone(),
                    status_str,
                    &completion.summary,
                    completion.subagent_session_id,
                ),
            )
            .await;

        // #1198 step 5: resolve this completion against open job episodes.
        // A hit removes the pending `Subagent` entry and RESERVES the
        // continuation run in the same atomic step (no quiescence can fire
        // in the gap). Routing needs no override here — the parent session
        // of a job-dispatched subagent IS the job session. A miss (episode
        // already closed by the deadline sweep or cancellation) degrades to
        // the plain pre-#1198 notification run.
        let episode_route = state.job_episodes.resolve_subagent(completion.task_id.0);
        if let Some(ref route) = episode_route {
            info!(
                job_id = %route.job_id,
                task_id = %completion.task_id.0,
                "Subagent completion resolved to open job episode — continuation run"
            );
        }

        // A cancellation outside an open job episode depends on its origin
        // (see the function docs). The status is checked here as well as in
        // the coordinator, so a natural result that raced a direct cancel
        // keeps its normal notification (Tim's B1 on PR #190). An open
        // episode keeps its reserved continuation run either way, so the
        // episode can finish; a direct cancel's input carries the warning
        // against rework there too.
        let cancelled = completion.status == alms_coordinator::TaskStatus::Cancelled;
        let cancelled_directly = cancelled && completion.cancelled_directly;
        if cancelled && !cancelled_directly && episode_route.is_none() {
            info!(
                session_id = %session_id.0,
                task_id = %completion.task_id.0,
                "Stopped subagent: cancellation record queued, no notification run"
            );
            queue_cancelled_subagent_record(&state, agent_id, session_id, &completion).await;
            continue;
        }

        let notification = if cancelled_directly {
            format_directly_cancelled_notification(&completion)
        } else {
            format_completion_notification(&completion)
        };

        info!(
            session_id = %session_id.0,
            task_id = %completion.task_id.0,
            subagent = ?completion.subagent_name,
            "Subagent completion -> creating notification run"
        );

        let Some(run_id) = enqueue_triggered_run(
            &state,
            agent_id,
            session_id,
            notification,
            context_id,
            "subagent".to_string(),
            false, // subagent completion — not a peer message
            episode_route.as_ref().map(|r| r.job_id),
            None, // no conversation ended here — nothing to fold (#1299)
        )
        .await
        else {
            // #1206: an operator-cancelled job's session (a natural result or
            // a direct cancel racing `DELETE /jobs`) — the completion is
            // recorded in history (marker + SSE above) but burns no LLM turn.
            continue;
        };

        debug!(
            run_id = %run_id.0,
            session_id = %session_id.0,
            task_id = %completion.task_id.0,
            "Notification run enqueued"
        );
    }
}

/// Queue the model-visible `subagent_cancelled` record for a stopped
/// subagent on the parent agent's queue, at low priority.
///
/// Appending it straight away could put it between a parent run's persisted
/// tool call and that call's result (background subagents run alongside
/// their parent, and the parent may be mid-tool when it is stopped). Every
/// later context build would then carry a user turn inside the tool pair,
/// which providers reject (Tim's R1 on PR #190). The per-agent worker runs
/// one item at a time, so the record lands after any active run, in the
/// position the notification run's input used to take, without an LLM turn.
///
/// When the queue is closed (shutdown), the record is dropped with a WARN,
/// the way [`enqueue_triggered_run`] drops its run. Appending it directly
/// instead is not safe: the stopped parent run may still be saving tool
/// results from inside its work item, and history outlives the process, so
/// the next process's runs would send the split tool pair (Tim's R2 on
/// PR #190). This matches the behaviour before PR #190, when the parent's
/// notification run was dropped at shutdown.
///
/// Waits for queue capacity like [`enqueue_triggered_run`]; call it only from
/// a dedicated producer task, never from inside a queue work item.
async fn queue_cancelled_subagent_record(
    state: &AppState,
    agent_id: alms_core::AgentId,
    session_id: SessionId,
    completion: &alms_coordinator::SubagentCompletion,
) {
    let record = format_cancelled_subagent_record(completion);
    let meta = serde_json::json!({
        "task_id": completion.task_id.0.to_string(),
        "subagent_name": completion.subagent_name.as_deref(),
        "subagent_session_id": completion.subagent_session_id.0.to_string(),
        "status": "cancelled",
    });

    let reservation = match state.agent_queue.reserve(agent_id).await {
        Ok(reservation) => reservation,
        Err(error) => {
            // Shutting down. The stopped parent run may still be saving tool
            // results, and history outlives this process, so appending here
            // could split a tool pair (Tim's R2 on PR #190).
            warn!(
                ?error,
                agent_id = %agent_id.0,
                session_id = %session_id.0,
                "Agent queue closed; cancelled-subagent record dropped"
            );
            return;
        }
    };
    let session_manager = state.session_manager.clone();
    if let Err(error) = reservation.submit_low(Box::pin(async move {
        super::markers::persist_error_marker(
            &session_manager,
            session_id,
            SUBAGENT_CANCELLED_MARKER_TYPE,
            record,
            meta,
        );
    })) {
        // The same shutdown race, after admission.
        warn!(
            ?error,
            agent_id = %agent_id.0,
            session_id = %session_id.0,
            "Agent queue closed; cancelled-subagent record dropped"
        );
    }
}

/// `type` of the model-visible record a stopped subagent leaves in its
/// parent's history.
const SUBAGENT_CANCELLED_MARKER_TYPE: &str = "subagent_cancelled";

/// Returns the job id when `context_id` addresses a job session
/// (`job_{uuid}`) whose job the operator cancelled via `DELETE /jobs/{id}`
/// — the target shape of the teardown-spawned orphan runs from #1206.
///
/// The explicit intent set is populated only by `DELETE /jobs/{id}` and is
/// checked synchronously by late producers that may hold a pre-cancellation
/// job snapshot. Completed and failed jobs are never inserted, so deadline-
/// detached results remain deliverable after the episode closes.
fn operator_cancelled_job_for_context(state: &AppState, context_id: &str) -> Option<JobId> {
    let raw = context_id.strip_prefix("job_")?;
    let job_id = JobId(uuid::Uuid::parse_str(raw).ok()?);
    state
        .operator_cancelled_jobs
        .contains(&job_id)
        .then_some(job_id)
}

/// Creates a run, registers it (including the #1207 episode `note_run`
/// stamp for job-episode continuations), sends the SSE `run_created` event,
/// and enqueues the run at low priority for execution.
///
/// Shared helper for [`completion_notification_loop`] and [`run_trigger_loop`],
/// which both follow the same create-register-enqueue pattern.
///
/// These producers intentionally wait on one shared queue-consumer loop.
/// Saturation for one agent can therefore delay other agents on that producer,
/// preserving producer FIFO ordering at the cost of cross-agent head-of-line
/// blocking. Callers must remain dedicated producer tasks; never invoke this
/// waiting admission path from inside a queue work item.
///
/// Returns `None` (no run created) when the target is the session of an
/// **operator-cancelled** job — see the #1206 suppression comment inside.
///
/// `pub(super)` for the #1207 regression test in `integration_tests`,
/// which pins the "run id noted on the episode before this returns"
/// contract.
#[allow(clippy::too_many_arguments)] // internal helper; params mirror RunParams + the #1198 job stamp
pub(super) async fn enqueue_triggered_run(
    state: &AppState,
    agent_id: alms_core::AgentId,
    session_id: SessionId,
    input: String,
    context_id: String,
    source_label: String,
    is_peer_message: bool,
    // #1198: when this run continues a job episode, its Run record is
    // stamped with the job id so `cancel_runs_for_job` covers it and the
    // episode hook inside `execute_run` engages at every exit.
    job_id: Option<JobId>,
    // #1299: for a `ConversationEnded` post-end turn, the peer whose
    // conversation just ended. `execute_run` registers `send_message` folded
    // toward that peer so the turn cannot immediately re-open the
    // conversation it was notified about. `None` for every other trigger.
    dm_ended_peer: Option<String>,
) -> Option<RunId> {
    // Wait before taking the cancellation gate or creating any run state.
    // Internal triggers are durable work and must not be silently dropped
    // when the bounded queue is temporarily saturated.
    let reservation = match state.agent_queue.reserve(agent_id).await {
        Ok(reservation) => reservation,
        Err(error) => {
            warn!(
                ?error,
                agent_id = %agent_id.0,
                "Triggered run queue unavailable"
            );
            abandon_episode_continuation(state, job_id).await;
            return None;
        }
    };

    let admission_guard =
        super::lifecycle::acquire_run_admission_guard(&state.run_admission_gates, session_id).await;
    let target_session = match state.session_manager.get(session_id) {
        Ok(session) => session,
        Err(_)
            if context_id.starts_with("notifications:")
                && session_id == SessionId::deterministic(&context_id) =>
        {
            // Notification fallback sessions intentionally begin life at the
            // first trigger. Create the deterministic session inside the same
            // admission boundary as run registration so it cannot produce an
            // orphan. A DELETE that linearizes first may be followed by this
            // new notification, but the resulting run again has an
            // authoritative parent session.
            match state.session_manager.get_or_create_with_id(
                session_id,
                agent_id,
                context_id.clone(),
            ) {
                Ok(session) => session,
                Err(error) => {
                    warn!(
                        session_id = %session_id.0,
                        source = %source_label,
                        error = %error,
                        "Suppressing triggered run because its deterministic session could not be persisted"
                    );
                    drop(admission_guard);
                    drop(reservation);
                    abandon_episode_continuation(state, job_id).await;
                    return None;
                }
            }
        }
        Err(_) => {
            warn!(
                session_id = %session_id.0,
                source = %source_label,
                "Suppressing triggered run because its target session was deleted"
            );
            drop(admission_guard);
            drop(reservation);
            abandon_episode_continuation(state, job_id).await;
            return None;
        }
    };
    if target_session.id != session_id {
        warn!(
            session_id = %session_id.0,
            actual_session_id = %target_session.id.0,
            source = %source_label,
            "Suppressing triggered run because its context resolves to another session"
        );
        drop(admission_guard);
        drop(reservation);
        abandon_episode_continuation(state, job_id).await;
        return None;
    }

    // #1206 (Tim's S3 on PR #1202): suppress post-teardown orphan runs.
    // `DELETE /jobs` tears down an open episode by ending its pending DMs
    // (the DM-sender self-notification trigger routes back onto the job
    // session via D3) and stopping its pending subagents. Their notification
    // runs would be created HERE, asynchronously, AFTER `cancel_runs_for_job`
    // already swept — so merely stamping them with the job id could not stop
    // them from burning a turn post-kill.
    //
    // For subagents this check is now the second line: teardown stops them
    // with `stop_subagent_by_session`, so their `Cancelled` completion is
    // handled as a stop in `completion_notification_loop` (a queued record,
    // no run) and never reaches this function (#121, PR #190). What still
    // arrives here for a job session is a result that raced the teardown —
    // a natural completion, or a direct cancel the operator made just
    // before deleting the job — and this check suppresses its run.
    //
    // The suppression keys on OPERATOR-CANCEL INTENT (the
    // `operator_cancelled_jobs` set populated only by `DELETE /jobs`), not
    // on job lifecycle status — see `operator_cancelled_job_for_context`.
    // Consequences of that keying:
    //
    // - Deadline-detached episodes (D5) always deliver their late results:
    //   a detached subagent/DM completing after the 4h sweep produces the
    //   documented orphan run on the job session — for RECURRING jobs
    //   (re-armed `Active`) and for spent ONE-SHOTS (recorded `Completed`
    //   or `Failed`, never operator-cancelled) alike. Keying on status
    //   instead would also have to enumerate every terminal variant; the
    //   intent set is one membership check that cannot drift.
    // - A run targeting the session of an operator-killed job serves no
    //   one (the completion card is never coming), so it is suppressed.
    //   If an episode resolve reserved a continuation for a run suppressed
    //   here (DELETE racing a terminal signal), the reservation is moot —
    //   `cancel_job` removes the episode unconditionally, before its first
    //   await.
    // Serialize this intent check and token registration with DELETE /jobs.
    let cancel_token = CancellationToken::new();
    let job_trigger_cancellation_gate = state.job_trigger_cancellation_gate.lock();
    if let Some(cancelled_job) = operator_cancelled_job_for_context(state, &context_id) {
        info!(
            job_id = %cancelled_job,
            session_id = %session_id.0,
            source = %source_label,
            "Suppressing triggered run targeting an operator-cancelled job's session (#1206)"
        );
        drop(job_trigger_cancellation_gate);
        drop(admission_guard);
        drop(reservation);
        abandon_episode_continuation(state, job_id).await;
        return None;
    }

    let mut run = Run::new(session_id, agent_id, input.clone());
    run.job_id = job_id;
    let run_id = run.run_id;
    state
        .run_manager
        .register_cancel_token(run_id, cancel_token.clone());
    if let Err(error) = state.run_manager.insert_run(run) {
        state.run_manager.remove_cancel_token(run_id);
        drop(job_trigger_cancellation_gate);
        drop(admission_guard);
        drop(reservation);
        error!(
            run_id = %run_id.0,
            error = %error,
            "Triggered run registration failed durably"
        );
        abandon_episode_continuation(state, job_id).await;
        return None;
    }

    // #1207 (Tim's S4 on PR #1202): record an episode continuation's run id
    // IMMEDIATELY after the run exists — before the enqueue below could
    // possibly execute (and instantly terminate) it. Pre-fix `note_run` was
    // called by the callers after this function returned, so an instantly-
    // terminating continuation could close the episode before its id was
    // noted, leaving the closed episode's `runs` set — and with it the
    // completion card's `turns` count / deep-link — missing the final id.
    if let Some(job_id) = job_id {
        state.job_episodes.note_run(job_id, run_id);
    }

    // The low-priority dispatch receipt counts all submitted normal and low
    // work ahead at the channel linearization point. Add the active run,
    // which has already left the pending queue.
    //
    // Note: there is a narrow sub-millisecond TOCTOU window between
    // `pending.fetch_sub(1)` inside the queue handler and
    // `mark_run_as_running` in `execute_run`. During that window both
    // signals read false and `queued_behind` may undercount by 1. The
    // window is bounded by executor dispatch latency and is considered
    // acceptable; closing it would require a separate in-flight counter
    // inside `SessionQueue`.
    drop(job_trigger_cancellation_gate);
    drop(admission_guard);

    let (start_tx, start_rx) = tokio::sync::oneshot::channel();
    let state_clone = state.clone();
    let receipt = match reservation.submit_low(Box::pin(async move {
        let _ = start_rx.await;
        execute_run_guarded(
            state_clone,
            RunParams {
                run_id,
                session_id,
                agent_id,
                input,
                context_id,
                cancel_token,
                is_peer_message,
                is_system_triggered: true,
                input_pre_persisted: false,
                dm_ended_peer,
            },
        )
        .await;
    })) {
        Ok(receipt) => receipt,
        Err(error) => {
            let persistence_error = state
                .run_manager
                .try_mark_run_as_failed(run_id, "Run queue closed before dispatch".to_string())
                .err();
            if let Some(persistence_error) = persistence_error {
                state
                    .run_manager
                    .send_event(
                        run_id,
                        session_id,
                        SseEventData::run_error(
                            run_id,
                            &format!(
                                "Triggered run dispatch failure could not be persisted: {persistence_error}"
                            ),
                        ),
                    )
                    .await;
            }
            state.run_manager.remove_cancel_token(run_id);
            finish_episode_run(state, job_id, run_id, &[]).await;
            warn!(
                ?error,
                run_id = %run_id.0,
                "Triggered run queue closed before dispatch"
            );
            return None;
        }
    };
    let agent_running = state.run_manager.agent_has_running_run(agent_id);
    let queued_behind = receipt.queued_ahead() + usize::from(agent_running);

    let event_state = state.clone();
    let event_task = tokio::spawn(async move {
        event_state
            .run_manager
            .send_session_event(
                session_id,
                run_id,
                SseEventData::run_created(
                    run_id,
                    session_id,
                    true,
                    Some(source_label),
                    queued_behind,
                ),
            )
            .await;
        let _ = start_tx.send(());
    });
    let _ = event_task.await;

    Some(run_id)
}

/// Template for subagent completion notifications, loaded at compile time from
/// `crates/alms-runtime/prompts/subagent_completed.md`.
const SUBAGENT_COMPLETED_TEMPLATE: &str =
    include_str!("../../../alms-runtime/prompts/subagent_completed.md");

/// Format a human-readable notification message for the parent agent.
pub(super) fn format_completion_notification(c: &alms_coordinator::SubagentCompletion) -> String {
    let status = match c.status {
        alms_coordinator::TaskStatus::Completed => "completed",
        alms_coordinator::TaskStatus::Failed => "failed",
        alms_coordinator::TaskStatus::Cancelled => "cancelled",
        _ => "finished",
    };

    let (label, follow_up) = match &c.subagent_name {
        Some(name) => (
            format!("\"{name}\""),
            format!("Use read_subagent_session(\"{name}\") for the full conversation history."),
        ),
        // #1181: ephemeral / unnamed subagents are readable by session id —
        // point the parent at the exact call that works. Pre-#1181 this said
        // only "the summary is included above", leaving the parent with no
        // discoverable path to the persisted full output when the summary
        // was truncated.
        None => (
            format!("(task {})", c.task_id.0),
            format!(
                "Use read_subagent_session(session_id=\"{}\") for the full conversation history.",
                c.subagent_session_id.0
            ),
        ),
    };

    // One pass: `{summary}` is what the subagent wrote, and must not be
    // scanned for `{follow_up}` or any other placeholder.
    fill_template(
        SUBAGENT_COMPLETED_TEMPLATE,
        &[
            ("label", &label),
            ("status", status),
            ("summary", &c.summary),
            ("follow_up", &follow_up),
        ],
    )
}

/// Template for the notification run a directly cancelled subagent starts,
/// loaded at compile time from
/// `crates/alms-runtime/prompts/subagent_cancelled.md`.
const SUBAGENT_CANCELLED_TEMPLATE: &str =
    include_str!("../../../alms-runtime/prompts/subagent_cancelled.md");

/// Format the input of the notification run a directly cancelled subagent
/// starts, or of its continuation run inside an open job episode (#121,
/// PR #190).
///
/// The run is system-triggered, so a `guarded` parent runs it promoted to
/// Autonomous, with no approval gate. A job's continuation run is
/// system-triggered too. The template says the operator cancelled the
/// subagent on purpose, and that the parent should not re-run it or redo its
/// work unless the operator asks. Nothing enforces this; the wording is the
/// only thing discouraging unrequested rework.
pub(super) fn format_directly_cancelled_notification(
    c: &alms_coordinator::SubagentCompletion,
) -> String {
    let label = match &c.subagent_name {
        Some(name) => format!("\"{name}\""),
        None => format!("(task {})", c.task_id.0),
    };
    SUBAGENT_CANCELLED_TEMPLATE
        .replace("{label}", &label)
        .replace("{session_id}", &c.subagent_session_id.0.to_string())
}

/// Create the model-visible history record a stopped subagent leaves in its
/// parent's history in place of a notification run. Its transcript remains in
/// the subagent session.
///
/// The UI renders this record as an error block on reload, so the text is
/// written to read well for the operator as well as the model.
pub(super) fn format_cancelled_subagent_record(
    completion: &alms_coordinator::SubagentCompletion,
) -> String {
    let session_id = completion.subagent_session_id.0;
    let label = match completion.subagent_name.as_deref() {
        Some(name) => format!("Background subagent \"{name}\""),
        None => "An unnamed background subagent".to_string(),
    };
    format!(
        "{label} (session_id: {session_id}) was cancelled before it finished and returned \
         no result. Its session keeps whatever it did: \
         read_session(session_id: \"{session_id}\")."
    )
}

/// Maximum character length for the formatted conversation transcript
/// included in a DM-ended notification for one ended DM. Very long
/// conversations are truncated from the beginning (keeping the most recent
/// messages) so the agent sees the tail of the discussion. The cap is passed
/// to [`format_dm_conversation_history`], so a prompt that reports several
/// ended DMs can give each its own smaller share.
pub(super) const DM_HISTORY_MAX_CHARS: usize = 4000;

/// Template for DM-ended notification with conversation history, loaded at
/// compile time from `crates/alms-runtime/prompts/dm_ended_with_history.md`.
const DM_ENDED_WITH_HISTORY_TEMPLATE: &str =
    include_str!("../../../alms-runtime/prompts/dm_ended_with_history.md");

/// The paragraph [`DM_ENDED_WITH_HISTORY_TEMPLATE`] carries when the prompt
/// holds something of the reader's own, telling it that is its own record.
/// Loaded at compile time from
/// `crates/alms-runtime/prompts/dm_ended_own_turns_note.md`; contains
/// `{own_record}`, `{missing_actions}` and `{peer}` placeholders.
const DM_ENDED_OWN_TURNS_NOTE: &str =
    include_str!("../../../alms-runtime/prompts/dm_ended_own_turns_note.md");

/// `{own_record}` when only transcript lines are the reader's. The three
/// `OWN_RECORD_*` sentences name exactly what the prompt holds, so the note
/// never points at a list or a label that isn't there. Each has a
/// `{self_name}` placeholder where it names the label.
const OWN_RECORD_LINES: &str =
    "Lines marked \"You ({self_name})\" are messages you sent in that conversation.";

/// `{own_record}` when only an actions list is the reader's.
const OWN_RECORD_ACTIONS: &str =
    "\"Your actions there\" lists tool calls you made in that conversation.";

/// `{own_record}` when the prompt has both.
const OWN_RECORD_BOTH: &str = "Lines marked \"You ({self_name})\" are messages you sent in that \
     conversation, and \"Your actions there\" lists tool calls you made in it.";

/// `{missing_actions}` when the reader's tool calls could not be loaded, so
/// "rely on it as your own record" does not pass off a partial record as
/// the whole.
const MISSING_ACTIONS: &str = " Your tool calls in that conversation could not be loaded, so \
     this shows only your messages, not what else you did there.";

/// The reader's own tool calls in an ended DM, as far as they are known.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum OwnActions {
    /// The reader made no tool calls in the conversation (or there is no
    /// store that records them).
    None,
    /// The rendered `Your actions there:` block ([`format_own_dm_actions`]).
    Listed(String),
    /// Loading them failed.
    Unavailable,
}

/// What of the reader's own a DM-ended prompt carries.
#[derive(Debug, Clone, Copy)]
pub(super) struct ReaderRecord<'a> {
    /// The reader's registry name, as its transcript lines are labelled.
    pub(super) name: &'a str,
    /// Whether the transcript marks a line as the reader's
    /// ([`DmTranscript::has_reader_lines`]).
    pub(super) has_lines: bool,
    /// The reader's tool calls in the conversation.
    pub(super) actions: &'a OwnActions,
}

/// Template for DM-ended notification without history (fallback), loaded at
/// compile time from `crates/alms-runtime/prompts/dm_ended_no_history.md`.
const DM_ENDED_NO_HISTORY_TEMPLATE: &str =
    include_str!("../../../alms-runtime/prompts/dm_ended_no_history.md");

/// Format a human-readable notification message for a DM conversation ending.
///
/// This is used by `run_trigger_loop` when it receives a
/// `MessageSource::ConversationEnded` trigger, and — when `conversation_history`
/// is provided — embeds the full DM transcript so the agent can act immediately
/// without calling `read_messages`.
///
/// `self_notification` selects the phrasing (#1215):
///
/// - `false` (peer notification): `from_name` IS the agent that ended the DM,
///   so "Agent {from_name} ended the conversation" correctly tells the OTHER
///   party who ended it.
/// - `true` (the ender's own self-notification, #556 / #1215): the RECIPIENT is
///   the ender and `from_name` is the PEER, so we must NOT attribute the ending
///   to `from_name`. Uses self-appropriate "Your DM conversation with
///   {from_name} has ended" phrasing instead.
///
/// `reader` is what the prompt carries of the reader's own, `None` when the
/// reader is unknown:
///
/// - Its transcript lines, which [`format_dm_conversation_history`] labels
///   `You ({name})`. Most of them were written by DM runs, not the run
///   reading the prompt, and without an explanation the reader can mistake
///   them for someone else's.
/// - Its tool calls in the conversation ([`OwnActions`]), listed after the
///   transcript. Those live only in the DM's `run_tool_calls`, so without
///   them the reader cannot tell from this prompt whether it already sent a
///   message to a third agent or ran the tests.
///
/// The own-turns note says that these are the reader's own record, naming
/// only what is present (lines, actions or both) and saying so when the
/// actions could not be loaded. With neither lines nor actions there is no
/// note: it would describe things that aren't there.
///
/// The actions go only into the with-history template. When there is no
/// transcript (the fallback below), they are dropped along with it and the
/// prompt points at `read_messages`; a DM that ends always has at least its
/// opening message, so that fallback means the history could not be read.
pub(super) fn format_dm_ended_notification(
    from_name: &str,
    reason: ConversationEndReason,
    conversation_history: Option<&str>,
    self_notification: bool,
    reader: Option<ReaderRecord<'_>>,
) -> String {
    let reason_text = dm_end_reason_text(from_name, &reason, self_notification);
    format_dm_ended_with_reason(from_name, &reason_text, conversation_history, reader)
}

/// The sentence that says how a DM ended, worded for the reader:
/// `self_notification` selects the ender's own wording, which never
/// attributes the end to `from_name` (#1215). Shared by
/// [`format_dm_ended_notification`] and the combined report's sections
/// (`dm_holds::format_dm_ends_report`).
pub(super) fn dm_end_reason_text(
    from_name: &str,
    reason: &ConversationEndReason,
    self_notification: bool,
) -> String {
    if self_notification {
        // The recipient IS the ender — never blame `from_name` (the peer).
        match reason {
            ConversationEndReason::Ignored => {
                format!(
                    "Your DM conversation with agent \"{from_name}\" has ended (you chose not to reply)."
                )
            }
            ConversationEndReason::DepthExceeded => {
                format!(
                    "Your DM conversation with agent \"{from_name}\" ended \
                     because the maximum message depth was reached."
                )
            }
            ConversationEndReason::UserCancelled => {
                "Your DM conversation was cancelled by the user.".to_string()
            }
            ConversationEndReason::Errored { message, .. } => {
                format!(
                    "Your DM conversation with agent \"{from_name}\" ended \
                     because the run failed: {message}"
                )
            }
        }
    } else {
        match reason {
            ConversationEndReason::Ignored => {
                format!("Agent \"{from_name}\" ended the conversation (chose not to reply).")
            }
            ConversationEndReason::DepthExceeded => {
                format!(
                    "The conversation with agent \"{from_name}\" was terminated \
                     because the maximum message depth was reached."
                )
            }
            ConversationEndReason::UserCancelled => {
                "The DM conversation was cancelled by the user.".to_string()
            }
            ConversationEndReason::Errored { message, .. } => {
                format!(
                    "The conversation with agent \"{from_name}\" ended because \
                     the run failed: {message}"
                )
            }
        }
    }
}

/// [`format_dm_ended_notification`] with the reason sentence already built.
fn format_dm_ended_with_reason(
    from_name: &str,
    reason_text: &str,
    conversation_history: Option<&str>,
    reader: Option<ReaderRecord<'_>>,
) -> String {
    // Every template is filled in one pass (`fill_template`): a value is
    // never scanned for placeholders, so a `{history}` inside the reason
    // text, or any placeholder a peer typed into the transcript, stays as
    // written.
    match conversation_history {
        Some(history) if !history.is_empty() => {
            let listed = reader.and_then(|r| match r.actions {
                OwnActions::Listed(block) if !block.is_empty() => Some(block.as_str()),
                _ => None,
            });
            let own_turns_note = reader
                .and_then(|r| {
                    let record = match (r.has_lines, listed.is_some()) {
                        (true, true) => OWN_RECORD_BOTH,
                        (true, false) => OWN_RECORD_LINES,
                        (false, true) => OWN_RECORD_ACTIONS,
                        (false, false) => return None,
                    };
                    let record = fill_template(record, &[("self_name", r.name)]);
                    let missing = if *r.actions == OwnActions::Unavailable {
                        MISSING_ACTIONS
                    } else {
                        ""
                    };
                    Some(format!(
                        "\n\n{}",
                        fill_template(
                            DM_ENDED_OWN_TURNS_NOTE,
                            &[
                                ("own_record", &record),
                                ("missing_actions", missing),
                                ("peer", from_name),
                            ]
                        )
                    ))
                })
                .unwrap_or_default();
            let own_actions = listed
                .map(|block| format!("\n\n{block}"))
                .unwrap_or_default();
            fill_template(
                DM_ENDED_WITH_HISTORY_TEMPLATE,
                &[
                    ("own_turns_note", &own_turns_note),
                    ("reason", reason_text),
                    ("history", history),
                    ("own_actions", &own_actions),
                ],
            )
        }
        _ => {
            // Fallback: no history available (session already cleaned up,
            // or error reading it). Point the agent at read_messages.
            fill_template(
                DM_ENDED_NO_HISTORY_TEMPLATE,
                &[("reason", reason_text), ("from", from_name)],
            )
        }
    }
}

/// Replace each `{name}` in `template` with its value from `values`, in a
/// single pass over the template. Inserted values are never scanned, so a
/// value that contains a placeholder name is kept verbatim, whatever order
/// the placeholders appear in. Braces that are not a known placeholder are
/// copied as they are.
pub(super) fn fill_template(template: &str, values: &[(&str, &str)]) -> String {
    let mut out = String::with_capacity(template.len());
    let mut rest = template;
    while let Some(open) = rest.find('{') {
        out.push_str(&rest[..open]);
        let tail = &rest[open..];
        let hit = values.iter().find_map(|(name, value)| {
            let key_len = name.len() + 2;
            (tail.len() >= key_len
                && tail.as_bytes()[key_len - 1] == b'}'
                && &tail[1..key_len - 1] == *name)
                .then_some((key_len, *value))
        });
        match hit {
            Some((key_len, value)) => {
                out.push_str(value);
                rest = &tail[key_len..];
            }
            None => {
                out.push('{');
                rest = &tail[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// Format a DM session's messages into a human-readable conversation
/// transcript suitable for embedding in a notification.
///
/// Only text messages are included (tool calls, tool results, images, and
/// system markers like `dm_ended` are skipped). Each message is formatted
/// as:
///
/// ```text
/// [HH:MM] agent_name: message text
/// ```
///
/// `reader_name` is the agent the transcript is shown to. Its own lines are
/// labelled `You ({reader_name})` instead of the bare name: the
/// transcript-side counterpart of the role flip in
/// `alms_runtime::context::perspective` (both match on `from_agent`). Most of
/// an agent's DM turns are written by system-triggered DM runs, not by the
/// run reading the transcript, so a bare `Tester:` reads to Tester as
/// somebody else. The label is applied here, per reader, because the
/// transcript is rendered for one agent; nothing stored is shared with the
/// peer.
///
/// The output is truncated to `max_chars` bytes ([`DM_HISTORY_MAX_CHARS`]
/// for a single ended DM). When truncation is needed, the oldest messages
/// are dropped and a leading note indicates how many messages were omitted.
pub(super) fn format_dm_conversation_history(
    messages: &[alms_session::Message],
    reader_name: Option<&str>,
    max_chars: usize,
) -> DmTranscript {
    // Collect renderable lines (only text messages with content), each with
    // whether it is the reader's.
    let mut lines: Vec<String> = Vec::new();
    let mut reader_line: Vec<bool> = Vec::new();

    for msg in messages {
        // Use the centralised filter from alms-tools to skip non-text,
        // empty, and synthetic markers — eliminates duplicated logic.
        // See #627 (persist_lifecycle_marker consolidation).
        if alms_tools::dm_filter::is_synthetic_marker(msg) {
            continue;
        }

        // After the filter, content is guaranteed to be non-empty text.
        let text = match &msg.content {
            alms_session::Content::Text(t) => t.as_str(),
            _ => continue, // defensive — should not reach here
        };

        // Extract sender name from metadata, or fall back to role.
        let sender = msg
            .metadata
            .as_ref()
            .and_then(|m| m.get("from_agent"))
            .and_then(|v| v.as_str())
            .unwrap_or(match msg.role {
                alms_session::Role::User => "user",
                alms_session::Role::Assistant => "assistant",
                alms_session::Role::System => "system",
                alms_session::Role::Tool => "tool",
            });

        let ts = msg.timestamp.0.format("%H:%M");
        let is_reader = reader_name.is_some_and(|reader| reader == sender);
        if is_reader {
            lines.push(format!("[{ts}] You ({sender}): {text}"));
        } else {
            lines.push(format!("[{ts}] {sender}: {text}"));
        }
        reader_line.push(is_reader);
    }

    if lines.is_empty() {
        return DmTranscript::default();
    }

    // Build the full transcript and truncate from the front if needed.
    let full = lines.join("\n");
    if full.len() <= max_chars {
        return DmTranscript {
            text: full,
            has_reader_lines: reader_line.contains(&true),
        };
    }

    // Walk from the end to find how many lines fit within the budget,
    // leaving room for the "[N earlier messages omitted]" prefix.
    let omitted_prefix_budget = 60; // generous estimate
    let budget = max_chars.saturating_sub(omitted_prefix_budget);
    let mut included_start = lines.len();
    let mut accumulated = 0usize;
    for (i, line) in lines.iter().enumerate().rev() {
        // +1 for the newline separator
        let cost = line.len() + if i < lines.len() - 1 { 1 } else { 0 };
        if accumulated + cost > budget {
            break;
        }
        accumulated += cost;
        included_start = i;
    }

    let omitted = included_start;
    let truncated_lines = &lines[included_start..];
    DmTranscript {
        text: format!(
            "[{omitted} earlier message(s) omitted]\n{}",
            truncated_lines.join("\n")
        ),
        // Only lines that survived the cut count: a reader whose only line
        // was dropped has no `You (...)` line to explain.
        has_reader_lines: reader_line[included_start..].contains(&true),
    }
}

/// The reader's own tool calls in the conversation that just ended in
/// `dm_session_id`, rendered by [`format_own_dm_actions`] within `budget`
/// bytes.
///
/// Rows are loaded with `load_agent_tool_calls_for_session`, which requires
/// both the run's owner (`agent_id`) and `from_agent` (`reader_name`): a
/// name alone is not proof, since a deleted agent's rows can outlive it
/// under a name a new agent takes. Only rows after `since` — the start of
/// the conversation, [`current_conversation_start`] — are listed, so an
/// earlier conversation with the same peer is not passed off as this one.
/// A report rendered after the pair may have started a NEW conversation (a
/// held end, `dm_holds`) also passes `until`, its own end marker's time:
/// tool calls made after it are not listed. See [`retain_in_window`].
///
/// [`OwnActions::None`] when the reader made no calls or there is no SQLite
/// store; [`OwnActions::Unavailable`] when loading fails (logged).
pub(super) fn load_own_dm_actions(
    state: &AppState,
    dm_session_id: SessionId,
    agent_id: AgentId,
    reader_name: &str,
    since: Option<chrono::DateTime<Utc>>,
    until: Option<chrono::DateTime<Utc>>,
    budget: usize,
) -> OwnActions {
    let Some(store) = state.session_manager.store() else {
        return OwnActions::None;
    };
    match store.load_agent_tool_calls_for_session(dm_session_id, agent_id, reader_name) {
        Ok(mut records) => {
            retain_in_window(&mut records, since, until);
            let block = format_own_dm_actions(&records, reader_name, budget);
            if block.is_empty() {
                OwnActions::None
            } else {
                OwnActions::Listed(block)
            }
        }
        Err(e) => {
            warn!(
                dm_session = %dm_session_id.0,
                error = %e,
                "Failed to load DM tool calls for the ended notification — \
                 sending the transcript without the reader's actions"
            );
            OwnActions::Unavailable
        }
    }
}

/// Keep the tool-call rows of one conversation: rows after `since`, and
/// call (`Assistant`) rows at or before `until`.
///
/// `until` cuts only call rows. That is a guard, not a timing fix: the end
/// of a DM is signalled after the run that ended it completes
/// (`ignore_message` itself ends nothing; `dm_lifecycle` calls
/// `end_conversation` once the run is over), so a conversation's call and
/// result rows are all stamped before its end marker. A result row is only
/// ever shown through its call (`format_own_dm_actions` joins them), so keeping a later
/// result can add no line, while cutting one whose clock reads late would
/// strip its call's outcome.
pub(super) fn retain_in_window(
    records: &mut Vec<alms_session::SessionToolCall>,
    since: Option<chrono::DateTime<Utc>>,
    until: Option<chrono::DateTime<Utc>>,
) {
    if let Some(since) = since {
        records.retain(|r| r.record.timestamp > since);
    }
    if let Some(until) = until {
        records.retain(|r| {
            r.record.role != alms_core::ToolCallRole::Assistant || r.record.timestamp <= until
        });
    }
}

/// When the conversation that a DM session's latest messages belong to
/// started: the time of the last `dm_ended` marker before the session's last
/// conversational message, `None` when no conversation in it has ended
/// before (the session holds only this one).
///
/// A DM session is per pair and is reused for every conversation the pair
/// has. The bus writes a `dm_ended` marker on every end, before it sends
/// the end's triggers, so when the trigger is handled the newest marker is
/// usually this end's own and the one before the last message is the
/// previous end.
///
/// One race breaks that: if the opening message of the pair's *next*
/// conversation lands after this end's marker but before the trigger loop
/// handles this end, the last message is that opening message, the start
/// resolves to this end's own marker, and the reader's actions list comes
/// out empty. That fails safe: triggers are handled in order, so none of
/// the next conversation's DM runs can have run yet, and the list can only
/// lose this conversation's actions, never show another's. (A report held
/// until later instead bounds both sides by the end's own marker, which the
/// trigger carries: `dm_holds::conversation_window`.)
pub(super) fn current_conversation_start(
    messages: &[alms_session::Message],
) -> Option<chrono::DateTime<Utc>> {
    let mut last_end = None;
    let mut start = None;
    for msg in messages {
        let is_end = msg
            .metadata
            .as_ref()
            .and_then(|m| m.get("message_type"))
            .and_then(|v| v.as_str())
            == Some("dm_ended");
        if is_end {
            last_end = Some(msg.timestamp.0);
        } else if !alms_tools::dm_filter::is_synthetic_marker(msg) {
            start = last_end;
        }
    }
    start
}

/// A DM transcript rendered for one reader by
/// [`format_dm_conversation_history`].
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(super) struct DmTranscript {
    /// The transcript, empty when the session has no conversational lines.
    pub(super) text: String,
    /// Whether any line in `text` is labelled as the reader's own.
    pub(super) has_reader_lines: bool,
}

// ---------------------------------------------------------------------------
// RunTrigger loop (peer messaging)
// ---------------------------------------------------------------------------

/// The peer whose DM with the trigger's recipient just ended, if any (#1299).
///
/// Used by [`plan_triggered_runs`] to stamp every run a trigger produces with
/// the one recipient it may not `send_message`. `MAX_DM_DEPTH` bounds one
/// conversation and `end_conversation` resets it, so this is the only thing
/// standing between a pair and an unbounded cap → end → re-open cycle.
///
/// **`from_name` is the right name for both `ConversationEnded` triggers the
/// bus emits, and it means opposite things in them.** On the peer
/// notification `from_name` is the ENDER and the recipient is the peer; on
/// the ender's own #556 / #1215 self-notification the recipient is the ender
/// and `from_name` is the PEER. Either way it names the agent that is *not*
/// `trigger.agent_id` — exactly the one a `send_message` from this turn
/// would re-open with.
///
/// Three things hold that invariant up. Both production emitters live in
/// `end_conversation_locked` (`bus.rs`) and say so in comments; the bus tests
/// pin both shapes (`test_initiator_gets_self_notification_when_ending_dm`
/// and its depth-exceeded / ignore siblings); and the #1198 episode lookup in
/// `run_trigger_loop` already depends on it — `SessionId::deterministic_dm(
/// from_name, reader_name)` resolves the right DM session on both
/// shapes only because `from_name` is always the other party.
///
/// The signature carries a fourth: taking only the source, this function
/// *cannot* see the recipient, so the "read `from_name` as the ender in both
/// shapes" mis-implementation is not expressible here. Keep the parameter
/// list narrow — it is doing as much work as the tests are.
///
/// The two non-DM sources fold nothing: a live peer DM turn folds on its own
/// `is_peer_message` arm, keyed on the `dm:` context id, and a subagent
/// completion has no ended conversation. The match is exhaustive so a new
/// source has to state its answer.
fn dm_ended_peer_for_source(
    source: &alms_coordinator::message_bus::MessageSource,
) -> Option<String> {
    use alms_coordinator::message_bus::MessageSource;
    match source {
        MessageSource::ConversationEnded { from_name, .. } => Some(from_name.clone()),
        MessageSource::Agent { .. } | MessageSource::SubagentCompletion => None,
    }
}

/// One run a [`RunTrigger`](alms_coordinator::message_bus::RunTrigger) should
/// produce, and the fold it carries.
///
/// The fold rides ON the target rather than beside it (#1299): a trigger can
/// fan out to several runs on different sessions, and every one of them is a
/// turn in which the ended peer must not be addressable. Making it a field
/// removes the possibility of a caller applying it to some targets and not
/// others.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct TriggeredRunTarget {
    pub(super) session_id: SessionId,
    pub(super) context_id: String,
    /// Set when this run continues a job episode (#1198 / #1205).
    pub(super) job_id: Option<JobId>,
    /// The peer this run may not `send_message` — see
    /// [`dm_ended_peer_for_source`] and `lifecycle::apply_send_message_fold`.
    pub(super) dm_ended_peer: Option<String>,
}

/// The record an interrupted DM end leaves in place of the run it did not
/// get (#1300).
///
/// Produced only by the #1258 suppression arm of [`plan_triggered_runs`], and
/// mutually exclusive with [`TriggerPlan::targets`] by construction: an
/// interrupted end that still produces a run is told about the interruption
/// BY that run's input — [`format_dm_ended_notification`] states it in prose
/// on both the `user_cancelled` and `errored` arms — so a marker there would
/// be a second copy of the same sentence.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct InterruptedEndRecord {
    /// The session whose run was suppressed — i.e. exactly where the
    /// notification would have landed. Deliberately not
    /// `find_user_facing_session`: that is the OPERATOR's copy, which
    /// `notify_dm_ended_to_webchat` already writes as a display-only marker.
    /// This is the AGENT's copy and belongs on the thread that lost its turn,
    /// which is also the only choice that still has a target when the agent
    /// has no user-facing session at all.
    pub(super) session_id: SessionId,
    /// The other party — the trigger's `from_name`, which names the agent
    /// that is *not* the recipient on BOTH shapes of `ConversationEnded`
    /// (see [`dm_ended_peer_for_source`]).
    pub(super) peer_name: String,
    /// Carried rather than pre-formatted, so the marker text stays a pure
    /// function of it that is testable without building a plan.
    pub(super) reason: ConversationEndReason,
    /// The trigger's context id, carried for the same reason
    /// [`TriggeredRunTarget`] carries one: the target session may not exist
    /// yet, and creating it needs the context id. See
    /// [`persist_interrupted_end_marker`].
    pub(super) context_id: String,
}

/// The complete routing decision for one trigger: the runs it produces, and
/// — when it produces none — the record that stands in for the run it did
/// not get.
///
/// One value rather than separate returns because the outcomes are a
/// partition, not a combination: every trigger yields **exactly one** of
///
/// - runs (`targets` non-empty),
/// - the record of an interrupted end (`interrupted_end`), or
/// - a hold (`held == HeldEndsPlan::Hold`).
///
/// A test can assert the partition on the returned value instead of
/// asserting each part separately and hoping they line up. The partition is
/// about the trigger's own end. Releasing held ends
/// ([`HeldEndsPlan::ReleaseCutShort`], [`HeldEndsPlan::ReleaseRoutedElsewhere`])
/// is a separate run for earlier ends, which rides alongside a record or the
/// episode runs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct TriggerPlan {
    pub(super) targets: Vec<TriggeredRunTarget>,
    /// Set exactly when `targets` is empty because the end was interrupted
    /// (#1300).
    pub(super) interrupted_end: Option<InterruptedEndRecord>,
    /// What the trigger does with held DM ends (`dm_holds`). `Hold` exactly
    /// when `targets` is empty and `interrupted_end` is `None`.
    pub(super) held: HeldEndsPlan,
}

/// What a trigger does with the held DM ends of its agent on its target
/// session (`dm_holds`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum HeldEndsPlan {
    /// No hold is involved.
    Untouched,
    /// Hold this end: a completed end on a user-facing chat while the agent
    /// has other DMs open from that chat. No run; the banner still shows.
    Hold,
    /// The run on the trigger's own target reports the held ends together
    /// with this one, in one combined report.
    Combine,
    /// This end was interrupted (so it gets its #1300 record, no run) and
    /// left no sibling open: the held ends are released as their own run,
    /// which notes that this conversation was cut short.
    ReleaseCutShort,
    /// This end produced no report on the chat (interrupted, or resolved to
    /// a job episode) with siblings still open: the held ends keep waiting,
    /// for the siblings this end reports.
    RefreshStillOpen,
    /// This end resolved to a job episode, so its report runs on the job
    /// session, and it left no sibling open: the held ends are released as
    /// their own run on the chat instead of waiting for the deadline.
    ReleaseRoutedElsewhere,
}

/// The gateway state [`plan_triggered_runs`] decides holds on.
#[derive(Debug, Clone, Copy)]
pub(super) struct HoldInputs {
    /// Ends are already held for the trigger's agent on its target session.
    pub(super) group_waiting: bool,
    /// The recipient's registry name is known. A held end is rendered for
    /// it later, so an unknown recipient is never held.
    pub(super) reader_known: bool,
}

/// [`plan_triggered_runs`] with no ends held and a known recipient: the
/// precedence tests that do not involve holds.
#[cfg(test)]
pub(super) fn plan_without_holds(
    source: &alms_coordinator::message_bus::MessageSource,
    trigger_session_id: SessionId,
    trigger_context_id: &str,
    episode_routes: Vec<super::job_episode::ContinuationRoute>,
    agent_id: alms_core::AgentId,
    source_label: &str,
) -> TriggerPlan {
    plan_triggered_runs(
        source,
        trigger_session_id,
        trigger_context_id,
        episode_routes,
        agent_id,
        source_label,
        HoldInputs {
            group_waiting: false,
            reader_known: true,
        },
    )
}

/// Decide which runs a trigger produces, what each of them may not message,
/// and — when it produces none — where the end gets recorded instead.
///
/// Pure given its four decision inputs (`source`, the trigger's own target,
/// and `episode_routes`); `agent_id` and `source_label` are log context only.
/// `episode_routes` is computed by the caller because resolving it *reserves*
/// the continuations — the side effect stays outside, the decision inside.
///
/// # Routing precedence
///
/// 1. **A resolved episode wins** (#1198 / #1205). Each route pins its
///    continuation to the JOB session, superseding the `source_sessions`-
///    derived target — see design doc § D3 for why the tracker, not the bus,
///    is the primary router. One run per resolved episode: when two episodes
///    of the same agent were pending on the ended DM session, BOTH get their
///    continuation, each on its own job session with its own job id.
/// 2. **Otherwise an INTERRUPTED end produces no run** (#1258). An operator
///    cancel, or a run that died mid-turn, has no outcome to relay, so it
///    must not put an unrequested run on the operator's session; the
///    persisted marker is the operator's delivery. An end whose run
///    *completed* —
///    including `errored` with an unusable result — still gets its run, so
///    its transcript reaches the operator's chat.
///
///    That arm returns an [`InterruptedEndRecord`] naming the same session
///    (#1300). Before it, the end was delivered only to the OPERATOR — both
///    of the records it leaves behind are hidden from the agent, the
///    `dm_ended_notification` marker by the pre-provider system strip and the
///    bus's empty-bodied `dm_ended` row by `is_synthetic_marker`. The record
///    is written with `persist_error_marker`, whose `kind: "error"` shape the
///    runtime rewrites into a surviving `[Error] …` user message, so it is
///    the one thing here that reaches the model. Still no run: #1258 is about
///    not *starting a turn*, not about staying silent.
/// 3. **Otherwise a completed end may be held** (DM-chain PR-D). When the
///    run would land on a user-facing chat (web chat or Telegram) that is
///    the recipient's own source for the DM, and the bus reported other DMs
///    of the recipient's from that chat still open (`open_sibling_dms`), the
///    plan produces no run and [`HeldEndsPlan::Hold`]: `run_trigger_loop`
///    stores the end in `dm_holds::HeldDmEnds`, and the banner still shows.
///    Never on a `notifications:` or `job_*` target: nobody is waiting for a
///    report there.
/// 4. **Otherwise the trigger's own target**, byte-for-byte as pre-#1198 —
///    except that when ends are held for this agent on that target, the run
///    reports them together with this one ([`HeldEndsPlan::Combine`]). The
///    fold stays this trigger's peer: the held peers' conversations ended
///    earlier, and the agent may message them again.
///
/// An interrupted end (2) never holds and never combines: it keeps its
/// #1258 / #1300 shape. If it was the last open sibling, the held ends are
/// released as their own run ([`HeldEndsPlan::ReleaseCutShort`]); if others
/// remain open, the held ends keep waiting for them
/// ([`HeldEndsPlan::RefreshStillOpen`]). An episode route (1) never holds
/// or combines either, but when ends are held on the trigger's chat it
/// releases them ([`HeldEndsPlan::ReleaseRoutedElsewhere`]) or refreshes
/// their list the same way, so they do not wait for the deadline for an end
/// that was reported in a job.
///
/// The episode override deliberately beats the suppression: a job
/// continuation resumes the JOB, not the DM, and dropping it would stall the
/// job until its deadline. So the suppression applies only to the trigger's
/// own target, exactly where the operator sits.
///
/// # Why the fold is decided here
///
/// That precedence is also what makes the #1299 fold subtle. The arm that
/// survives the interrupted-end suppression is the job arm — so a job
/// continuation can be the ONLY run an end produces, it lands on a `job_*`
/// session that names no peer, and it re-opens with nobody watching. Deriving
/// the fold from `context_id` at the registration site would miss exactly
/// that arm. Deriving it here, from the source, and stamping it on every
/// target makes "every run of an ended DM is folded" one statement instead of
/// a coincidence between two files.
///
/// # What is and is not covered by tests
///
/// This function is pinned (routing precedence, holds, and the peer on every target
/// including the job continuations), and so is the fold itself
/// (`lifecycle::apply_send_message_fold`). What remains uncovered is the
/// stretch between them, where the peer is a plain value being passed along:
/// `enqueue_triggered_run`'s parameter, `RunParams::dm_ended_peer`, and
/// `execute_run`'s call to `apply_send_message_fold`. Substituting `None` at
/// any of the three disarms the fold with every test still green.
///
/// The reasons differ, and only the third is structural: a test cannot reach
/// `execute_run`'s call because tool registration needs an LLM-backed runtime
/// the gateway tests do not have. The first two are merely *unpinned* — they
/// are reachable, and a future harness could cover them. Do not read the
/// runtime argument as covering all three.
///
/// What the plan shape buys is not uniformity — the old code had that too, by
/// having exactly one call site — but uniformity at the TYPE level: the peer
/// is a field of `TriggeredRunTarget`, so a new routing arm has to state it
/// rather than inherit it by luck, and the plan is a value tests can inspect,
/// which is what makes a per-arm mistake killable at all. (The arms that
/// exist are pinned; a new arm stating `None` is a one-token disarm no
/// current row catches.) Keep the peer on the target.
///
/// `holds` is the hold state for the trigger's agent on the trigger's own
/// target (`dm_holds::HeldDmEnds`), read by the caller.
pub(super) fn plan_triggered_runs(
    source: &alms_coordinator::message_bus::MessageSource,
    trigger_session_id: SessionId,
    trigger_context_id: &str,
    episode_routes: Vec<super::job_episode::ContinuationRoute>,
    agent_id: alms_core::AgentId,
    source_label: &str,
    holds: HoldInputs,
) -> TriggerPlan {
    use alms_coordinator::message_bus::MessageSource;

    let dm_ended_peer = dm_ended_peer_for_source(source);

    // The recipient's other DMs from the session this end routes to, when
    // that session is its own source for the DM (empty for every non-end
    // source).
    let (open_siblings, routed_to_own_source) = match source {
        MessageSource::ConversationEnded {
            open_sibling_dms,
            source_session_id,
            ..
        } => (
            open_sibling_dms.as_slice(),
            *source_session_id == Some(trigger_session_id),
        ),
        MessageSource::Agent { .. } | MessageSource::SubagentCompletion => (&[][..], false),
    };
    let is_dm_end = matches!(source, MessageSource::ConversationEnded { .. });
    let user_facing_target = matches!(
        alms_core::classify_session_type(trigger_context_id),
        "chat" | "telegram"
    );

    // Computed from the source directly rather than assigned inside a match
    // arm, so a future arm cannot silently inherit the `false` default.
    let end_was_interrupted = matches!(
        source,
        MessageSource::ConversationEnded { reason, .. } if reason.is_interrupted()
    );

    if !episode_routes.is_empty() {
        let targets = episode_routes
            .into_iter()
            .map(|route| {
                info!(
                    job_id = %route.job_id,
                    dm_target = %trigger_session_id.0,
                    job_session = %route.job_session_id.0,
                    "ConversationEnded resolved to open job episode — routing \
                     continuation onto the job session (#1198)"
                );
                TriggeredRunTarget {
                    session_id: route.job_session_id,
                    context_id: route.context_id,
                    job_id: Some(route.job_id),
                    dm_ended_peer: dm_ended_peer.clone(),
                }
            })
            .collect();
        // No `interrupted_end` even when `end_was_interrupted`: these runs
        // carry `format_dm_ended_notification`'s prose, which already states
        // the cancellation / failure to the agent (#1300).
        //
        // Held ends on the chat never wait for this end: its report is the
        // job's. Release them when it was their last open sibling, else keep
        // their still-open list current.
        let held = match (
            is_dm_end && holds.group_waiting && holds.reader_known,
            open_siblings.is_empty(),
        ) {
            (false, _) => HeldEndsPlan::Untouched,
            (true, true) => HeldEndsPlan::ReleaseRoutedElsewhere,
            (true, false) => HeldEndsPlan::RefreshStillOpen,
        };
        return TriggerPlan {
            targets,
            interrupted_end: None,
            held,
        };
    }

    if end_was_interrupted {
        info!(
            session_id = %trigger_session_id.0,
            agent_id = %agent_id.0,
            source = %source_label,
            "DM end was interrupted (cancelled, or the run died mid-turn) \
             — delivering the notification as a marker, starting no run \
             (#1258/#1300)"
        );
        // `end_was_interrupted` is `true` only for `ConversationEnded`, so
        // `dm_ended_peer` and the reason are both present here. Destructured
        // rather than unwrapped so a source that ever lies about that yields
        // no record instead of a panic in the trigger loop.
        let interrupted_end = match source {
            MessageSource::ConversationEnded {
                from_name, reason, ..
            } => Some(InterruptedEndRecord {
                session_id: trigger_session_id,
                peer_name: from_name.clone(),
                reason: reason.clone(),
                context_id: trigger_context_id.to_string(),
            }),
            MessageSource::Agent { .. } | MessageSource::SubagentCompletion => None,
        };
        let held = match (
            holds.group_waiting && holds.reader_known,
            open_siblings.is_empty(),
        ) {
            (false, _) => HeldEndsPlan::Untouched,
            (true, true) => HeldEndsPlan::ReleaseCutShort,
            (true, false) => HeldEndsPlan::RefreshStillOpen,
        };
        return TriggerPlan {
            targets: Vec::new(),
            interrupted_end,
            held,
        };
    }

    if is_dm_end
        && !open_siblings.is_empty()
        && routed_to_own_source
        && user_facing_target
        && holds.reader_known
    {
        info!(
            session_id = %trigger_session_id.0,
            agent_id = %agent_id.0,
            source = %source_label,
            open_siblings = ?open_siblings,
            "DM end on a user-facing chat with sibling DMs still open — holding \
             its report until they end"
        );
        return TriggerPlan {
            targets: Vec::new(),
            interrupted_end: None,
            held: HeldEndsPlan::Hold,
        };
    }

    let held = if is_dm_end && holds.group_waiting && holds.reader_known {
        HeldEndsPlan::Combine
    } else {
        HeldEndsPlan::Untouched
    };
    TriggerPlan {
        targets: vec![TriggeredRunTarget {
            session_id: trigger_session_id,
            context_id: trigger_context_id.to_string(),
            job_id: None,
            dm_ended_peer,
        }],
        interrupted_end: None,
        held,
    }
}

/// Marker `type` for the record an interrupted DM end leaves behind (#1300).
///
/// Deliberately not `"run_boundary"`, the other `kind: "error"` type: the UI
/// renders that one as a run divider, and
/// `alms_runtime::context::error_markers`'s #912 legacy-duplicate filter
/// drops `kind: "error"` markers whose type IS `run_boundary` when a
/// runtime-layer `[Run failed: …]` bubble sits next to them. A distinct type
/// keeps this record out of both. It falls through to the UI's generic
/// `kind == "error"` branch, which renders it with `ErrorMessage`.
pub(super) const INTERRUPTED_END_MARKER_TYPE: &str = "dm_end_interrupted";

/// The text of the record an interrupted DM end leaves in place of the run it
/// did not get (#1300).
///
/// `peer_name` is the trigger's `from_name`, which names the OTHER party on
/// both shapes of `ConversationEnded` (see [`dm_ended_peer_for_source`]), so
/// the second-person phrasing is correct for the peer notification and for
/// the ender's own #556 / #1215 self-notification alike — neither attributes
/// the interruption to anybody.
///
/// **The whole payload has to live in this string.** `session_msg_to_llm`
/// rewrites an error marker as `[Error] {content}` and reads `msg.content`
/// only; nothing in the marker's metadata reaches the model.
///
/// The transcript is deliberately NOT inlined the way
/// `dm_ended_with_history.md` inlines it into a run input. This text is
/// re-injected on every later turn of the session rather than being consumed
/// once, so it points at `read_messages` — which does return the DM's real
/// messages, `is_synthetic_marker` hides only the empty-bodied `dm_ended`
/// row — instead of carrying up to `DM_HISTORY_MAX_CHARS` of transcript
/// forever.
pub(super) fn format_interrupted_end_marker(
    peer_name: &str,
    reason: &ConversationEndReason,
) -> String {
    let cause = interrupted_end_cause(reason);
    format!(
        "Your DM conversation with agent \"{peer_name}\" was cut short before it finished \
         ({cause}). No reply is coming, and no notification turn was run for this end, so \
         this record is its only trace. Use read_messages(from: \"{peer_name}\") to review \
         what was said."
    )
}

/// Why an interrupted DM end was cut short, as a clause: shared by
/// [`format_interrupted_end_marker`] and the combined report's note when an
/// interrupted end releases held ends (`dm_holds::EarlyRelease::CutShort`).
pub(super) fn interrupted_end_cause(reason: &ConversationEndReason) -> String {
    match reason {
        ConversationEndReason::UserCancelled => "the run was cancelled by the user".to_string(),
        ConversationEndReason::Errored { message, .. } => format!("the run failed: {message}"),
        // Unreachable: `plan_triggered_runs` asks for this only on
        // `is_interrupted()` reasons. Stated rather than `unreachable!` so a
        // future interrupted variant degrades to a truthful sentence instead
        // of panicking the trigger loop.
        ConversationEndReason::Ignored | ConversationEndReason::DepthExceeded => {
            "the run did not finish".to_string()
        }
    }
}

/// Persist the [`InterruptedEndRecord`] the plan asked for (#1300).
///
/// `persist_error_marker`, not the `persist_lifecycle_marker` its web-chat
/// sibling uses: only the `kind: "error"` shape survives
/// `strip_mid_history_system_markers` (the runtime rewrites it into an
/// `[Error] …` user message) and only it is exempt from
/// `is_stripped_display_marker`, which would otherwise have the
/// token-budgeted history strategies skip it during selection. Downgrading
/// this one call to `persist_lifecycle_marker` restores the exact
/// invisibility #1300 exists to remove.
///
/// # Why this mirrors `enqueue_triggered_run`'s session handling
///
/// The record stands in for the run that function would have created, so it
/// has to land — and refuse — in exactly the same places. It cannot simply
/// write: `SessionManager::append_message` returns `SessionNotFound` when the
/// session has no history entry, and `persist_error_marker` swallows that
/// into a `warn!`. That method's doc says "all callers create sessions via
/// `get_or_create` first"; this was the first call site for which that was
/// false, because the run it replaces never needed the session to exist —
/// `enqueue_triggered_run` creates it.
///
/// The population that hits it is the one the site choice exists to serve: a
/// source-less peer, or a #1215 receiver-ends self-notification, routed to a
/// `notifications:{name}` session that has never been created. Those agents
/// are exactly the pure recipients `find_user_facing_session` would also have
/// missed, so dropping them here would give up the whole reason for writing
/// to the trigger's own target.
///
/// The creation is therefore **guarded the same way**: a deterministic
/// `notifications:` fallback is created (those "intentionally begin life at
/// the first trigger"), and every other missing target is refused.
///
/// Matching the run path is the weak reason to draw the line there —
/// consistency is equally satisfied by moving the other side. The reasons
/// that settle it are about what each branch does:
///
/// - **A refused target has no reader.** By the time an end is processed,
///   `remove_source_sessions_for_dm` has cleared the pair's mapping, so
///   nothing will ever route another trigger at that dead source-session id;
///   a record there could only be write-only. The deterministic
///   `notifications:{name}` case is the exact inverse — every later
///   source-less trigger for that agent resolves to the SAME id, so a record
///   there is guaranteed a reader. The guard is a "will be read" test.
/// - **Resurrection has consequences past the stray session.**
///   `get_or_create_with_id` stamps `last_activity = now`, and
///   `find_user_facing_session` returns the most recent non-internal session
///   — so creating a chat the operator DELETED would silently make it the
///   destination for that agent's future DM-ended banners.
///
/// Both conjuncts are load-bearing, and the second is the one with teeth: a
/// `notifications:` context paired with a NON-canonical id is reachable —
/// `end_conversation` produces exactly that when the peer's source session
/// was deleted mid-DM (it keeps the stale id and falls the context back to
/// `notifications:{peer}`). Creating it would register the stale id under the
/// canonical `(agent_id, context_id)` key, after which `get_or_create_with_id`
/// answers "already resolves to …" and `enqueue_triggered_run` suppresses
/// EVERY later notification run for that agent.
///
/// `get()` is a sound probe for the `history` entry `append_message` needs:
/// `SessionManager::delete` removes `sessions`, `session_by_id` and `history`
/// together.
fn persist_interrupted_end_marker(
    state: &AppState,
    agent_id: alms_core::AgentId,
    record: &InterruptedEndRecord,
) {
    if state.session_manager.get(record.session_id).is_err() {
        let is_notification_fallback = record.context_id.starts_with("notifications:")
            && record.session_id == SessionId::deterministic(&record.context_id);
        if !is_notification_fallback {
            warn!(
                session_id = %record.session_id.0,
                context_id = %record.context_id,
                "Dropping interrupted-end record: its target session no longer exists \
                 and is not a deterministic notification fallback — the run path \
                 would have refused this target too (#1300)"
            );
            return;
        }
        if let Err(error) = state.session_manager.get_or_create_with_id(
            record.session_id,
            agent_id,
            record.context_id.clone(),
        ) {
            warn!(
                session_id = %record.session_id.0,
                context_id = %record.context_id,
                %error,
                "Dropping interrupted-end record: its deterministic notification \
                 session could not be created (#1300)"
            );
            return;
        }
    }

    info!(
        session_id = %record.session_id.0,
        peer = %record.peer_name,
        reason = %record.reason,
        "Interrupted DM end got no run — recording it in the session the run \
         would have used (#1300)"
    );
    super::markers::persist_error_marker(
        &state.session_manager,
        record.session_id,
        INTERRUPTED_END_MARKER_TYPE,
        format_interrupted_end_marker(&record.peer_name, &record.reason),
        serde_json::json!({
            "peer": record.peer_name,
            "reason": record.reason.to_string(),
            "error_kind": INTERRUPTED_END_MARKER_TYPE,
        }),
    );
}

/// Queue [`persist_interrupted_end_marker`] on the target agent's queue, at
/// low priority, as the suppressed run would have been queued.
///
/// The record is model-visible, and its target can have a live run: it is
/// the session the agent started the DM from, and `send_message` does not
/// wait for the peer, so the agent may be mid-tool there when the peer's DM
/// run dies. Appended straight away, the record would sit between that
/// run's persisted tool call and the call's result, and every later context
/// build would carry a user turn inside the tool pair, which providers
/// reject. This is the shape of Tim's R1 on PR #190, fixed the same way as
/// [`queue_cancelled_subagent_record`]: the per-agent worker runs one item
/// at a time, so the record lands after any active run.
///
/// When the queue is closed (shutdown), the record is dropped with a WARN,
/// the way [`enqueue_triggered_run`] drops its run. Appending it directly
/// then is not safe either, because the active run may still be saving tool
/// results from inside its work item (Tim's R2 on PR #190).
///
/// Waits for queue capacity like [`enqueue_triggered_run`]; call it only from
/// a dedicated producer task, never from inside a queue work item.
async fn queue_interrupted_end_marker(
    state: &AppState,
    agent_id: alms_core::AgentId,
    record: InterruptedEndRecord,
) {
    let session_id = record.session_id;
    let reservation = match state.agent_queue.reserve(agent_id).await {
        Ok(reservation) => reservation,
        Err(error) => {
            warn!(
                ?error,
                agent_id = %agent_id.0,
                session_id = %session_id.0,
                "Agent queue closed; interrupted-end record dropped (#1300)"
            );
            return;
        }
    };
    let state_clone = state.clone();
    if let Err(error) = reservation.submit_low(Box::pin(async move {
        persist_interrupted_end_marker(&state_clone, agent_id, &record);
    })) {
        // The same shutdown race, after admission.
        warn!(
            ?error,
            agent_id = %agent_id.0,
            session_id = %session_id.0,
            "Agent queue closed; interrupted-end record dropped (#1300)"
        );
    } else {
        debug!(
            agent_id = %agent_id.0,
            session_id = %session_id.0,
            "Interrupted-end record queued; it lands after the agent's earlier work (#1300)"
        );
    }
}

/// Processes `RunTrigger` events from the `MessageBus`.
///
/// Each trigger creates a run on the target agent's session, reusing the
/// same `execute_run` path as user-initiated and notification runs.
///
/// For `Agent` triggers (peer DMs), the message has already been persisted
/// to the shared DM session by the `MessageBus`; we pass `is_peer = true`
/// so `execute_run` uses `run_on_session` (no double-write).
///
/// For `ConversationEnded` triggers, the notification text has NOT been
/// persisted — the MessageBus only wrote a `dm_ended` marker to the DM
/// session, not to the notification session.  We format a richer
/// notification here and pass `is_peer = false` so `execute_run` uses
/// `runtime.run()`, which persists the input to the notification session.
///
/// # Interrupted ends get no run (#1258)
///
/// A `ConversationEnded` whose reason
/// [`is_interrupted`](alms_tools::message_sender::ConversationEndReason::is_interrupted)
/// — the DM run was cancelled, or it died mid-turn — creates **no**
/// notification run. It is delivered as the persisted
/// `dm_ended_notification` marker plus its live banner instead, both of which
/// `notify_dm_ended_to_webchat` already produces for every routing where the
/// run lands elsewhere.
///
/// The bug this fixes: a DM run dying on an upstream 429 put a fresh,
/// unrequested run on the operator's web-chat 470ms after they cancelled a run
/// on that same session — indistinguishable from the cancel having been
/// ignored. The turn bought nothing: the run that was going to produce this
/// DM's outcome never finished, so all the notification could say was "the DM
/// stopped", which the marker states directly and for free.
///
/// # Why the cut is "was the turn cut short", not "is the transcript empty"
///
/// What makes a notification run load-bearing is transcript content that never
/// reached the operator's web-chat: in the #556 flow the peer's replies live
/// only in the `dm:` session, and the notification run is what relays them
/// (the #429 history embedding). So the tempting predicate is "does the DM
/// have a transcript" — and it does not work:
///
/// - `MessageBus::end_conversation` refuses to run at all unless the DM
///   session exists, and the session only exists because a `send_message`
///   persisted a message into it. The initiating message alone makes the
///   history non-empty, so "transcript is empty" is essentially never true.
/// - In the #1258 incident itself the DM held the peer's opening message —
///   the ended run was the *recipient's*. A transcript predicate would not
///   have suppressed the reported run.
///
/// The predicate that actually separates the cases is whether a **run reached
/// the end of its turn**, which is what `is_interrupted` encodes:
///
/// - `ignored` / `depth_exceeded` — a run completed and the DM ran its
///   course. Keeps its run.
/// - `errored { interrupted: false }` — a run completed but its result was
///   unusable (`dm_lifecycle` Exit 3's "no deliverable reply", or a failed
///   final delivery hop). Earlier turns may have been delivered and exist
///   only in the DM session, so this keeps its run too. Without this edge the
///   fix would silently drop the very transcripts it was designed to protect.
/// - `errored { interrupted: true }` — the run died (LLM failure, panic,
///   setup failure, teardown persistence failure, gateway shutdown). No run.
/// - `user_cancelled` — unconditional, regardless of transcript: the operator
///   asked for work on this session to stop, and starting a turn is the one
///   thing they said not to do. The transcript is not destroyed — it stays in
///   the DM session and the DM conversation view still renders it.
///
/// The one exception is a #1198 job-episode continuation: those runs exist to
/// resume the *job*, not to narrate the DM, so an interrupted end that resolves
/// an open episode still fires them (otherwise the job stalls until its
/// deadline).
///
/// # The agent is told without being woken (#1300)
///
/// Suppressing the run used to suppress the *news*. Everything else an
/// interrupted end leaves behind is hidden from the agent by a different
/// mechanism, which is why the gap was invisible from the diff:
///
/// - the `dm_ended_notification` marker is `Role::System` + `synthetic`, so
///   `strip_mid_history_system_markers` removes it before the provider (and
///   the `notification_input` user message that `markers.rs` documents as the
///   agent's copy is exactly the thing this suppression skips);
/// - the bus's `dm_ended` record is empty-text, so `dm_filter`'s
///   `is_synthetic_marker` hides it from `read_messages` / `read_session`.
///
/// The bus state was consistent — depth reset, tombstone written, neither
/// side can keep sending — but ask the agent "what did the peer say?" and it
/// did not know the conversation had ended. So `plan_triggered_runs` now also
/// returns an [`InterruptedEndRecord`], which this loop queues for
/// `persist_error_marker` (#874) onto the session whose run was suppressed.
/// That marker is `kind: "error"`, the one marker shape the runtime rewrites
/// into a surviving `[Error] …` user message, so the agent reads the end on
/// the first turn that starts on that session after the record lands. The
/// record is low priority, so an operator turn admitted meanwhile runs first.
///
/// The #1258 fix is untouched by that: no run is created, nothing is woken,
/// and there is no post-end turn to guard. The operator's delivery is also
/// untouched — `notify_dm_ended_to_webchat` still writes its display-only
/// marker and banner, and the two do not collide because they are different
/// records for different readers (and, when the trigger routed to a
/// `notifications:` session, different sessions).
pub(crate) async fn run_trigger_loop(
    mut rx: mpsc::Receiver<alms_coordinator::message_bus::RunTrigger>,
    state: AppState,
) {
    use alms_coordinator::message_bus::MessageSource;

    while let Some(trigger) = rx.recv().await {
        let session_id = trigger.session_id;
        let agent_id = trigger.agent_id;
        let context_id = trigger.context_id;

        // #1218 P2 (#3): the ConversationEnded arm stashes what the web-chat
        // DM-ended forward needs — `(from_name, reason_str, detail,
        // dm_context)` — and the forward itself is deferred until AFTER the
        // final run routing (`run_targets`) is known, so the marker persists
        // unless the run itself lands on the marker target (see the forward
        // below the match).
        let mut dm_ended_webchat: Option<(String, String, Option<String>, String)> = None;

        // DM-chain PR-D: what a `ConversationEnded` trigger needs to be held
        // or combined (`dm_holds`): the end as a `HeldEnd`, the recipient's
        // name, and the sibling DMs the bus saw open.
        let mut current_end: Option<super::dm_holds::HeldEnd> = None;
        let mut end_reader: Option<String> = None;
        let mut end_open_siblings: Vec<String> = Vec::new();

        // #1258 (was this end interrupted?) and #1299 (which peer the runs
        // may not message) are both read off the source, and both belong to
        // the routing decision rather than to any one target — so they live
        // inside `plan_triggered_runs` below, which owns both.

        // Build a source label for SSE `run_created` events and determine
        // whether this is a peer DM run (which needs the DM addendum) or
        // a notification run (which must NOT get the DM addendum).
        // `dm_peer_name` is captured for DM runs so we can forward a
        // lightweight activity event to the agent's webchat session (#651).
        let (source_label, is_peer, input, dm_peer_name, episode_routes) = match &trigger.source {
            MessageSource::Agent { from_name, .. } => (
                format!("peer:{from_name}"),
                true,
                // Peer DM: input already persisted by MessageBus — pass it
                // through so the Run record has a copy.
                trigger.input,
                Some(from_name.clone()),
                Vec::new(),
            ),
            MessageSource::SubagentCompletion => (
                "subagent".to_string(),
                false,
                trigger.input,
                None,
                Vec::new(),
            ),
            MessageSource::ConversationEnded {
                from_name,
                reason,
                self_notification,
                open_sibling_dms,
                ended_marker,
                ..
            } => {
                // Resolve the recipient's own name: the agent this
                // notification is for, and so the reader of its transcript.
                // Used for SSE events and DM context reconstruction too.
                let reader_name = state
                    .session_manager
                    .store()
                    .and_then(|store| store.load_agent_by_id(agent_id).ok())
                    .flatten()
                    .map(|r| r.name);

                // -- Emit dm_conversation_ended SSE for depth-exceeded (#419) --
                //
                // The ignore_message path emits this event in execute_run
                // (line ~967). The depth-exceeded path calls
                // end_conversation deep inside MessageBus::send(), which
                // has no access to SSE infrastructure. We emit the event
                // here instead, since the ConversationEnded trigger
                // carries all the information we need.
                if matches!(reason, ConversationEndReason::DepthExceeded) {
                    if let Some(ref reader) = reader_name {
                        let dm_context = alms_core::dm_context_id(from_name, reader);
                        let dm_session_id = SessionId::deterministic_dm(from_name, reader);

                        info!(
                            from = %from_name,
                            recipient = %reader,
                            dm_session = %dm_session_id.0,
                            "Emitting dm_conversation_ended SSE for depth-exceeded"
                        );

                        // Use a dummy RunId because the notification run has
                        // not been created yet at this point.
                        let dummy_run_id = RunId::new();
                        state
                            .run_manager
                            .send_session_event(
                                dm_session_id,
                                dummy_run_id,
                                SseEventData::dm_conversation_ended(
                                    dm_session_id,
                                    from_name,
                                    reader,
                                    &reason.to_string(),
                                    &dm_context,
                                ),
                            )
                            .await;
                    } else {
                        warn!(
                            agent_id = %agent_id.0,
                            from = %from_name,
                            "Skipping dm_conversation_ended SSE for depth-exceeded: \
                             agent not found in registry, cannot resolve peer name"
                        );
                    }
                }

                // -- Stash the web-chat DM-ended forward (made after routing) --
                //
                // The forward is deferred until the FINAL run routing is known
                // (#1218 P2 #3). The reloadable `dm_ended_notification` marker
                // must be suppressed only when the notification RUN itself lands
                // on the marker target, and the #1205 episode-routing override
                // below can reroute the run to a job session AFTER this arm. So
                // we stash the fields here and forward once `run_targets` is
                // built. The phase-clear SSE (the C1 fix — the only path that
                // clears "Chatting with {peer}" on the web-chat) is emitted
                // there too, still unconditionally.
                {
                    let reason_str = reason.to_string();
                    let dm_context = reader_name
                        .as_ref()
                        .map(|reader| alms_core::dm_context_id(from_name, reader))
                        .unwrap_or_default();
                    dm_ended_webchat = Some((
                        from_name.clone(),
                        reason_str,
                        reason.detail().map(str::to_string),
                        dm_context,
                    ));
                }

                // -- Fetch DM conversation history (#429) --
                //
                // Resolve the DM session and format its message history so
                // the notification includes the full transcript. This saves
                // the agent an LLM round-trip that would otherwise be spent
                // calling read_messages.
                // `reader_name` is the RECIPIENT's own name, i.e. the
                // agent reading this transcript, so its lines are marked as its
                // own.
                let dm_messages = reader_name.as_ref().and_then(|reader| {
                    let dm_session_id = SessionId::deterministic_dm(from_name, reader);
                    state
                        .session_manager
                        .get_history(dm_session_id)
                        .inspect_err(|e| {
                            warn!(
                                dm_session = %dm_session_id.0,
                                error = %e,
                                "Failed to fetch DM history for notification — \
                                 falling back to read_messages hint"
                            );
                        })
                        .ok()
                });
                let conversation_history = reader_name
                    .as_ref()
                    .zip(dm_messages.as_ref())
                    .map(|(reader, messages)| {
                        format_dm_conversation_history(messages, Some(reader), DM_HISTORY_MAX_CHARS)
                    })
                    .filter(|formatted| !formatted.text.is_empty());

                // The reader's own tool calls in the conversation that just
                // ended — what it sent to third agents, wrote, ran. The
                // transcript above has only the text both sides exchanged.
                let own_actions = reader_name
                    .as_ref()
                    .map(|reader| {
                        load_own_dm_actions(
                            &state,
                            SessionId::deterministic_dm(from_name, reader),
                            agent_id,
                            reader,
                            dm_messages.as_deref().and_then(current_conversation_start),
                            None,
                            DM_OWN_ACTIONS_MAX_CHARS,
                        )
                    })
                    .unwrap_or(OwnActions::None);

                // #1198 step 5: resolve this DM terminal signal against open
                // job episodes. Hits only for the JOB AGENT's trigger (the
                // same DM session appears in both participants' triggers —
                // the agent check inside `resolve_dm` keeps the peer's
                // continuation out of the job). Each hit atomically removes
                // the pending entry and reserves a continuation run; the
                // routing override below then pins each run to its job
                // session so the agent resumes with its full job context.
                //
                // #1205: `resolve_dm` returns EVERY episode pending on the
                // DM session (the deterministic session id means two jobs
                // of the same agent can await the same conversation) — one
                // continuation run is enqueued per resolved episode.
                let episode_routes = reader_name
                    .as_ref()
                    .map(|reader| {
                        let dm_session_id = SessionId::deterministic_dm(from_name, reader);
                        state.job_episodes.resolve_dm(dm_session_id, agent_id)
                    })
                    .unwrap_or_default();

                // The end as the hold registry keeps it, in case the plan
                // holds it or combines it with held ones.
                current_end = reader_name.as_ref().map(|reader| super::dm_holds::HeldEnd {
                    peer_name: from_name.clone(),
                    reason: reason.clone(),
                    self_notification: *self_notification,
                    dm_session_id: SessionId::deterministic_dm(from_name, reader),
                    ended_marker: ended_marker.clone(),
                    ended_at: ended_marker
                        .as_ref()
                        .map_or_else(Utc::now, |marker| marker.at),
                });
                end_reader = reader_name.clone();
                end_open_siblings = open_sibling_dms.clone();

                (
                    format!("notification:dm_ended:{from_name}"),
                    // NOT a peer message — the notification run should not get
                    // the DM addendum injected (it tells the agent to use
                    // send_message/ignore_message, which is wrong here).
                    false,
                    // Format a richer notification that includes the reason,
                    // the DM conversation transcript (when available), and a
                    // follow-up hint.
                    format_dm_ended_notification(
                        from_name,
                        reason.clone(),
                        conversation_history.as_ref().map(|t| t.text.as_str()),
                        *self_notification,
                        reader_name.as_deref().map(|name| ReaderRecord {
                            name,
                            has_lines: conversation_history
                                .as_ref()
                                .is_some_and(|t| t.has_reader_lines),
                            actions: &own_actions,
                        }),
                    ),
                    None,
                    episode_routes,
                )
            }
        };

        // #1299 / #1258 / #1198 / #1300: which runs this trigger produces,
        // what each of them may not message, and — when it produces none —
        // where the end is recorded instead. One plan, so the routing
        // precedence, the fold, and the marker cannot drift apart. See
        // `plan_triggered_runs`.
        let TriggerPlan {
            targets: run_targets,
            interrupted_end,
            held,
        } = plan_triggered_runs(
            &trigger.source,
            session_id,
            &context_id,
            episode_routes,
            agent_id,
            &source_label,
            HoldInputs {
                group_waiting: state.held_dm_ends.is_holding(agent_id, session_id),
                reader_known: end_reader.is_some(),
            },
        );

        // DM-chain PR-D: act on the hold decision. Each arm re-checks what
        // the plan assumed (the sweep can release a group between the plan
        // and here); a group that is gone leaves the single-end input as is.
        let mut input = input;
        let mut held_release: Option<(TriggeredRunTarget, String, String)> = None;
        match held {
            HeldEndsPlan::Untouched => {}
            HeldEndsPlan::Hold => {
                if let Some(end) = current_end.take() {
                    state.held_dm_ends.hold(
                        agent_id,
                        session_id,
                        &context_id,
                        end,
                        end_open_siblings.clone(),
                    );
                }
            }
            HeldEndsPlan::Combine => {
                if let (Some(reader), Some(end)) = (end_reader.as_deref(), current_end.take())
                    && let Some(group) = state.held_dm_ends.take(agent_id, session_id)
                {
                    info!(
                        session_id = %session_id.0,
                        agent_id = %agent_id.0,
                        held = group.ends.len(),
                        "Last sibling DM ended — one combined report for the held ends"
                    );
                    let mut ends = group.ends;
                    ends.push(end);
                    input = super::dm_holds::build_ends_report(
                        &state,
                        agent_id,
                        reader,
                        ends,
                        &[],
                        None,
                    );
                }
            }
            HeldEndsPlan::ReleaseCutShort => {
                if let (
                    Some(reader),
                    MessageSource::ConversationEnded {
                        from_name, reason, ..
                    },
                ) = (end_reader.as_deref(), &trigger.source)
                    && let Some(group) = state.held_dm_ends.take(agent_id, session_id)
                {
                    info!(
                        session_id = %session_id.0,
                        agent_id = %agent_id.0,
                        held = group.ends.len(),
                        "Last sibling DM was cut short — releasing the held ends as \
                         their own report"
                    );
                    let (target, label) = held_release_target(&group, Some(from_name));
                    let report = super::dm_holds::build_ends_report(
                        &state,
                        agent_id,
                        reader,
                        group.ends,
                        &[],
                        Some(super::dm_holds::EarlyRelease::CutShort {
                            peer_name: from_name,
                            reason,
                        }),
                    );
                    held_release = Some((target, label, report));
                }
            }
            HeldEndsPlan::ReleaseRoutedElsewhere => {
                if let (Some(reader), MessageSource::ConversationEnded { from_name, .. }) =
                    (end_reader.as_deref(), &trigger.source)
                    && let Some(group) = state.held_dm_ends.take(agent_id, session_id)
                {
                    info!(
                        session_id = %session_id.0,
                        agent_id = %agent_id.0,
                        held = group.ends.len(),
                        "Last sibling DM resolved to a job episode — releasing the held \
                         ends as their own report"
                    );
                    let (target, label) = held_release_target(&group, Some(from_name));
                    let report = super::dm_holds::build_ends_report(
                        &state,
                        agent_id,
                        reader,
                        group.ends,
                        &[],
                        Some(super::dm_holds::EarlyRelease::RoutedToJob {
                            peer_name: from_name,
                        }),
                    );
                    held_release = Some((target, label, report));
                }
            }
            HeldEndsPlan::RefreshStillOpen => {
                state
                    .held_dm_ends
                    .set_still_open(agent_id, session_id, end_open_siblings.clone());
            }
        }

        // #1218 P2 (#3): forward the DM-ended signal to the agent's web-chat
        // now that the FINAL run routing is known. The `dm_conversation_ended`
        // phase-clear SSE is emitted unconditionally (the C1 fix — the only
        // path that clears "Chatting with {peer}" on the web-chat). The
        // reloadable `dm_ended_notification` marker persists UNLESS the marker
        // target (`find_user_facing_session`) is itself one of the run targets
        // — i.e. unless the notification run is already the visible
        // notification in that same chat. When #1205 episode routing reroutes
        // the run to a job session, the web-chat is not a run target, so the
        // marker persists.
        if let Some((from_name, reason_str, detail, dm_context)) = dm_ended_webchat {
            let run_target_ids: Vec<SessionId> = run_targets.iter().map(|t| t.session_id).collect();
            notify_dm_ended_to_webchat(
                &state,
                agent_id,
                &from_name,
                &reason_str,
                detail.as_deref(),
                &dm_context,
                &run_target_ids,
            )
            .await;
        }

        // #1300: an interrupted end that produced no run leaves the AGENT's
        // copy on the session the run would have used. Written after the
        // web-chat forward above so that, on the routings where both land in
        // the same chat, the operator's banner reads first and this record
        // reads as its follow-up rather than the other way round. Queued, not
        // written in place: the target may be mid-tool (see
        // `queue_interrupted_end_marker`).
        if let Some(record) = interrupted_end {
            queue_interrupted_end_marker(&state, agent_id, record).await;
        }

        // DM-chain PR-D: the held ends this trigger released on its own run
        // (an interrupted or job-routed last sibling; folded toward that
        // sibling's peer), queued after any #1300 record. Fold and label:
        // `held_release_target`.
        if let Some((target, label, report)) = held_release {
            enqueue_triggered_run(
                &state,
                agent_id,
                target.session_id,
                report,
                target.context_id,
                label,
                false,
                target.job_id,
                target.dm_ended_peer,
            )
            .await;
        }

        for target in run_targets {
            info!(
                session_id = %target.session_id.0,
                agent_id = %agent_id.0,
                source = %source_label,
                "RunTrigger -> creating run"
            );

            // The #1207 episode `note_run` stamp happens inside
            // `enqueue_triggered_run`, right after the run is inserted.
            //
            // #1299: the fold travels ON the target, not beside it. Every run
            // the plan produces carries the peer it may not message, so the
            // trigger's own target and each job-episode continuation cannot
            // diverge here — there is no separate variable to forget.
            enqueue_triggered_run(
                &state,
                agent_id,
                target.session_id,
                input.clone(),
                target.context_id,
                source_label.clone(),
                is_peer,
                target.job_id,
                target.dm_ended_peer,
            )
            .await;
        }

        // Forward a lightweight "DM activity started" event to the agent's
        // webchat session so the status bar can show "Chatting with {peer}".
        // This mirrors the `notify_dm_ended_to_webchat` pattern (#651).
        if let Some(peer_name) = dm_peer_name {
            notify_dm_started_to_webchat(&state, agent_id, &peer_name, &context_id).await;
        }
    }
}

// ---------------------------------------------------------------------------
// DM event loop (live message SSE forwarding, #632)
// ---------------------------------------------------------------------------

/// Receives [`alms_coordinator::message_bus::DmEvent`] notifications from the `MessageBus` and emits
/// `dm_message` SSE events to any web UI client watching the DM session.
///
/// Without this loop, DM messages are invisible during live viewing and only
/// appear on page reload. See #632 bugs 1 and 4.
pub(crate) async fn dm_event_loop(
    mut rx: tokio::sync::mpsc::Receiver<alms_coordinator::message_bus::DmEvent>,
    state: AppState,
) {
    while let Some(event) = rx.recv().await {
        debug!(
            session_id = %event.session_id.0,
            from = %event.from_agent,
            "DmEvent -> emitting dm_message SSE"
        );

        // Use a dummy RunId since dm_message is a session-level event not
        // tied to a specific run.
        let dummy_run_id = alms_core::RunId::new();
        state
            .run_manager
            .send_session_event(
                event.session_id,
                dummy_run_id,
                SseEventData::dm_message(
                    event.session_id,
                    &event.from_agent,
                    &event.from_agent_id.0.to_string(),
                    &event.message,
                    event.ts,
                ),
            )
            .await;
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
// Reroute-prevention tests have been consolidated into integration_tests.rs.
// See `notification_stays_on_invisible_session_when_no_source` and siblings.

#[cfg(test)]
mod tests {
    use super::*;
    use alms_coordinator::message_bus::{MessageSource, RunTrigger};
    use alms_tools::message_sender::ConversationEndReason;

    /// The note sentences that mention the actions list name it by the
    /// heading `format_own_dm_actions` actually writes.
    #[test]
    fn own_record_sentences_name_the_actions_heading() {
        let name = super::super::dm_own_actions::OWN_ACTIONS_HEADING.trim_end_matches(':');
        for sentence in [OWN_RECORD_ACTIONS, OWN_RECORD_BOTH] {
            assert!(sentence.contains(&format!("\"{name}\"")), "{sentence}");
        }
        assert!(!OWN_RECORD_LINES.contains(name), "{OWN_RECORD_LINES}");
        for placeholder in ["{own_record}", "{missing_actions}", "{peer}"] {
            assert!(
                DM_ENDED_OWN_TURNS_NOTE.contains(placeholder),
                "{placeholder} in the note template"
            );
        }
    }

    fn dm_message(minute: u32, metadata: serde_json::Value) -> alms_session::Message {
        use chrono::TimeZone;
        alms_session::Message {
            id: uuid::Uuid::new_v4().to_string(),
            role: alms_session::Role::User,
            content: alms_session::Content::Text("text".into()),
            timestamp: alms_core::Timestamp(
                Utc.with_ymd_and_hms(2026, 12, 1, 10, minute, 0).unwrap(),
            ),
            metadata: Some(metadata),
        }
    }

    /// The current conversation starts at the last end marker before the
    /// session's last message: this end's own marker (written before the
    /// trigger) is after it, earlier ends are before it.
    #[test]
    fn current_conversation_start_is_the_previous_end() {
        use chrono::TimeZone;
        let msg = |minute| {
            dm_message(
                minute,
                serde_json::json!({"from_agent": "a", "message_type": "dm"}),
            )
        };
        let end = |minute| {
            let mut m = dm_message(minute, serde_json::json!({"message_type": "dm_ended"}));
            m.content = alms_session::Content::Text(String::new());
            m
        };
        let at = |minute| Some(Utc.with_ymd_and_hms(2026, 12, 1, 10, minute, 0).unwrap());

        assert_eq!(current_conversation_start(&[]), None);
        assert_eq!(current_conversation_start(&[msg(0), msg(1), end(2)]), None);
        assert_eq!(
            current_conversation_start(&[msg(0), end(1), msg(2), msg(3), end(4)]),
            at(1)
        );
        assert_eq!(
            current_conversation_start(&[msg(0), end(1), msg(2), end(3), msg(4), end(5)]),
            at(3)
        );
        // A trigger handled before its marker lands (or a test that injects
        // one) still bounds by the previous end.
        assert_eq!(current_conversation_start(&[msg(0), end(1), msg(2)]), at(1));
    }

    /// `until` cuts call rows only: a call inside the window keeps its
    /// result even when the result row is stamped after `until`, and a call
    /// after `until` is dropped with its result never shown.
    #[test]
    fn window_bound_cuts_calls_not_their_results() {
        use alms_core::{ToolCallRecord, ToolCallRole};
        use chrono::TimeZone;
        let at = |minute| Utc.with_ymd_and_hms(2026, 12, 1, 10, minute, 0).unwrap();
        let row = |role, id: &str, minute, params: Option<&str>, result: Option<&str>| {
            alms_session::SessionToolCall {
                run_id: alms_core::RunId::new(),
                record: ToolCallRecord {
                    seq: 0,
                    role,
                    tool_name: Some("send_message".into()),
                    tool_id: Some(id.into()),
                    tool_invocation_id: Some(id.into()),
                    params: params.map(str::to_string),
                    result: result.map(str::to_string),
                    timestamp: at(minute),
                    from_agent: Some("lead".into()),
                },
            }
        };
        let mut records = vec![
            row(
                ToolCallRole::Assistant,
                "old",
                0,
                Some(r#"{"to":"x","message":"before"}"#),
                None,
            ),
            row(
                ToolCallRole::Assistant,
                "in",
                2,
                Some(r#"{"to":"coder","message":"fix"}"#),
                None,
            ),
            // Its result lands after the end marker at 10:03.
            row(
                ToolCallRole::Tool,
                "in",
                4,
                None,
                Some(r#"{"error":"Agent 'coder' is busy."}"#),
            ),
            row(
                ToolCallRole::Assistant,
                "next",
                5,
                Some(r#"{"to":"y","message":"after"}"#),
                None,
            ),
        ];
        retain_in_window(&mut records, Some(at(1)), Some(at(3)));
        let block = super::super::dm_own_actions::format_own_dm_actions(
            &records,
            "lead",
            DM_OWN_ACTIONS_MAX_CHARS,
        );
        assert!(
            block.contains("sent to \"coder\": \"fix\" (not delivered: Agent 'coder' is busy.)"),
            "the call in the window keeps its late result: {block}"
        );
        assert!(
            !block.contains("before") && !block.contains("after"),
            "{block}"
        );
    }

    // -- #1299: which peer the post-end turn may not message -------------
    //
    // `from_name` names the ENDER on the peer notification and the PEER on
    // the ender's own self-notification. Reading it as "the ender" in both
    // would fold the wrong agent on the #556 / #1215 path: the recipient's
    // own name (a no-op fold, leaving the loop open) instead of the peer's.
    // These two rows pin the pair of readings against each other.

    /// A `ConversationEnded` source with the given interruption.
    fn ended(from_name: &str, interrupted: bool) -> MessageSource {
        MessageSource::ConversationEnded {
            from_agent: AgentId::new(),
            from_name: from_name.to_string(),
            reason: if interrupted {
                ConversationEndReason::UserCancelled
            } else {
                ConversationEndReason::Ignored
            },
            self_notification: false,
            source_session_id: None,
            open_sibling_dms: Vec::new(),
            ended_marker: None,
        }
    }

    /// A `ConversationEnded` source carrying an explicit reason.
    fn ended_because(from_name: &str, reason: ConversationEndReason) -> MessageSource {
        MessageSource::ConversationEnded {
            from_agent: AgentId::new(),
            from_name: from_name.to_string(),
            reason,
            self_notification: false,
            source_session_id: None,
            open_sibling_dms: Vec::new(),
            ended_marker: None,
        }
    }

    /// **Every** `ConversationEndReason`, with `Errored` at both settings of
    /// `interrupted` — the set the #1300 claim ranges over.
    ///
    /// Derived rather than picked: the `match` is exhaustive and returns
    /// nothing, so it exists only to fail compilation when a variant is added
    /// to the enum, which is the signal to extend the list above it. The two
    /// polarity assertions then keep the list from degenerating into an
    /// all-interrupted or all-completed set, which would let a row that
    /// asserts "every X" pass while covering only one answer.
    fn all_end_reasons() -> Vec<ConversationEndReason> {
        let all = vec![
            ConversationEndReason::Ignored,
            ConversationEndReason::DepthExceeded,
            ConversationEndReason::UserCancelled,
            ConversationEndReason::Errored {
                message: "429 rate limited".to_string(),
                interrupted: true,
            },
            ConversationEndReason::Errored {
                message: "no deliverable reply".to_string(),
                interrupted: false,
            },
        ];
        for reason in &all {
            match reason {
                ConversationEndReason::Ignored
                | ConversationEndReason::DepthExceeded
                | ConversationEndReason::UserCancelled
                | ConversationEndReason::Errored { .. } => {}
            }
        }
        assert!(
            all.iter().any(ConversationEndReason::is_interrupted),
            "the set must contain interrupted ends"
        );
        assert!(
            all.iter().any(|r| !r.is_interrupted()),
            "and completed ends, or the complement rows below are vacuous"
        );
        all
    }

    fn job_route(job_id: JobId) -> super::super::job_episode::ContinuationRoute {
        super::super::job_episode::ContinuationRoute {
            job_id,
            job_session_id: SessionId::new(),
            context_id: format!("job_{}", job_id.0),
        }
    }

    #[test]
    fn dm_ended_peer_is_the_ender_on_the_peer_notification() {
        let peer_notification = MessageSource::ConversationEnded {
            from_agent: AgentId::new(),
            from_name: "alice".to_string(),
            reason: ConversationEndReason::Ignored,
            // alice ended it; the recipient of this trigger is bob.
            self_notification: false,
            source_session_id: None,
            open_sibling_dms: Vec::new(),
            ended_marker: None,
        };
        assert_eq!(
            dm_ended_peer_for_source(&peer_notification).as_deref(),
            Some("alice"),
            "bob's post-end turn must not be able to message alice back"
        );
    }

    #[test]
    fn dm_ended_peer_is_the_peer_on_the_ender_self_notification() {
        let self_notification = MessageSource::ConversationEnded {
            from_agent: AgentId::new(),
            from_name: "bob".to_string(),
            // alice ended it and is the RECIPIENT here; from_name is the peer.
            self_notification: true,
            reason: ConversationEndReason::Ignored,
            source_session_id: None,
            open_sibling_dms: Vec::new(),
            ended_marker: None,
        };
        assert_eq!(
            dm_ended_peer_for_source(&self_notification).as_deref(),
            Some("bob"),
            "the ender's own turn must not be able to re-open with the peer \
             it just stopped talking to (#556 / #1215)"
        );
    }

    #[test]
    fn non_dm_end_triggers_fold_nothing() {
        assert_eq!(
            dm_ended_peer_for_source(&MessageSource::Agent {
                from_agent: AgentId::new(),
                from_name: "alice".to_string(),
            }),
            None,
            "a live DM turn folds on its own `is_peer_message` arm"
        );
        assert_eq!(
            dm_ended_peer_for_source(&MessageSource::SubagentCompletion),
            None
        );
    }

    // -- #1299 / #1258 / #1198: the run plan ------------------------------
    //
    // These rows pin what `run_trigger_loop` actually hands to
    // `enqueue_triggered_run`: the routing precedence AND the fold that
    // rides on each target. Before the plan function existed, the peer was
    // a separate local applied at the call site, and substituting `None`
    // there disarmed the fold with every test still green.

    #[test]
    fn plan_stamps_the_ended_peer_on_the_triggers_own_target() {
        let session_id = SessionId::new();
        let plan = plan_without_holds(
            &ended("alice", false),
            session_id,
            "notifications:bob",
            Vec::new(),
            AgentId::new(),
            "notification:dm_ended:alice",
        );
        assert_eq!(plan.targets.len(), 1);
        assert_eq!(plan.targets[0].session_id, session_id);
        assert_eq!(plan.targets[0].context_id, "notifications:bob");
        assert_eq!(plan.targets[0].job_id, None);
        assert_eq!(
            plan.targets[0].dm_ended_peer.as_deref(),
            Some("alice"),
            "the post-end turn must be handed the peer it may not message"
        );
        assert_eq!(
            plan.interrupted_end, None,
            "#1300: an end that gets its run is told by the run's input"
        );
    }

    /// The arm that made #1299 worth fixing.
    ///
    /// A resolved job episode reroutes the continuation onto the `job_*`
    /// session — a context that names no peer — and this row proves the plan
    /// *delivers* the peer there, not merely that the fold would honour one
    /// if given it. Without this the job arm's coverage stopped at
    /// necessity: the gateway fold test hands `Some("alice")` in directly.
    #[test]
    fn plan_carries_the_ended_peer_onto_every_job_episode_continuation() {
        let routes = vec![job_route(JobId::new()), job_route(JobId::new())];
        let job_sessions: Vec<SessionId> = routes.iter().map(|r| r.job_session_id).collect();

        let plan = plan_without_holds(
            &ended("alice", false),
            SessionId::new(),
            "notifications:bob",
            routes,
            AgentId::new(),
            "notification:dm_ended:alice",
        );

        assert_eq!(
            plan.targets.len(),
            2,
            "#1205: one continuation per resolved episode"
        );
        for (target, job_session) in plan.targets.iter().zip(job_sessions) {
            assert_eq!(
                target.session_id, job_session,
                "#1198: the continuation is pinned to its own job session"
            );
            assert!(target.job_id.is_some());
            assert_eq!(
                target.dm_ended_peer.as_deref(),
                Some("alice"),
                "a job continuation of an ended DM re-opens with nobody \
                 watching — it must be folded like any other post-end turn"
            );
        }
    }

    /// The precedence, and the reason the job arm needs the fold most: an
    /// interrupted end suppresses the trigger's own target but NOT a job
    /// continuation, so the folded job run can be the only run an end
    /// produces.
    #[test]
    fn plan_suppresses_only_the_triggers_own_target_when_the_end_was_interrupted() {
        let interrupted = ended("alice", true);

        assert!(
            plan_without_holds(
                &interrupted,
                SessionId::new(),
                "web-chat-bob",
                Vec::new(),
                AgentId::new(),
                "notification:dm_ended:alice",
            )
            .targets
            .is_empty(),
            "#1258: an interrupted end puts no unrequested run on the \
             operator's session"
        );

        let surviving = plan_without_holds(
            &interrupted,
            SessionId::new(),
            "web-chat-bob",
            vec![job_route(JobId::new())],
            AgentId::new(),
            "notification:dm_ended:alice",
        );
        assert_eq!(
            surviving.targets.len(),
            1,
            "the episode override still wins — dropping it would stall the \
             job until its deadline"
        );
        assert_eq!(
            surviving.targets[0].dm_ended_peer.as_deref(),
            Some("alice"),
            "the one run an interrupted end still produces must be folded"
        );
    }

    #[test]
    fn plan_folds_nothing_for_non_dm_end_sources() {
        let peer_dm = plan_without_holds(
            &MessageSource::Agent {
                from_agent: AgentId::new(),
                from_name: "alice".to_string(),
            },
            SessionId::new(),
            "dm:alice:bob",
            Vec::new(),
            AgentId::new(),
            "peer:alice",
        );
        assert_eq!(peer_dm.targets.len(), 1);
        assert_eq!(
            peer_dm.targets[0].dm_ended_peer, None,
            "a live DM turn folds on its own `is_peer_message` arm"
        );

        let subagent = plan_without_holds(
            &MessageSource::SubagentCompletion,
            SessionId::new(),
            "web-chat-bob",
            Vec::new(),
            AgentId::new(),
            "subagent",
        );
        assert_eq!(subagent.targets.len(), 1);
        assert_eq!(subagent.targets[0].dm_ended_peer, None);

        // #1300 complement over the OTHER axis the plan matches on. Both
        // non-end sources produce a run, so neither may also produce the
        // record that stands in for a missing one.
        assert_eq!(peer_dm.interrupted_end, None);
        assert_eq!(subagent.interrupted_end, None);
    }

    // -- #1300: the record an interrupted end leaves instead of a run ----

    /// The claim is "every interrupted end that starts no run leaves a
    /// record, and nothing else does" — so this ranges over every
    /// `ConversationEndReason`, not over the two the #1299 rows happened to
    /// need, and it carries its own complement: the completed reasons in the
    /// same loop must produce a run and no record.
    ///
    /// The expectation is computed from `reason.is_interrupted()` rather than
    /// listed, so flipping the plan's predicate flips the expected answer for
    /// every row at once and cannot be absorbed by one hard-coded entry.
    #[test]
    fn plan_records_exactly_the_interrupted_ends_and_nothing_else() {
        for reason in all_end_reasons() {
            let trigger_session = SessionId::new();
            let plan = plan_without_holds(
                &ended_because("alice", reason.clone()),
                trigger_session,
                "web-chat-bob",
                Vec::new(),
                AgentId::new(),
                "notification:dm_ended:alice",
            );

            if reason.is_interrupted() {
                let record = plan
                    .interrupted_end
                    .as_ref()
                    .unwrap_or_else(|| panic!("{reason:?} starts no run — it must leave a record"));
                assert_eq!(
                    record.session_id, trigger_session,
                    "the record belongs on the session whose run was suppressed, \
                     not on some separately-resolved chat"
                );
                assert_eq!(
                    record.peer_name, "alice",
                    "`from_name` names the other party on both trigger shapes"
                );
                assert_eq!(record.reason, reason, "the cause travels with the record");
                assert_eq!(
                    record.context_id, "web-chat-bob",
                    "the context id travels too — without it the record cannot \
                     create a target session that does not exist yet (#1300 C1)"
                );
                assert!(
                    plan.targets.is_empty(),
                    "#1258 stays fixed: {reason:?} still starts no run"
                );
            } else {
                assert_eq!(
                    plan.interrupted_end, None,
                    "{reason:?} completed — its run's input already states the outcome, \
                     so a record would be a second copy"
                );
                assert_eq!(plan.targets.len(), 1, "{reason:?} still gets its run");
            }
        }
    }

    /// The job-episode arm, over the same full set.
    ///
    /// An end can be interrupted AND still produce a run: the #1198 / #1205
    /// override is evaluated first, so a resolved episode continues on the
    /// job session. Those runs are handed
    /// `format_dm_ended_notification`'s prose, which states the cancellation
    /// or the failure, so the record must NOT also fire — this is the row
    /// that fails if #1300 is implemented as "interrupted ⇒ marker" instead
    /// of "no run ⇒ marker".
    #[test]
    fn plan_records_nothing_when_a_job_episode_still_produces_a_run() {
        for reason in all_end_reasons() {
            let plan = plan_without_holds(
                &ended_because("alice", reason.clone()),
                SessionId::new(),
                "web-chat-bob",
                vec![job_route(JobId::new())],
                AgentId::new(),
                "notification:dm_ended:alice",
            );
            assert_eq!(plan.targets.len(), 1, "{reason:?}: the episode still runs");
            assert_eq!(
                plan.interrupted_end, None,
                "{reason:?}: the continuation's input already carries the reason"
            );
        }
    }

    /// The partition the [`TriggerPlan`] type exists to make assertable:
    /// runs XOR record, for every reason and both episode states.
    #[test]
    fn plan_never_produces_both_a_run_and_a_record_nor_neither() {
        // Exactly one of runs, a record, or a hold — over every reason,
        // episode routing, hold state, sibling list, routing to the
        // recipient's own source or not, and target kind, through the real
        // `plan_triggered_runs`.
        let mut holds_seen = 0;
        for reason in all_end_reasons() {
            for with_route in [false, true] {
                for group_waiting in [false, true] {
                    for reader_known in [false, true] {
                        for siblings in [&[][..], &["coder"][..]] {
                            for own_source in [false, true] {
                                for context in ["web-chat-bob", "telegram_1", "notifications:bob"] {
                                    let target = SessionId::new();
                                    let source_session =
                                        if own_source { target } else { SessionId::new() };
                                    let routes = if with_route {
                                        vec![job_route(JobId::new())]
                                    } else {
                                        Vec::new()
                                    };
                                    let plan = plan_triggered_runs(
                                        &sibling_end(reason.clone(), source_session, siblings),
                                        target,
                                        context,
                                        routes,
                                        AgentId::new(),
                                        "notification:dm_ended:reviewer",
                                        HoldInputs {
                                            group_waiting,
                                            reader_known,
                                        },
                                    );
                                    let outcomes = [
                                        !plan.targets.is_empty(),
                                        plan.interrupted_end.is_some(),
                                        plan.held == HeldEndsPlan::Hold,
                                    ];
                                    assert_eq!(
                                        outcomes.iter().filter(|o| **o).count(),
                                        1,
                                        "{reason:?} route={with_route} waiting={group_waiting} \
                                         reader={reader_known} {siblings:?} own={own_source} \
                                         {context}: exactly one outcome, got {plan:?}"
                                    );
                                    holds_seen += usize::from(outcomes[2]);
                                }
                            }
                        }
                    }
                }
            }
        }
        assert!(holds_seen > 0, "the grid must reach the hold arm");
    }

    // -- DM-chain PR-D: holding an end until its sibling DMs end ----------

    /// An end routed to `session` (the recipient's own source, on
    /// `context`) that reports `siblings` still open.
    fn sibling_end(
        reason: ConversationEndReason,
        session: SessionId,
        siblings: &[&str],
    ) -> MessageSource {
        MessageSource::ConversationEnded {
            from_agent: AgentId::new(),
            from_name: "reviewer".to_string(),
            reason,
            self_notification: true,
            source_session_id: Some(session),
            open_sibling_dms: siblings.iter().map(|s| s.to_string()).collect(),
            ended_marker: None,
        }
    }

    fn holds(group_waiting: bool) -> HoldInputs {
        HoldInputs {
            group_waiting,
            reader_known: true,
        }
    }

    fn plan_with(
        source: &MessageSource,
        session: SessionId,
        context: &str,
        routes: Vec<super::super::job_episode::ContinuationRoute>,
        holds: HoldInputs,
    ) -> TriggerPlan {
        plan_triggered_runs(
            source,
            session,
            context,
            routes,
            AgentId::new(),
            "notification:dm_ended:reviewer",
            holds,
        )
    }

    #[test]
    fn plan_holds_completed_end_with_open_siblings_on_user_facing_origin() {
        let reasons = all_end_reasons();
        let completed = reasons.iter().filter(|r| !r.is_interrupted());
        for reason in completed {
            for context in ["web-chat-lead", "telegram_42"] {
                for waiting in [false, true] {
                    let chat = SessionId::new();
                    let plan = plan_with(
                        &sibling_end(reason.clone(), chat, &["coder"]),
                        chat,
                        context,
                        Vec::new(),
                        holds(waiting),
                    );
                    assert_eq!(
                        plan,
                        TriggerPlan {
                            targets: Vec::new(),
                            interrupted_end: None,
                            held: HeldEndsPlan::Hold,
                        },
                        "{reason:?} on {context} (group waiting: {waiting})"
                    );
                }
            }
        }

        // No sibling open: run, combining held ends when there are any.
        let chat = SessionId::new();
        for (waiting, held) in [
            (false, HeldEndsPlan::Untouched),
            (true, HeldEndsPlan::Combine),
        ] {
            let plan = plan_with(
                &sibling_end(ConversationEndReason::Ignored, chat, &[]),
                chat,
                "web-chat-lead",
                Vec::new(),
                holds(waiting),
            );
            assert_eq!(plan.held, held);
            assert_eq!(plan.targets.len(), 1);
            assert_eq!(plan.targets[0].session_id, chat);
            assert_eq!(
                plan.targets[0].dm_ended_peer.as_deref(),
                Some("reviewer"),
                "the combined run folds the releasing end's peer (#1299)"
            );
        }

        // An unknown recipient cannot be rendered later: never held.
        let plan = plan_with(
            &sibling_end(ConversationEndReason::Ignored, chat, &["coder"]),
            chat,
            "web-chat-lead",
            Vec::new(),
            HoldInputs {
                group_waiting: false,
                reader_known: false,
            },
        );
        assert_eq!(plan.held, HeldEndsPlan::Untouched);
        assert_eq!(plan.targets.len(), 1);
    }

    #[test]
    fn plan_never_holds_on_notifications_or_job_targets() {
        for context in ["notifications:lead", "job_123"] {
            let session = SessionId::new();
            let plan = plan_with(
                &sibling_end(ConversationEndReason::Ignored, session, &["coder"]),
                session,
                context,
                Vec::new(),
                holds(false),
            );
            assert_eq!(plan.held, HeldEndsPlan::Untouched, "{context}");
            assert_eq!(plan.targets.len(), 1, "{context}: the end runs as before");
        }
        // A user-facing target that is not the recipient's own source (the
        // bus fell back elsewhere): not held either.
        let plan = plan_with(
            &sibling_end(ConversationEndReason::Ignored, SessionId::new(), &["coder"]),
            SessionId::new(),
            "web-chat-lead",
            Vec::new(),
            holds(false),
        );
        assert_eq!(plan.held, HeldEndsPlan::Untouched);
        assert_eq!(plan.targets.len(), 1);
        // Non-DM sources never hold or combine, even with a group waiting.
        for source in [
            MessageSource::SubagentCompletion,
            MessageSource::Agent {
                from_agent: AgentId::new(),
                from_name: "reviewer".to_string(),
            },
        ] {
            let plan = plan_with(
                &source,
                SessionId::new(),
                "web-chat-lead",
                Vec::new(),
                holds(true),
            );
            assert_eq!(plan.held, HeldEndsPlan::Untouched, "{source:?}");
        }
    }

    #[test]
    fn plan_episode_route_beats_hold() {
        let chat = SessionId::new();
        let job = JobId::new();
        // The end itself always goes to the job, never held or combined. Held
        // ends on the chat do not wait on it: refreshed while siblings
        // remain, released when it was the last.
        for (siblings, waiting, held) in [
            (&["coder"][..], false, HeldEndsPlan::Untouched),
            (&["coder"][..], true, HeldEndsPlan::RefreshStillOpen),
            (&[][..], false, HeldEndsPlan::Untouched),
            (&[][..], true, HeldEndsPlan::ReleaseRoutedElsewhere),
        ] {
            let plan = plan_with(
                &sibling_end(ConversationEndReason::Ignored, chat, siblings),
                chat,
                "web-chat-lead",
                vec![job_route(job)],
                holds(waiting),
            );
            assert_eq!(plan.held, held, "{siblings:?} waiting={waiting}");
            assert_eq!(plan.targets.len(), 1);
            assert_eq!(plan.targets[0].job_id, Some(job));
            assert!(plan.interrupted_end.is_none());
        }
    }

    /// Releases a group on its own: a deadline release folds no peer; a
    /// cut-short or job-routed release folds the peer whose end released it
    /// (`Some(peer)` at both call sites). Labels as documented in
    /// docs/api.md.
    #[test]
    fn held_release_target_folds_and_labels() {
        use super::super::dm_holds::{HeldDmEnds, HeldEnd};
        let holds = HeldDmEnds::default();
        let (lead, chat) = (AgentId::new(), SessionId::new());
        for (peer, minute) in [("tester", 5), ("reviewer", 9), ("auditor", 2)] {
            holds.hold(
                lead,
                chat,
                "web-chat-lead",
                HeldEnd {
                    peer_name: peer.to_string(),
                    reason: ConversationEndReason::Ignored,
                    self_notification: true,
                    dm_session_id: SessionId::deterministic_dm("lead", peer),
                    ended_marker: None,
                    ended_at: {
                        use chrono::TimeZone;
                        Utc.with_ymd_and_hms(2026, 12, 1, 10, minute, 0).unwrap()
                    },
                },
                vec!["coder".into()],
            );
        }
        let group = holds.take(lead, chat).unwrap();

        let (target, label) = held_release_target(&group, None);
        assert_eq!(target.session_id, chat);
        assert_eq!(target.context_id, "web-chat-lead");
        assert_eq!(target.job_id, None);
        assert_eq!(
            target.dm_ended_peer, None,
            "a deadline release folds no peer"
        );
        assert_eq!(
            label, "notification:dm_ended:reviewer",
            "most recently held"
        );

        let (target, label) = held_release_target(&group, Some("coder"));
        assert_eq!(target.dm_ended_peer.as_deref(), Some("coder"));
        assert_eq!(label, "notification:dm_ended:coder");
    }

    #[test]
    fn plan_interrupted_end_with_open_siblings_records_marker_not_hold() {
        let reasons = all_end_reasons();
        let interrupted = reasons.iter().filter(|r| r.is_interrupted());
        for reason in interrupted {
            let chat = SessionId::new();
            for (siblings, waiting, held) in [
                (&["coder"][..], false, HeldEndsPlan::Untouched),
                (&["coder"][..], true, HeldEndsPlan::RefreshStillOpen),
                (&[][..], false, HeldEndsPlan::Untouched),
                (&[][..], true, HeldEndsPlan::ReleaseCutShort),
            ] {
                let plan = plan_with(
                    &sibling_end(reason.clone(), chat, siblings),
                    chat,
                    "web-chat-lead",
                    Vec::new(),
                    holds(waiting),
                );
                assert!(plan.targets.is_empty(), "{reason:?}: no run (#1258)");
                assert_eq!(
                    plan.interrupted_end.as_ref().map(|r| r.session_id),
                    Some(chat),
                    "{reason:?}: the #1300 record stays"
                );
                assert_eq!(plan.held, held, "{reason:?} {siblings:?} {waiting}");
            }
        }
    }

    /// The marker text is the entire payload — `session_msg_to_llm` rewrites
    /// an error marker as `[Error] {content}` and never reads its metadata —
    /// so each thing the agent needs is pinned here.
    #[test]
    fn interrupted_end_marker_text_names_the_peer_the_cause_and_the_remedy() {
        let cancelled =
            format_interrupted_end_marker("alice", &ConversationEndReason::UserCancelled);
        // The naming is asserted at the sentence that OPENS the record, not
        // by a bare `contains("alice")` — that one is satisfied by the
        // `read_messages` pointer alone, so hard-coding the opening clause to
        // a fixed word would slip through it.
        assert!(
            cancelled.contains("conversation with agent \"alice\""),
            "{cancelled}"
        );
        assert!(cancelled.contains("cancelled by the user"), "{cancelled}");
        assert!(
            cancelled.contains("No reply is coming"),
            "the agent must not be left waiting for a reply that cannot arrive: {cancelled}"
        );
        assert!(
            cancelled.contains("read_messages(from: \"alice\")"),
            "the transcript is not inlined, so the pointer to it has to be exact: {cancelled}"
        );

        let failed = format_interrupted_end_marker(
            "alice",
            &ConversationEndReason::Errored {
                message: "LLM authentication error".to_string(),
                interrupted: true,
            },
        );
        assert!(
            failed.contains("LLM authentication error"),
            "the sanitised, bounded detail is the only clue to WHY: {failed}"
        );

        // Complement: the two texts differ, so a row asserting one of them is
        // not silently satisfied by a constant string.
        assert_ne!(cancelled, failed);
    }

    /// Three separate mechanisms hide every other record of an interrupted
    /// end; this walks the real persisted marker through the real
    /// `ContextBuilder` and asserts it comes out the other side.
    ///
    /// The leading user message is load-bearing for the POSITIVE assertion:
    /// `strip_mid_history_system_markers` carves out a LEADING system prefix,
    /// so a record at index 0 would survive for a reason unrelated to
    /// `kind: "error"`.
    ///
    /// It is not what makes the negative control meaningful, and an earlier
    /// version of this comment claimed it was. The control never reaches the
    /// strip at all: `is_stripped_display_marker` excludes display markers at
    /// *selection* time (`strategies.rs`, #1201), so they never enter the
    /// assembled window. The control therefore cannot pass vacuously — it
    /// would fail loudly — and what it pins is the selection filter rather
    /// than the strip.
    #[tokio::test]
    async fn interrupted_end_marker_survives_into_the_llm_context() {
        use alms_core::config::ContextConfig;
        use alms_runtime::context::ContextBuilder;

        let (state, _token) = build_notification_state();
        let agent_id = AgentId::new();
        let session = state
            .session_manager
            .get_or_create(agent_id, "web-chat-bob");

        state
            .session_manager
            .append_message(
                session.id,
                alms_session::Message {
                    id: uuid::Uuid::new_v4().to_string(),
                    role: alms_session::Role::User,
                    content: alms_session::Content::Text("go talk to alice".into()),
                    timestamp: alms_core::Timestamp::now(),
                    metadata: None,
                },
            )
            .unwrap();

        persist_interrupted_end_marker(
            &state,
            agent_id,
            &InterruptedEndRecord {
                session_id: session.id,
                peer_name: "alice".to_string(),
                reason: ConversationEndReason::UserCancelled,
                context_id: "web-chat-bob".to_string(),
            },
        );

        // The operator's copy of the same event, written exactly as
        // `notify_dm_ended_to_webchat` writes it. It is the negative control:
        // if BOTH shapes reached the LLM, the row below would prove nothing
        // about `persist_error_marker`.
        crate::runs::markers::persist_lifecycle_marker(
            &state.session_manager,
            session.id,
            "dm_ended_notification",
            "[DM conversation ended] Conversation with alice ended (cancelled by user)."
                .to_string(),
            serde_json::json!({"peer": "alice", "reason": "user_cancelled"}),
        );

        let history = state.session_manager.get_history(session.id).unwrap();
        assert_eq!(
            history.len(),
            3,
            "one input plus both markers are persisted"
        );

        // Filter 3 (`dm_filter::is_synthetic_marker`, which hides the bus's
        // `dm_ended` row from `read_messages` / `read_session`): the record
        // does NOT beat this one, deliberately — it is not DM content and
        // must not leak into a peer's transcript. Its route to the agent is
        // the context build below, not the read tools.
        let marker = &history[1];
        assert!(alms_tools::dm_filter::is_synthetic_marker(marker));

        let messages = ContextBuilder::new(ContextConfig {
            strategy: "truncate".into(),
            max_input_tokens: 32000,
            summary_model: None,
            ..Default::default()
        })
        .build("You are bob.", &history, "what happened with alice?", None);

        // Filters 1 and 2 (`strip_mid_history_system_markers`, and the
        // history strategies' `is_stripped_display_marker` skip): the record
        // arrives as a `user` message carrying its full text.
        let carrying: Vec<&alms_runtime::LlmMessage> = messages
            .iter()
            .filter(|m| {
                m.content
                    .as_deref()
                    .is_some_and(|c| c.contains("was cut short before it finished"))
            })
            .collect();
        assert_eq!(
            carrying.len(),
            1,
            "the interrupted-end record must reach the LLM, exactly once"
        );
        let surfaced = carrying[0];
        assert_eq!(
            surfaced.role, "user",
            "error markers are rewritten to `user` — a `system` here would be \
             stripped before the provider"
        );
        let text = surfaced.content.as_deref().unwrap();
        // `contains`, not `starts_with`: the canonical-shape pass merges
        // adjacent same-role messages, so the rewritten marker arrives glued
        // to the operator's own turns. The prefix is still what marks it as a
        // failure rather than as something the operator typed.
        assert!(text.contains("[Error] Your DM conversation"), "{text}");
        assert!(text.contains("read_messages(from: \"alice\")"), "{text}");

        // The negative control: same session, same event, same build — the
        // display-only marker does not reach the model. Swapping the call
        // above to `persist_lifecycle_marker` therefore fails the row above
        // rather than silently keeping the agent blind.
        assert!(
            !messages.iter().any(|m| m
                .content
                .as_deref()
                .is_some_and(|c| c.contains("[DM conversation ended]"))),
            "the display-only DM-ended marker must still be stripped pre-provider"
        );
    }

    /// Drive `run_trigger_loop` itself, so the wiring between the plan and
    /// `persist_error_marker` is covered and not just the two ends of it.
    ///
    /// Asserts both halves of #1300 at once, plus that #1258 is untouched:
    /// the interrupted end starts **no run** on the trigger's target, and
    /// leaves the record there instead. It also pins the split between the
    /// two copies — the operator's display-only `dm_ended_notification`
    /// lands on the user-facing chat, the agent's error marker on the
    /// notification session — which is why neither duplicates the other.
    #[tokio::test]
    async fn interrupted_end_leaves_its_record_where_the_run_would_have_gone() {
        let (state, shutdown_token) = build_notification_state();
        let agent_id = AgentId::new();

        // Deliberately NOT pre-created. `end_conversation` routes a
        // source-less peer (and a #1215 receiver-ends self-notification) to
        // exactly this deterministic id, and for an agent whose first DM this
        // is, no such session exists yet. `enqueue_triggered_run` creates it
        // on the run path; the record path has to do the same or it is
        // dropped by `append_message`'s `SessionNotFound` — silently, because
        // `persist_error_marker` swallows the error (#1300 C1).
        let notif_context = "notifications:bob".to_string();
        let notif_session_id = SessionId::deterministic(&notif_context);
        let web_session = state.session_manager.get_or_create(agent_id, "web");

        let (test_tx, test_rx) = mpsc::channel(8);
        test_tx
            .send(RunTrigger {
                agent_id,
                session_id: notif_session_id,
                input: "DM ended marker".to_string(),
                source: MessageSource::ConversationEnded {
                    from_agent: AgentId::new(),
                    from_name: "alice".to_string(),
                    reason: ConversationEndReason::UserCancelled,
                    self_notification: false,
                    source_session_id: None,
                    open_sibling_dms: Vec::new(),
                    ended_marker: None,
                },
                context_id: notif_context.clone(),
            })
            .await
            .unwrap();
        drop(test_tx);
        run_trigger_loop(test_rx, state.clone()).await;

        assert!(
            state
                .run_manager
                .list_by_session(notif_session_id, 10)
                .is_empty(),
            "#1258: an interrupted end must still start no run"
        );

        // The record is queued on the agent's queue, not written in place.
        let history = tokio::time::timeout(std::time::Duration::from_secs(5), async {
            loop {
                if let Ok(history) = state.session_manager.get_history(notif_session_id)
                    && !history.is_empty()
                {
                    return history;
                }
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("the queued interrupted-end record must land");
        assert_eq!(
            history.len(),
            1,
            "the record is the ONLY thing an interrupted end leaves on this \
             session: {history:?}"
        );
        let meta = history[0].metadata.as_ref().expect("marker has metadata");
        assert_eq!(
            meta["kind"], "error",
            "or it is stripped before the provider"
        );
        // The literal, not the constant: `assert_eq!(meta["type"],
        // INTERRUPTED_END_MARKER_TYPE)` compares the constant to itself and
        // moves with any redefinition of it.
        assert_eq!(meta["type"], "dm_end_interrupted");
        assert_ne!(
            meta["type"], "run_boundary",
            "sharing that type would put this record under the UI's run-divider \
             branch and inside #912's legacy-duplicate filter — pinned for real \
             by `interrupted_end_record_survives_the_legacy_run_boundary_sweep`"
        );
        assert_eq!(meta["peer"], "alice");
        assert_eq!(meta["reason"], "user_cancelled");
        assert!(
            history[0]
                .content
                .to_display_string()
                .contains("was cut short before it finished"),
            "{:?}",
            history[0].content
        );

        // The operator's copy went somewhere else, and stayed display-only.
        let web_history = state.session_manager.get_history(web_session.id).unwrap();
        let web_types: Vec<String> = web_history
            .iter()
            .filter_map(|m| m.metadata.as_ref()?.get("type")?.as_str().map(String::from))
            .collect();
        assert!(
            web_types.iter().any(|t| t == "dm_ended_notification"),
            "the web-chat still gets its banner marker: {web_types:?}"
        );
        assert!(
            !web_types.iter().any(|t| t == INTERRUPTED_END_MARKER_TYPE),
            "and not a second copy of the agent's record: {web_types:?}"
        );

        shutdown_token.cancel();
    }

    /// The `run_boundary` argument, pinned by its consequence rather than by
    /// a string comparison.
    ///
    /// `error_markers::filter_legacy_duplicate_run_boundary_markers` (#912)
    /// drops a `kind: "error"` marker whose `type` IS `run_boundary` when a
    /// runtime-layer `[Run failed: …]` / `[Run cancelled by user]` bubble sits
    /// next to it — and an interrupted end is *exactly* the situation that
    /// produces such a bubble, so the adjacency here is the realistic case,
    /// not a contrived one. Redefining `INTERRUPTED_END_MARKER_TYPE` to
    /// `"run_boundary"` makes this row fail; the metadata assertion elsewhere
    /// only compares the constant to itself and would not notice.
    #[tokio::test]
    async fn interrupted_end_record_survives_the_legacy_run_boundary_sweep() {
        use alms_core::config::ContextConfig;
        use alms_runtime::context::ContextBuilder;

        let (state, _token) = build_notification_state();
        let session = state
            .session_manager
            .get_or_create(AgentId::new(), "web-chat-bob");

        // The cancelled run's own bubble, written by the runtime layer.
        state
            .session_manager
            .append_message(
                session.id,
                alms_session::Message {
                    id: uuid::Uuid::new_v4().to_string(),
                    role: alms_session::Role::Assistant,
                    content: alms_session::Content::Text("[Run cancelled by user]".into()),
                    timestamp: alms_core::Timestamp::now(),
                    metadata: None,
                },
            )
            .unwrap();

        persist_interrupted_end_marker(
            &state,
            AgentId::new(),
            &InterruptedEndRecord {
                session_id: session.id,
                peer_name: "alice".to_string(),
                reason: ConversationEndReason::UserCancelled,
                context_id: "web-chat-bob".to_string(),
            },
        );

        let history = state.session_manager.get_history(session.id).unwrap();
        let messages = ContextBuilder::new(ContextConfig {
            strategy: "truncate".into(),
            max_input_tokens: 32000,
            summary_model: None,
            ..Default::default()
        })
        .build("You are bob.", &history, "what happened?", None);

        assert!(
            messages.iter().any(|m| m
                .content
                .as_deref()
                .is_some_and(|c| c.contains("was cut short before it finished"))),
            "the record must not be swept as a duplicate run boundary: {messages:?}"
        );
    }

    /// Run everything already queued for `agent_id`. A low-priority barrier runs
    /// after any interrupted-end record queued before it.
    async fn drain_agent_queue(state: &AppState, agent_id: AgentId) {
        let (drained_tx, drained_rx) = tokio::sync::oneshot::channel();
        state
            .agent_queue
            .reserve(agent_id)
            .await
            .expect("queue admission")
            .submit_low(Box::pin(async move {
                let _ = drained_tx.send(());
            }))
            .expect("queue dispatch");
        tokio::time::timeout(std::time::Duration::from_secs(10), drained_rx)
            .await
            .expect("the agent's queued work drains")
            .expect("the barrier runs");
    }

    /// Drive a `ConversationEnded` whose target session does not exist, and
    /// report whether writing the record created it.
    ///
    /// The two rows below differ only in the pair they pass, which is the
    /// point. The create-a-missing-target guard is a two-conjunct AND, and
    /// the single row this helper replaced falsified BOTH conjuncts at once
    /// (a random id with a `"web"` context) — so it kept passing when either
    /// conjunct was deleted. One row per conjunct, each falsifying exactly
    /// that one.
    async fn record_resurrected_target(context_id: &str, session_id: SessionId) -> bool {
        let (state, shutdown_token) = build_notification_state();
        let agent_id = AgentId::new();
        let (test_tx, test_rx) = mpsc::channel(8);
        test_tx
            .send(RunTrigger {
                agent_id,
                session_id,
                input: "DM ended marker".to_string(),
                source: MessageSource::ConversationEnded {
                    from_agent: AgentId::new(),
                    from_name: "alice".to_string(),
                    reason: ConversationEndReason::UserCancelled,
                    self_notification: false,
                    source_session_id: None,
                    open_sibling_dms: Vec::new(),
                    ended_marker: None,
                },
                context_id: context_id.to_string(),
            })
            .await
            .unwrap();
        drop(test_tx);
        run_trigger_loop(test_rx, state.clone()).await;
        // The guard runs inside the queued record, so wait for it to have run.
        drain_agent_queue(&state, agent_id).await;
        let created = state.session_manager.get(session_id).is_ok();
        shutdown_token.cancel();
        created
    }

    /// Conjunct 1 — the context is not a notification fallback.
    ///
    /// The id IS canonical for its context here, so `starts_with(
    /// "notifications:")` is the only thing separating this from a create.
    /// A deleted web-chat has to stay deleted: `get_or_create_with_id` stamps
    /// `last_activity = now` and `find_user_facing_session` takes the most
    /// recent non-internal session, so resurrecting one would silently make
    /// it the destination for that agent's future DM-ended banners.
    #[tokio::test]
    async fn a_deleted_web_chat_target_is_not_resurrected_by_the_record() {
        assert!(
            !record_resurrected_target("web", SessionId::deterministic("web")).await,
            "a record must not resurrect a session the run path would have \
             declined to write to"
        );
    }

    /// Conjunct 2 — a notification context paired with a NON-canonical id.
    ///
    /// Reachable rather than theoretical: when the peer's source session was
    /// deleted mid-DM, `end_conversation` keeps the stale `source_sid` as the
    /// target and falls the context back to `notifications:{peer}` — this
    /// exact pair. Creating it would register the stale id under the
    /// canonical `(agent_id, "notifications:alice")` key and shadow the
    /// deterministic session; from then on `get_or_create_with_id` answers
    /// "already resolves to …" and `enqueue_triggered_run` suppresses EVERY
    /// later notification run for that agent. The first conjunct is true
    /// here, so this row is the only thing between that and a one-token edit.
    #[tokio::test]
    async fn a_notification_context_with_a_stale_id_is_not_resurrected() {
        let stale = SessionId::new();
        assert_ne!(
            stale,
            SessionId::deterministic("notifications:alice"),
            "the row is about a NON-canonical id"
        );
        assert!(
            !record_resurrected_target("notifications:alice", stale).await,
            "creating a stale id under the canonical notification context \
             shadows the deterministic session and suppresses every later \
             notification run for this agent"
        );
    }

    /// The complement of the row above, through the same loop: an end whose
    /// run COMPLETED gets its run and no record. Without it, the row above is
    /// equally satisfied by a mechanism that marks every `ConversationEnded`.
    #[tokio::test]
    async fn a_completed_end_still_gets_its_run_and_no_record() {
        let (state, shutdown_token) = build_notification_state();
        let agent_id = AgentId::new();

        let notif_context = "notifications:bob".to_string();
        let notif_session_id = SessionId::deterministic(&notif_context);

        let (test_tx, test_rx) = mpsc::channel(8);
        test_tx
            .send(RunTrigger {
                agent_id,
                session_id: notif_session_id,
                input: "DM ended marker".to_string(),
                source: MessageSource::ConversationEnded {
                    from_agent: AgentId::new(),
                    from_name: "alice".to_string(),
                    reason: ConversationEndReason::Ignored,
                    self_notification: false,
                    source_session_id: None,
                    open_sibling_dms: Vec::new(),
                    ended_marker: None,
                },
                context_id: notif_context.clone(),
            })
            .await
            .unwrap();
        drop(test_tx);
        run_trigger_loop(test_rx, state.clone()).await;

        assert!(
            !state
                .run_manager
                .list_by_session(notif_session_id, 10)
                .is_empty(),
            "a completed end keeps its notification run"
        );
        // An interrupted-end record is queued at low priority, not written
        // in place, so drain the agent's low-priority work first; otherwise
        // the row below could pass before a wrongly queued record lands.
        drain_agent_queue(&state, agent_id).await;
        let recorded = state
            .session_manager
            .get_history(notif_session_id)
            .unwrap()
            .iter()
            .any(|m| {
                m.metadata
                    .as_ref()
                    .and_then(|meta| meta.get("type"))
                    .and_then(|v| v.as_str())
                    == Some(INTERRUPTED_END_MARKER_TYPE)
            });
        assert!(
            !recorded,
            "the run's own input states the outcome — a record would double it"
        );

        shutdown_token.cancel();
    }

    /// Regression test for #513: when a `ConversationEnded` trigger has
    /// `source_session_id: None` (the agent was a pure DM recipient),
    /// `run_trigger_loop` must NOT reroute the notification run to a
    /// user-facing session. The run must stay on the original
    /// `notifications:{agent}` session.
    ///
    /// Before this fix, the gateway rerouted the notification to the
    /// agent's most recent user-facing session (#495), which polluted
    /// the web-chat with notification runs that should have been invisible.
    #[tokio::test]
    async fn test_conversation_ended_no_reroute_when_source_session_none() {
        // -- Build a minimal AppState --
        let gateway_config = crate::gateway::GatewayConfig::default();
        let gateway =
            crate::gateway::Gateway::new(crate::test_support::isolated(gateway_config)).unwrap();
        let scheduler = std::sync::Arc::new(alms_runtime::Scheduler::new());
        let shutdown_token = CancellationToken::new();
        let (completion_tx, _completion_rx) = mpsc::unbounded_channel();
        // The trigger_tx is consumed by AppState's MessageBus; the test
        // feeds run_trigger_loop via a separate channel below. Bounded
        // (#842 / B11) to match the production channel shape.
        let (trigger_tx, _bus_rx) = mpsc::channel(8);
        let (dm_event_tx, _dm_event_rx) = mpsc::channel(8);
        let state = AppState::new(
            gateway,
            scheduler,
            shutdown_token.clone(),
            completion_tx,
            trigger_tx,
            dm_event_tx,
        )
        .unwrap();

        let agent_id = AgentId::new();
        let sender_agent_id = AgentId::new();

        // Create a `notifications:bob` session (the trigger target).
        let notif_session = state
            .session_manager
            .get_or_create(agent_id, "notifications:bob");
        let notif_session_id = notif_session.id;
        let notif_context_id = notif_session.context_id.clone();

        // Create a user-facing `web` session for the same agent. If the old
        // rerouting logic were still present, the notification run would be
        // incorrectly routed here instead.
        let _web_session = state.session_manager.get_or_create(agent_id, "web");

        // -- Send a ConversationEnded trigger with source_session_id: None --
        let (test_tx, test_rx) = mpsc::channel(8);
        test_tx
            .send(RunTrigger {
                agent_id,
                session_id: notif_session_id,
                input: "DM ended marker".to_string(),
                source: MessageSource::ConversationEnded {
                    from_agent: sender_agent_id,
                    from_name: "alice".to_string(),
                    reason: ConversationEndReason::Ignored,
                    self_notification: false,
                    source_session_id: None,
                    open_sibling_dms: Vec::new(),
                    ended_marker: None,
                },
                context_id: notif_context_id.clone(),
            })
            .await
            .unwrap();
        // Drop the sender so the loop exits after processing the one trigger.
        drop(test_tx);

        // -- Run the trigger loop to completion --
        run_trigger_loop(test_rx, state.clone()).await;

        // -- Verify the run was created on the notifications session --
        let runs = state.run_manager.list_by_session(notif_session_id, 10);
        assert!(
            !runs.is_empty(),
            "expected at least one run on the notifications session"
        );
        assert_eq!(
            runs[0].session_id, notif_session_id,
            "notification run must stay on the notifications: session, not be rerouted \
             to the user-facing web session"
        );
        assert_eq!(
            runs[0].agent_id, agent_id,
            "run should belong to the target agent"
        );

        // Clean up: cancel the shutdown token so background tasks (if any) stop.
        shutdown_token.cancel();
    }

    /// Regression test for the codex P2 finding on PR #1049 / issue #1041.
    ///
    /// `completion_notification_loop` MUST persist the
    /// `subagent_completion` history marker BEFORE it dispatches the SSE
    /// `subagent_completed` event. Otherwise a page reload landing between
    /// the two writes would observe `last_event_id` advanced past the SSE
    /// event paired with a history snapshot that still lacks the marker —
    /// Iris's chip rehydration would then see an unpaired `invoke_agent`
    /// row and the chip would be stuck "running" until another full reload.
    ///
    /// This test verifies the end state after the loop drains: both the
    /// history marker AND the SSE event must be present. Because the SSE
    /// log write is what closes the race window, observing it as `Some(_)`
    /// proves the loop reached past the marker block, so seeing the marker
    /// in history at that point locks in the ordering invariant. The
    /// ordering itself is guarded by the inline comment in
    /// `completion_notification_loop`; this test catches regressions where
    /// the marker is dropped, moved to a fire-and-forget task, or otherwise
    /// stops being written before the SSE event log advances.
    #[tokio::test]
    async fn test_subagent_completion_marker_persisted_before_sse_event() {
        // -- Build a minimal AppState --
        let gateway_config = crate::gateway::GatewayConfig::default();
        let gateway =
            crate::gateway::Gateway::new(crate::test_support::isolated(gateway_config)).unwrap();
        let scheduler = std::sync::Arc::new(alms_runtime::Scheduler::new());
        let shutdown_token = CancellationToken::new();
        let (completion_tx, _completion_rx) = mpsc::unbounded_channel();
        // Bounded (#842 / B11) to match the production channel shape.
        let (trigger_tx, _bus_rx) = mpsc::channel(8);
        let (dm_event_tx, _dm_event_rx) = mpsc::channel(8);
        let state = AppState::new(
            gateway,
            scheduler,
            shutdown_token.clone(),
            completion_tx,
            trigger_tx,
            dm_event_tx,
        )
        .unwrap();

        let parent_agent_id = AgentId::new();
        let parent_session = state.session_manager.get_or_create(parent_agent_id, "web");
        let parent_session_id = parent_session.id;
        let subagent_session_id = state
            .session_manager
            .get_or_create(AgentId::new(), "subagent")
            .id;

        // Baseline: no SSE events on the parent session yet.
        assert!(
            state
                .run_manager
                .latest_session_event_id(parent_session_id)
                .await
                .is_none(),
            "no SSE events should exist before the completion is fed"
        );

        // -- Feed one completion and drain the loop synchronously --
        // Mirrors the pattern in `runs::integration_tests` — a side channel
        // owned by the test feeds the loop, and dropping the sender causes
        // the receiver to return None so the loop exits on its own.
        // A known invocation id so we can assert it threads through to the
        // persisted marker (and, by the shared `completion` field, the SSE
        // event) — the A1-2 fix for #1125.
        let parent_inv_id = uuid::Uuid::new_v4();
        let (test_tx, test_rx) = mpsc::unbounded_channel();
        test_tx
            .send(alms_coordinator::SubagentCompletion {
                task_id: alms_coordinator::TaskId::new(),
                subagent_name: Some("researcher".to_string()),
                status: alms_coordinator::TaskStatus::Completed,
                cancelled_directly: false,
                summary: "All done.".to_string(),
                parent_session_id,
                parent_agent_id,
                subagent_session_id,
                task_description: Some("investigate the thing".to_string()),
                tool_count: Some(3),
                duration_ms: Some(1200),
                token_usage: None,
                parent_tool_invocation_id: Some(parent_inv_id),
            })
            .unwrap();
        drop(test_tx);
        completion_notification_loop(test_rx, state.clone()).await;

        // -- Assert: the SSE event log advanced (the second write fired)
        // AND the history marker is present (the first write fired before
        // the second). The two together prove the ordering invariant for
        // this run. --
        let last_event_id = state
            .run_manager
            .latest_session_event_id(parent_session_id)
            .await;
        assert!(
            last_event_id.is_some(),
            "SSE event log should have at least one subagent_completed entry"
        );

        let history = state
            .session_manager
            .get_history(parent_session_id)
            .unwrap();
        let marker = history
            .iter()
            .find(|m| {
                m.metadata
                    .as_ref()
                    .and_then(|meta| meta.get("type"))
                    .and_then(|v| v.as_str())
                    == Some("subagent_completion")
            })
            .expect(
                "subagent_completion marker missing from history — the ordering invariant in \
                 completion_notification_loop has regressed (codex P2 on PR #1049 / issue #1041)",
            );
        let meta = marker.metadata.as_ref().unwrap();
        assert_eq!(meta["subagent_name"], "researcher");
        assert_eq!(meta["status"], "done");
        assert_eq!(meta["session_id"], subagent_session_id.0.to_string());
        // #1125 A1-2: the parent's invoke_agent invocation id threads through
        // to the marker so a reload can resolve the completion by invocation id.
        assert_eq!(meta["tool_invocation_id"], parent_inv_id.to_string());

        // Clean up: cancel the shutdown token so background tasks (if any) stop.
        shutdown_token.cancel();
    }

    // -----------------------------------------------------------------------
    // #1196 — job-completion summary cap + deep-link handles.
    // -----------------------------------------------------------------------

    /// Build a minimal AppState for the notification-path tests (no SQLite
    /// needed — the in-memory session manager and run store suffice).
    fn build_notification_state() -> (AppState, CancellationToken) {
        let gateway_config = crate::gateway::GatewayConfig::default();
        let gateway =
            crate::gateway::Gateway::new(crate::test_support::isolated(gateway_config)).unwrap();
        let scheduler = std::sync::Arc::new(alms_runtime::Scheduler::new());
        let shutdown_token = CancellationToken::new();
        let (completion_tx, _cr) = mpsc::unbounded_channel();
        let (trigger_tx, _bus_rx) = mpsc::channel(8);
        let (dm_event_tx, _dm_event_rx) = mpsc::channel(8);
        let state = AppState::new(
            gateway,
            scheduler,
            shutdown_token.clone(),
            completion_tx,
            trigger_tx,
            dm_event_tx,
        )
        .unwrap();
        (state, shutdown_token)
    }

    /// Insert a Completed job run with the given output and return its id.
    fn insert_completed_job_run(
        state: &AppState,
        session_id: SessionId,
        agent_id: AgentId,
        job_id: JobId,
        prompt: &str,
        output: String,
    ) -> RunId {
        let mut run = Run::for_job(session_id, agent_id, prompt.to_string(), job_id);
        assert!(run.mark_running());
        assert!(run.mark_completed(output, Default::default()));
        let run_id = run.run_id;
        let _ = state.run_manager.insert_run(run);
        run_id
    }

    /// Extract the persisted `job_notification` marker's `(text, metadata)`.
    fn job_marker(state: &AppState, session_id: SessionId) -> (String, serde_json::Value) {
        let history = state.session_manager.get_history(session_id).unwrap();
        let marker = history
            .iter()
            .find(|m| {
                m.metadata
                    .as_ref()
                    .and_then(|meta| meta.get("type"))
                    .and_then(|v| v.as_str())
                    == Some("job_notification")
            })
            .expect("job_notification marker must be persisted on the user-facing session");
        let text = match &marker.content {
            alms_session::Content::Text(t) => t.clone(),
            _ => panic!("job marker should be text content"),
        };
        (text, marker.metadata.clone().unwrap())
    }

    /// The persisted marker (and, by the same summary/id values, the SSE
    /// payload) must carry the full ≤4000-char summary and the run/job
    /// deep-link handles — not the old 200-char fragment with a bare
    /// `{job_status}` metadata object.
    #[tokio::test]
    async fn job_completion_marker_carries_full_summary_and_ids() {
        let (state, shutdown_token) = build_notification_state();
        let agent_id = AgentId::new();

        // A user-facing session so `find_user_facing_session` resolves a target.
        let web_session_id = state.session_manager.get_or_create(agent_id, "web").id;

        // Output comfortably past the cap so truncation is exercised.
        let job_id = JobId::new();
        let long_output = "a".repeat(crate::sse::JOB_SUMMARY_MAX_CHARS + 1000);
        let run_id = insert_completed_job_run(
            &state,
            web_session_id,
            agent_id,
            job_id,
            "nightly digest",
            long_output,
        );

        notify_job_completion(&state, agent_id, "nightly digest", run_id, job_id, None).await;

        let (text, meta) = job_marker(&state, web_session_id);

        // Deep-link handles the frontend needs to fetch the full output.
        assert_eq!(meta["job_status"], "success");
        assert_eq!(meta["run_id"], run_id.0.to_string());
        assert_eq!(meta["job_id"], job_id.0.to_string());
        assert_eq!(meta["job_session_id"], format!("job_{}", job_id.0));
        // The authoritative truncation flag — true here because the output is
        // over the cap; the card keys its fetch-on-expand on this.
        assert_eq!(meta["truncated"], true);

        // The summary portion (after the name/summary newline) is capped at
        // JOB_SUMMARY_MAX_CHARS + the "..." ellipsis — far past the old 200.
        let nl = text
            .find('\n')
            .expect("marker has a name/summary delimiter");
        let summary_part = &text[nl + 1..];
        assert!(
            summary_part.ends_with("..."),
            "an over-cap output must be truncated with an ellipsis"
        );
        assert_eq!(
            summary_part.chars().count(),
            crate::sse::JOB_SUMMARY_MAX_CHARS + 3,
            "summary must be capped at 4000 chars (+ ellipsis), not 200"
        );

        shutdown_token.cancel();
    }

    /// #1217 (Tim C1): the card's "Go to job session" button must navigate by
    /// the job session's REAL `SessionId` — a value `GET /session/{id}`
    /// (`Path<SessionId>`) can resolve — not the `job_{id}` context handle
    /// (which 400s). This exercises the RESOLUTION, not just string threading:
    /// it stands up the hidden job session exactly as `admit_job_run` does
    /// (`get_or_create(agent_id, "job_{id}")`), fires the notification, and
    /// pins that the emitted `job_session_uuid` equals that session's real id,
    /// parses back to it, and is distinct from the context handle.
    #[tokio::test]
    async fn job_completion_emits_resolvable_job_session_uuid() {
        let (state, shutdown_token) = build_notification_state();
        let agent_id = AgentId::new();

        // The user-facing session the card renders on.
        let web_session_id = state.session_manager.get_or_create(agent_id, "web").id;

        // The hidden job session — created under the SAME (agent_id, context)
        // key `admit_job_run` uses, so it carries its own random SessionId.
        let job_id = JobId::new();
        let job_ctx = format!("job_{}", job_id.0);
        let real_job_session_id = state.session_manager.get_or_create(agent_id, &job_ctx).id;

        let run_id = insert_completed_job_run(
            &state,
            web_session_id,
            agent_id,
            job_id,
            "nightly digest",
            "done".to_string(),
        );

        notify_job_completion(&state, agent_id, "nightly digest", run_id, job_id, None).await;

        let (_text, meta) = job_marker(&state, web_session_id);

        // The context handle is preserved (identity/debug), but it is NOT a
        // SessionId — navigating by it is the bug being fixed.
        assert_eq!(meta["job_session_id"], job_ctx);

        // The button's navigation target: the hidden session's REAL id.
        let emitted_uuid = meta["job_session_uuid"]
            .as_str()
            .expect("job_session_uuid must be present when the hidden session is resident");
        assert_eq!(
            emitted_uuid,
            real_job_session_id.0.to_string(),
            "the emitted uuid must be the hidden job session's real SessionId"
        );
        assert_ne!(
            emitted_uuid, job_ctx,
            "the navigation target must not be the `job_{{id}}` context handle"
        );

        // RESOLUTION: the emitted value parses as a UUID and, keyed through the
        // session manager, resolves to the same session — exactly the path
        // `GET /session/{id}` (`Path<SessionId>`) takes. The `job_{id}` context
        // handle would fail the UUID parse (a 400), so this round-trip is what
        // was broken before the fix.
        let parsed = SessionId(
            uuid::Uuid::parse_str(emitted_uuid).expect("job_session_uuid must be a valid UUID"),
        );
        assert_eq!(parsed, real_job_session_id);
        assert_eq!(
            state.session_manager.get(parsed).unwrap().context_id,
            job_ctx,
            "the emitted uuid must resolve to the hidden job session"
        );
        assert!(
            uuid::Uuid::parse_str(&job_ctx).is_err(),
            "sanity: the context handle is NOT a UUID — navigating by it 400s"
        );

        shutdown_token.cancel();
    }

    /// #1196 defect (b): a job prompt with a newline in its leading chars must
    /// not leak its tail into the summary. The name is collapsed to a single
    /// line so the marker's first newline is unambiguously the name/summary
    /// delimiter.
    #[tokio::test]
    async fn job_completion_collapses_newline_in_prompt_name() {
        let (state, shutdown_token) = build_notification_state();
        let agent_id = AgentId::new();
        let web_session_id = state.session_manager.get_or_create(agent_id, "web").id;

        let job_id = JobId::new();
        let run_id = insert_completed_job_run(
            &state,
            web_session_id,
            agent_id,
            job_id,
            "ignored",
            "short summary".to_string(),
        );

        // Newline inside the first ~60 chars — the pre-fix bug split here.
        let prompt = "Line one of the prompt\nLine two continues on past the split point";
        notify_job_completion(&state, agent_id, prompt, run_id, job_id, None).await;

        let (text, _meta) = job_marker(&state, web_session_id);
        let nl = text
            .find('\n')
            .expect("marker has a name/summary delimiter");
        let header = &text[..nl];
        let summary_part = &text[nl + 1..];

        // Both prompt lines land on the single header line (newline -> space).
        assert!(header.starts_with("[Scheduled job completed] "));
        assert!(
            header.contains("Line one of the prompt Line two"),
            "prompt newline must collapse to a space on the header line, got: {header}"
        );
        // The summary is exactly the run output — no prompt tail leaked in.
        assert_eq!(
            summary_part, "short summary",
            "summary must be exactly the run output, with no prompt-line-2 leak"
        );

        shutdown_token.cancel();
    }

    /// A multi-byte output just under the char cap must NOT be flagged as
    /// truncated: the old `output.len()` (byte length) test would append a
    /// spurious ellipsis for non-ASCII text even when every char fit (#1196
    /// defect a). Char-based `truncate_chars` keeps it intact.
    #[tokio::test]
    async fn job_completion_summary_is_char_based_not_byte_based() {
        let (state, shutdown_token) = build_notification_state();
        let agent_id = AgentId::new();
        let web_session_id = state.session_manager.get_or_create(agent_id, "web").id;

        // 100 three-byte chars = 300 bytes but only 100 chars — well under the
        // 4000-char cap, so it must be stored verbatim with no ellipsis.
        let multibyte = "€".repeat(100);
        let job_id = JobId::new();
        let run_id = insert_completed_job_run(
            &state,
            web_session_id,
            agent_id,
            job_id,
            "unicode job",
            multibyte.clone(),
        );

        notify_job_completion(&state, agent_id, "unicode job", run_id, job_id, None).await;

        let (text, meta) = job_marker(&state, web_session_id);
        let nl = text
            .find('\n')
            .expect("marker has a name/summary delimiter");
        let summary_part = &text[nl + 1..];
        assert_eq!(
            summary_part, multibyte,
            "a multi-byte summary under the char cap must be stored verbatim (no byte-vs-char ellipsis)"
        );
        assert_eq!(
            meta["truncated"], false,
            "an under-cap summary must report truncated=false so the card doesn't fetch"
        );

        shutdown_token.cancel();
    }

    /// N1 (#1202, Tim's review): the deadline note is composed BEFORE the
    /// 4000-char cap. With an at-cap output, the persisted marker summary
    /// must be exactly `JOB_SUMMARY_MAX_CHARS + "..."` INCLUDING the note —
    /// pre-fix the note was prepended after the cap, so the marker exceeded
    /// the cap while the SSE constructor re-clipped its copy: the two
    /// surfaces diverged by the tail.
    #[tokio::test]
    async fn deadline_note_is_applied_before_the_cap() {
        let (state, shutdown_token) = build_notification_state();
        let agent_id = AgentId::new();
        let web_session_id = state.session_manager.get_or_create(agent_id, "web").id;

        // Output exactly at the cap so ANY prepended note must displace tail
        // chars rather than exceed the cap.
        let job_id = JobId::new();
        let at_cap_output = "a".repeat(crate::sse::JOB_SUMMARY_MAX_CHARS);
        let run_id = insert_completed_job_run(
            &state,
            web_session_id,
            agent_id,
            job_id,
            "slow job",
            at_cap_output,
        );

        let stats = EpisodeCloseStats {
            turns: 2,
            dm_count: 1,
            subagent_count: 0,
            timed_out: true,
            detached: 1,
        };
        notify_job_completion(&state, agent_id, "slow job", run_id, job_id, Some(&stats)).await;

        let (text, meta) = job_marker(&state, web_session_id);
        let nl = text.find('\n').expect("name/summary delimiter");
        let summary_part = &text[nl + 1..];

        // The note leads the summary...
        assert!(
            summary_part
                .starts_with("[Episode deadline reached after 4h — 1 pending task(s) detached]"),
            "deadline note must lead the summary, got: {}",
            &summary_part[..summary_part.len().min(120)]
        );
        // ...and the composed summary is capped at exactly the shared cap —
        // the same string the SSE constructor's re-cap would produce, so
        // live and reload surfaces are byte-identical.
        assert_eq!(
            summary_part.chars().count(),
            crate::sse::JOB_SUMMARY_MAX_CHARS + 3,
            "note + output must be capped ONCE at JOB_SUMMARY_MAX_CHARS (+ ellipsis)"
        );
        assert!(summary_part.ends_with("..."));
        // Output is on run.output -> fetchable -> truncated signals the fetch.
        assert_eq!(meta["truncated"], true);
        assert_eq!(meta["episode"]["timed_out"], true);

        shutdown_token.cancel();
    }

    /// S2 (#1196): a failed run's error is capped in the marker too (not just
    /// the SSE), so a runaway provider error body can't land untruncated in
    /// session history — and `truncated` stays false because the error text
    /// isn't fetchable via `GET /runs/{run_id}` (that returns `run.output`).
    #[tokio::test]
    async fn job_completion_failed_arm_caps_error_and_does_not_signal_fetch() {
        let (state, shutdown_token) = build_notification_state();
        let agent_id = AgentId::new();
        let web_session_id = state.session_manager.get_or_create(agent_id, "web").id;

        // A Failed run with an over-cap error body.
        let job_id = JobId::new();
        let mut run = Run::for_job(web_session_id, agent_id, "flaky job".to_string(), job_id);
        assert!(run.mark_running());
        assert!(run.mark_failed("boom ".repeat(crate::sse::JOB_SUMMARY_MAX_CHARS)));
        let run_id = run.run_id;
        let _ = state.run_manager.insert_run(run);

        notify_job_completion(&state, agent_id, "flaky job", run_id, job_id, None).await;

        let (text, meta) = job_marker(&state, web_session_id);
        assert_eq!(meta["job_status"], "error");
        // Error text is NOT fetchable — must not signal a fetch.
        assert_eq!(meta["truncated"], false);

        let nl = text
            .find('\n')
            .expect("marker has a name/summary delimiter");
        let summary_part = &text[nl + 1..];
        assert!(
            summary_part.ends_with("..."),
            "an over-cap error must be truncated with an ellipsis in the marker"
        );
        assert_eq!(
            summary_part.chars().count(),
            crate::sse::JOB_SUMMARY_MAX_CHARS + 3,
            "the failed-arm error must be capped in the marker, not persisted whole"
        );

        shutdown_token.cancel();
    }
}
