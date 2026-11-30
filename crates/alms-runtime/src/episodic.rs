// SPDX-License-Identifier: Apache-2.0

//! Episodic summary generation for cross-session memory.
//!
//! At the end of each successful run, the gateway may generate or update a
//! per-session summary.  The summary mode is controlled by
//! [`RunSummaryMode`] from the context
//! config.
//!
//! Two modes are supported:
//!
//! - **Heuristic**: deterministic, no LLM call.  Produces a one-liner from
//!   the first ~120 bytes of the run input and ~80 bytes of the run output
//!   (when available).  When an existing summary exists, the new entry is
//!   appended and old entries are trimmed to keep total length under ~500
//!   characters.
//!
//! - **LLM**: makes a lightweight completion call with the run input, the
//!   agent's final response, and the existing summary (if any).  The LLM
//!   produces a concise evolving summary of the session.

use crate::llm_client::LlmClient;
use crate::llm_types::{CompletionRequest, LlmMessage};
use crate::summary_failure::SummaryFailure;
use alms_core::config::RunSummaryMode;
use alms_core::source_label::{derive_source_label, truncate_to_char_boundary};
use alms_core::{AgentId, RunId, SessionId};
use alms_session::SessionManager;
use std::collections::HashSet;
use tracing::{debug, error, info, instrument, warn};

/// Maximum byte length for the heuristic input snippet.
///
/// This is a byte budget, not a character count.  For ASCII text the two are
/// equivalent; multi-byte UTF-8 sequences may result in fewer characters.
/// `truncate_to_char_boundary` ensures we never split mid-codepoint.
const HEURISTIC_INPUT_BYTES: usize = 120;

/// Maximum byte length for the heuristic *output* snippet appended after the
/// input.  Kept shorter than the input budget so a single entry line stays
/// compact.  Only included when `run_output` is non-empty.
const HEURISTIC_OUTPUT_BYTES: usize = 80;

/// Maximum total byte length for accumulated heuristic summaries.
/// Oldest entries are trimmed when the total exceeds this.
const HEURISTIC_MAX_TOTAL_BYTES: usize = 500;

/// Maximum byte length for run input/output sent to the LLM summarizer.
///
/// Same byte-budget caveat as [`HEURISTIC_INPUT_BYTES`].
const LLM_CONTEXT_BYTES: usize = 2000;

/// Default maximum output tokens for the LLM summarizer call.
///
/// Set high enough to accommodate reasoning models that consume a large portion
/// of the budget on internal thinking before producing visible output.  The
/// actual summary text is typically 50-150 tokens, but reasoning models (e.g.
/// deepseek-r1, kimi-k2.6) may spend 200-800 tokens on thinking first.
///
/// Configurable via [`alms_core::config::ContextConfig::summary_max_tokens`].
///
/// Kept as a reference constant; the runtime value is always provided via
/// `SummaryParams::summary_max_tokens` (sourced from config).
#[allow(dead_code)]
const LLM_MAX_OUTPUT_TOKENS: u32 = 1000;

/// Parameters for episodic summary generation.
pub struct SummaryParams {
    pub mode: RunSummaryMode,
    pub agent_id: AgentId,
    pub session_id: SessionId,
    pub run_id: RunId,
    pub run_input: String,
    pub run_output: String,
    /// Extended-thinking trace from the final LLM turn, if any.
    ///
    /// Stripped from `run_output` before either summarizer mode ingests
    /// it (#1098). In the `[Thinking]`-only reasoning-promotion fallback
    /// the runtime surfaces the reasoning trace on BOTH `RunOutput.response`
    /// (so the UI has something to display) AND `RunOutput.reasoning`
    /// (so this strip path can drop it). Without this, the summarizer
    /// would faithfully reproduce the entire thinking trace as the
    /// session summary — see issue #1098.
    pub run_reasoning: Option<String>,
    pub context_id: String,
    /// Existing summary for this session (if any), loaded from the DB.
    pub existing_summary: Option<String>,
    /// Model to use for LLM mode.  Falls back to the LLM client's default.
    pub summary_model: Option<String>,
    /// Agent name — used to derive the peer in DM sessions.
    pub agent_name: String,
    /// Maximum output tokens for the LLM summarizer call.
    /// The gateway always provides this from [`alms_core::config::ContextConfig::summary_max_tokens`].
    pub summary_max_tokens: u32,
    /// Earlier turns covered by this summary, oldest first, when several
    /// runs were folded into one request ([`coalesce_summary_requests`]).
    /// Empty for an ordinary run. `run_input` / `run_output` are always the
    /// newest turn.
    pub prior_turns: Vec<SummaryTurn>,
}

/// One message and the reply to it, from an earlier run folded into a
/// summary request. `output` has had its reasoning trace stripped already.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SummaryTurn {
    pub input: String,
    pub output: String,
}

/// Strip the agent's extended-thinking trace from `run_output` before it is
/// passed to either summarizer mode (#1098).
///
/// **Why:** when the runtime emits a `[Thinking]`-only turn (reasoning model
/// hit `max_tokens` before producing visible output), the trace is promoted
/// into `RunOutput.response` so the run still has something to display —
/// but the same string is ALSO surfaced on `RunOutput.reasoning` precisely
/// so this strip path can identify and drop it. Without the strip the
/// summarizer would treat the reasoning trace as the agent's "response"
/// and faithfully reproduce it in the session summary, polluting
/// `session_summaries.summary` with multi-paragraph internal deliberation.
///
/// **Behavior:**
///
/// - `run_reasoning = None` or empty → return `run_output` unchanged
///   (the common `[Text]` or `[Thinking, Text]` case).
/// - `run_output` equals `run_reasoning` → return `""` (the reasoning-
///   promotion fallback case from `finalize_content_and_reasoning`).
/// - `run_output` starts with the reasoning trace → strip the prefix.
///   This is **defense-in-depth, not exercised by any current provider**:
///   it covers a hypothetical future regression where a provider adapter
///   concatenates `reasoning_content` and `content` instead of keeping
///   them on separate channels. No regression test reproduces this case
///   in production today; the branch is here precisely because the cost
///   of carrying it is negligible and the cost of summary pollution from
///   a silent provider-side change is not.
/// - Otherwise → return `run_output` unchanged.
///
/// The function is intentionally conservative: it never strips arbitrary
/// substrings, only exact-equal or prefix matches against the known
/// reasoning trace. False positives would silently drop legitimate
/// response text from the summary, which is worse than a too-long
/// summary.
fn strip_reasoning_from_output(run_output: &str, run_reasoning: Option<&str>) -> String {
    let Some(reasoning) = run_reasoning else {
        return run_output.to_string();
    };
    if reasoning.is_empty() {
        return run_output.to_string();
    }
    if run_output == reasoning {
        return String::new();
    }
    if let Some(stripped) = run_output.strip_prefix(reasoning) {
        return stripped.trim_start().to_string();
    }
    run_output.to_string()
}

/// What became of the LLM summary call, for the user rather than the store.
///
/// A summary *row* says little here: a failed call can still write one through
/// the heuristic fallback, which is why the failure has to travel separately.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SummaryOutcome {
    /// No LLM call was made: mode `off` or `heuristic`, an excluded session
    /// type, nothing to summarize, or no store. Says nothing about the
    /// provider's health.
    NotAttempted,
    /// The LLM call returned a usable summary.
    Succeeded,
    /// The LLM call failed or returned nothing usable.
    Failed(SummaryFailure),
}

/// A summary's text alongside what happened to the LLM call behind it.
struct GeneratedSummary {
    text: Option<String>,
    outcome: SummaryOutcome,
}

/// Generate or update a session summary.
///
/// Returns `Some(summary_text)` when a summary was produced, or `None` when
/// the mode is `Off`, the session type is excluded, or inputs are empty.
///
/// For **heuristic** mode no LLM call is made.  For **LLM** mode a lightweight
/// completion call is issued using the provided `LlmClient`.
///
/// This function is designed to be called in a fire-and-forget `tokio::spawn`
/// after a successful run.  Errors are logged but never propagated.
#[instrument(
    level = "debug",
    skip(llm, params),
    fields(
        agent_id = %params.agent_id.0,
        session_id = %params.session_id.0,
        run_id = %params.run_id.0,
        mode = %params.mode,
    )
)]
pub async fn generate_session_summary(llm: &LlmClient, params: &SummaryParams) -> Option<String> {
    generate_summary(llm, params).await.text
}

async fn generate_summary(llm: &LlmClient, params: &SummaryParams) -> GeneratedSummary {
    let (text, outcome) = match params.mode {
        RunSummaryMode::Off | RunSummaryMode::Unknown => {
            debug!("Summary generation skipped (mode=off)");
            (None, SummaryOutcome::NotAttempted)
        }
        RunSummaryMode::Heuristic => (generate_heuristic(params), SummaryOutcome::NotAttempted),
        RunSummaryMode::Llm => match generate_llm(llm, params).await {
            Ok(Some(text)) => (Some(text), SummaryOutcome::Succeeded),
            Ok(None) => (
                apply_llm_fallback(None, params),
                SummaryOutcome::NotAttempted,
            ),
            Err(failure) => (
                apply_llm_fallback(None, params),
                SummaryOutcome::Failed(failure),
            ),
        },
    };
    GeneratedSummary { text, outcome }
}

/// Apply the LLM-mode fallback policy: if the LLM path produced a summary,
/// return it; otherwise fall back to the deterministic heuristic — but only
/// when there is no accumulated history to protect.
///
/// The LLM path returns `None` when the provider call errored, returned an
/// empty response, returned one [`screen_summary_output`] refused (#176), or
/// both `run_input` and `run_output` were empty.  In all of those cases we'd
/// previously persist nothing, leaving the session silently summary-less
/// (#832).  The heuristic produces a deterministic "input -> output" line and
/// is lossy but never silent.
///
/// **Existing-summary safeguard (PR #884 follow-up):** when
/// `params.existing_summary` is non-empty, the heuristic is *not* invoked.
/// Concatenating a 60-byte heuristic line onto a 450-byte LLM-mode paragraph
/// and feeding it through `trim_oldest_lines(_, 500)` would evict the older
/// (LLM) line — silently dropping real accumulated history on every transient
/// LLM failure.  Returning `None` here means the upsert path is skipped and
/// the existing summary is preserved verbatim.  This is strictly safer than
/// risking eviction of real content for a deterministic stub.
///
/// The heuristic itself may also return `None` (e.g. excluded session via
/// `derive_source_label`, or empty `run_input`); in that case the silent-skip
/// behavior is preserved as before.
fn apply_llm_fallback(llm_result: Option<String>, params: &SummaryParams) -> Option<String> {
    if let Some(text) = llm_result {
        return Some(text);
    }
    // Existing summary is load-bearing -- don't risk it via trim eviction.
    if params
        .existing_summary
        .as_deref()
        .is_some_and(|s| !s.is_empty())
    {
        info!(
            "LLM summary path produced no usable output -- preserving existing summary (heuristic fallback skipped)"
        );
        return None;
    }
    // No accumulated history -- heuristic is strictly an upgrade over silent skip.
    info!("LLM summary path produced no usable output -- falling back to heuristic");
    generate_heuristic(params)
}

/// Parameters for the fire-and-forget summary generation + persistence.
pub struct PersistSummaryRequest {
    pub mode: RunSummaryMode,
    pub agent_id: AgentId,
    pub session_id: SessionId,
    pub run_id: RunId,
    pub run_input: String,
    pub run_output: String,
    /// Extended-thinking trace from the final LLM turn, if any.  Stripped
    /// from `run_output` before the summarizer ingests it (#1098).
    pub run_reasoning: Option<String>,
    pub context_id: String,
    pub summary_model: Option<String>,
    /// Agent name — used to derive the peer in DM sessions.
    pub agent_name: String,
    /// Maximum output tokens for the LLM summarizer call.
    /// The gateway always provides this from [`alms_core::config::ContextConfig::summary_max_tokens`].
    pub summary_max_tokens: u32,
    /// Earlier turns, oldest first; see [`SummaryParams::prior_turns`].
    pub prior_turns: Vec<SummaryTurn>,
}

/// How many turns' worth of [`LLM_CONTEXT_BYTES`] a multi-turn summary
/// prompt may hold. A bigger batch keeps its first and newest turns and says
/// how many it left out of the middle (see `render_turns`).
const MAX_BUDGETED_TURNS: usize = 8;

/// Fold several runs' summary requests for ONE session into a single request,
/// so a burst of runs costs one summary call instead of one each.
///
/// The gateway uses this for DM sessions, where every bounce is a run and
/// bounces can arrive faster than a summary call returns. `requests` must be
/// in run order and share one `(agent_id, session_id)`; the result keeps the
/// newest request's identity and settings (`run_id`, mode, model, token cap),
/// so the persisted `last_run_id` names the newest run it covers.
///
/// The turns stay separate and in order, each message with the reply to it:
/// the newest request's own input and output (and reasoning, stripped
/// downstream as for any run), and every earlier one in `prior_turns`, its
/// reply already stripped of its own reasoning trace (#1098), empty replies
/// included so no message is paired with the wrong reply. How much of a long
/// batch reaches the summarizer is decided when the prompt is built
/// ([`MAX_BUDGETED_TURNS`]): the first and the newest turns are kept.
///
/// Returns the request unchanged when there is only one, and `None` for an
/// empty list.
pub fn coalesce_summary_requests(
    requests: Vec<PersistSummaryRequest>,
) -> Option<PersistSummaryRequest> {
    let mut requests = requests;
    let mut newest = requests.pop()?;
    let mut prior_turns = Vec::new();
    for request in requests {
        prior_turns.extend(request.prior_turns);
        prior_turns.push(SummaryTurn {
            output: strip_reasoning_from_output(
                &request.run_output,
                request.run_reasoning.as_deref(),
            ),
            input: request.run_input,
        });
    }
    prior_turns.append(&mut newest.prior_turns);
    newest.prior_turns = prior_turns;
    Some(newest)
}

/// Fire-and-forget summary generation + persistence.
///
/// Called from the gateway after a successful run.  Loads the existing summary
/// (if any), generates a new one, and upserts it to the database.  All errors
/// are logged and swallowed -- summary failure must never fail the run.
///
/// The return value reports what happened to the LLM call so the gateway can
/// tell the user; a persistence error is not part of it, since no change of
/// summary model would fix one.
///
/// **Concurrent runs** on the same session are reconciled via optimistic
/// locking on the `last_run_id` sentinel (#1123).  The upsert only commits if
/// the stored `last_run_id` still matches the one observed when the base
/// summary was loaded; on conflict the summary is regenerated from the
/// reloaded base and the upsert is retried with exponential backoff (up to 3
/// attempts).  Exhausting the retries logs an `error!` and drops the update
/// rather than failing the run.
#[instrument(
    level = "info",
    skip(session_manager, llm, req),
    fields(
        agent_id = %req.agent_id.0,
        session_id = %req.session_id.0,
        run_id = %req.run_id.0,
        mode = %req.mode,
    )
)]
pub async fn generate_and_persist_summary(
    session_manager: &SessionManager,
    llm: &LlmClient,
    req: PersistSummaryRequest,
) -> SummaryOutcome {
    // Extract req fields immediately to prevent ownership / move errors during retries.
    let req_mode = req.mode;
    let req_agent_id = req.agent_id;
    let req_session_id = req.session_id;
    let req_run_id = req.run_id;
    let req_run_input = req.run_input;
    let req_run_output = req.run_output;
    let req_run_reasoning = req.run_reasoning;
    let req_context_id = req.context_id;
    let req_summary_model = req.summary_model;
    let req_agent_name = req.agent_name;
    let req_summary_max_tokens = req.summary_max_tokens;
    let req_prior_turns = req.prior_turns;

    // Check if the session type should be summarised.
    let source = match derive_source_label(&req_context_id, &req_agent_name) {
        Some(s) => s,
        None => {
            debug!(
                context_id = req_context_id.as_str(),
                "Skipping summary for excluded session type"
            );
            return SummaryOutcome::NotAttempted;
        }
    };

    // Load existing summary from DB (if any) alongside last_run_id for optimistic locking.
    let (existing_summary, expected_last_run_id) = match session_manager.store() {
        Some(store) => match store.load_session_summary(req_agent_id, req_session_id) {
            Ok(Some(s)) => (Some(s.summary), s.last_run_id),
            Ok(None) => (None, None),
            Err(e) => {
                warn!("Failed to load existing session summary: {e}");
                (None, None)
            }
        },
        None => (None, None),
    };

    let mut current_existing_summary = existing_summary;
    let mut current_expected_last_run_id = expected_last_run_id;
    let mut outcome = SummaryOutcome::NotAttempted;

    if let Some(store) = session_manager.store() {
        let mut persisted = false;

        // Exponential backoff: 50ms doubling per attempt (attempt 1 -> 50ms,
        // 2 -> 100ms, 3 -> 200ms). Used by every retry arm so no failure path
        // hot-loops the upsert.
        async fn backoff(attempt: i32) {
            let delay_ms = 50u64 * (1u64 << ((attempt.max(1) - 1) as u32));
            tokio::time::sleep(std::time::Duration::from_millis(delay_ms)).await;
        }

        // Retry up to 3 times on conflict with exponential backoff.
        for attempt in 1..=3 {
            let params = SummaryParams {
                mode: req_mode.clone(),
                agent_id: req_agent_id,
                session_id: req_session_id,
                run_id: req_run_id,
                run_input: req_run_input.clone(),
                run_output: req_run_output.clone(),
                run_reasoning: req_run_reasoning.clone(),
                context_id: req_context_id.clone(),
                existing_summary: current_existing_summary.clone(),
                summary_model: req_summary_model.clone(),
                agent_name: req_agent_name.clone(),
                summary_max_tokens: req_summary_max_tokens,
                prior_turns: req_prior_turns.clone(),
            };

            let generated = generate_summary(llm, &params).await;
            outcome = generated.outcome;
            let summary_text = match generated.text {
                Some(text) => text,
                None => {
                    debug!("Summary generation produced no result (attempt {attempt})");
                    return outcome;
                }
            };

            info!(
                attempt,
                source_type = source.source_type.as_str(),
                source_label = source.source_label.as_str(),
                summary_len = summary_text.len(),
                "Session summary generated"
            );

            // Attempt optimistic upsert check
            match store.upsert_session_summary_optimistic(
                params.agent_id,
                params.session_id,
                &summary_text,
                Some(params.run_id),
                Some(&source.source_label),
                current_expected_last_run_id,
            ) {
                Ok(true) => {
                    persisted = true;
                    break;
                }
                Ok(false) => {
                    // Conflict detected: another run updated the summary in the meantime.
                    if attempt == 3 {
                        error!(
                            attempts = 3,
                            "Failed to persist session summary due to concurrent updates"
                        );
                        break;
                    }
                    warn!(
                        attempt,
                        "Conflict detected during session summary upsert, reloading and retrying..."
                    );
                    // Reload latest from DB and update expected_last_run_id +
                    // current_existing_summary so the next attempt carries the
                    // current sentinel.
                    match store.load_session_summary(req_agent_id, req_session_id) {
                        Ok(Some(s)) => {
                            current_existing_summary = Some(s.summary);
                            current_expected_last_run_id = s.last_run_id;
                        }
                        Ok(None) => {
                            current_existing_summary = None;
                            current_expected_last_run_id = None;
                        }
                        Err(e) => {
                            // Reloading the latest summary itself failed. We now
                            // hold a known-stale `expected_last_run_id`; re-running
                            // the optimistic upsert with it is guaranteed to
                            // conflict again, burning every remaining attempt for
                            // nothing. Surface the reload failure and stop rather
                            // than hot-looping on a sentinel we already know is
                            // stale — the next run on this session will retry from
                            // a fresh load.
                            error!(
                                attempt,
                                "Failed to reload session summary after conflict; aborting retries: {e}"
                            );
                            break;
                        }
                    }
                    backoff(attempt).await;
                }
                Err(e) if attempt < 3 => {
                    // SQLite busy/transient error: back off and retry the upsert
                    // with the same expected version (the row was not mutated).
                    warn!(
                        attempt,
                        "Transient failure persisting session summary, retrying: {e}"
                    );
                    backoff(attempt).await;
                }
                Err(e) => {
                    error!(
                        attempts = 3,
                        "Failed to persist session summary after transient errors: {e}"
                    );
                }
            }
        }

        if persisted {
            debug!("Session summary persisted successfully");
        }
    } else {
        warn!("No SQLite store -- session summary not persisted");
    }

    outcome
}

// ---------------------------------------------------------------------------
// Heuristic mode
// ---------------------------------------------------------------------------

/// Produce a deterministic summary from the source label and run input.
///
/// Format: `"<input snippet>" -> "<output snippet>"` when `run_output` is
/// available, otherwise `"<input snippet>"` alone.  Snippets are truncated
/// to [`HEURISTIC_INPUT_BYTES`] and [`HEURISTIC_OUTPUT_BYTES`] respectively.
///
/// When an existing summary exists, the new entry is appended on a new line.
/// The total is trimmed line-by-line (oldest first) to stay under
/// [`HEURISTIC_MAX_TOTAL_BYTES`].
fn generate_heuristic(params: &SummaryParams) -> Option<String> {
    if params.run_input.is_empty() && params.prior_turns.iter().all(|t| t.input.is_empty()) {
        return None;
    }

    // Still call derive_source_label to filter out subagent sessions (returns
    // None for excluded session types, triggering early return via `?`).
    let _source = derive_source_label(&params.context_id, &params.agent_name)?;

    // #1098: strip the extended-thinking trace from the run output so
    // the heuristic summary never quotes reasoning content. See
    // `strip_reasoning_from_output` for the matching rules.
    let sanitized_output =
        strip_reasoning_from_output(&params.run_output, params.run_reasoning.as_deref());

    // One entry line per turn, oldest first, so a batch of turns records
    // each of them and `trim_oldest_lines` drops whole turns.
    let entry = params
        .prior_turns
        .iter()
        .map(|t| (t.input.as_str(), t.output.as_str()))
        .chain(std::iter::once((
            params.run_input.as_str(),
            sanitized_output.as_str(),
        )))
        .filter(|(input, _)| !input.is_empty())
        .map(|(input, output)| heuristic_entry(input, output))
        .collect::<Vec<_>>()
        .join("\n");

    // Append to existing summary (if any).
    let combined = match &params.existing_summary {
        Some(existing) if !existing.is_empty() => {
            format!("{existing}\n{entry}")
        }
        _ => entry,
    };

    // Trim oldest lines to keep total under the cap.
    Some(trim_oldest_lines(&combined, HEURISTIC_MAX_TOTAL_BYTES))
}

/// One heuristic entry: the start of `input`, and of `output` when there is
/// one (#434, Bug 2).
fn heuristic_entry(input: &str, output: &str) -> String {
    let in_snippet = truncate_to_char_boundary(input, HEURISTIC_INPUT_BYTES);
    let in_ellipsis = if input.len() > in_snippet.len() {
        "..."
    } else {
        ""
    };
    if output.is_empty() {
        return format!("\"{in_snippet}{in_ellipsis}\"");
    }
    let out_snippet = truncate_to_char_boundary(output, HEURISTIC_OUTPUT_BYTES);
    let out_ellipsis = if output.len() > out_snippet.len() {
        "..."
    } else {
        ""
    };
    format!("\"{in_snippet}{in_ellipsis}\" -> \"{out_snippet}{out_ellipsis}\"")
}

/// Trim a multi-line string by removing the oldest (first) lines until total
/// length is within `max_chars`.  Always keeps at least the last line.
fn trim_oldest_lines(text: &str, max_chars: usize) -> String {
    if text.len() <= max_chars {
        return text.to_string();
    }

    let lines: Vec<&str> = text.lines().collect();
    // Walk from the end, accumulating lines until we would exceed the budget.
    let mut kept: Vec<&str> = Vec::new();
    let mut total = 0usize;
    for line in lines.iter().rev() {
        let line_cost = line.len() + 1; // +1 for the newline separator
        if total + line_cost > max_chars && !kept.is_empty() {
            break;
        }
        total += line_cost;
        kept.push(line);
    }
    kept.reverse();
    kept.join("\n")
}

// truncate_to_char_boundary has been moved to alms_core::source_label and is
// imported at the top of this file.

// ---------------------------------------------------------------------------
// LLM mode
// ---------------------------------------------------------------------------

/// Extract the peer agent name from a DM `context_id`.
///
/// Delegates to [`alms_core::dm_peer`].  Returns `None` for non-DM sessions
/// or malformed context IDs.
fn extract_dm_peer(context_id: &str, agent_name: &str) -> Option<String> {
    alms_core::dm_peer(context_id, agent_name).map(|s| s.to_string())
}

// ---------------------------------------------------------------------------
// Summarizer output screening (#176)
// ---------------------------------------------------------------------------

/// The `finish_reason` a completion carries when the provider stopped it at
/// `max_tokens`. OpenAI-compatible APIs (OpenRouter included) send it
/// natively; the Anthropic adapter maps `max_tokens` and the Gemini adapter
/// `MAX_TOKENS` onto it, so one comparison covers every summary provider.
const FINISH_REASON_LENGTH: &str = "length";

/// Outputs with fewer whitespace-separated tokens than this are never judged
/// repetitive: too short for a ratio to mean much, and too short to crowd
/// anything out of a context window if one did slip through.
const REPETITION_MIN_TOKENS: usize = 20;

/// An output is repetitive when its tokens outnumber its *distinct* tokens
/// by more than this factor -- a distinct-token ratio below 1/10.
///
/// The degenerate output behind #176, `our` repeated to the 1000-token cap,
/// has a ratio of 1/1000, and a loop on a phrase of `k` words filling a
/// budget of `n` tokens sits near `k/n` -- about 0.01 for a ten-word phrase
/// at the default cap. Natural text sits far above the line. Measured over
/// the ~98k words of this repository's `docs/`, `README.md` and
/// `CHANGELOG.md`, tokenised as below, no 380- or 750-word window (roughly
/// what the compaction path's 512-token and the episodic path's default
/// 1000-token caps allow) falls below 0.48, and the least varied 40-word
/// window anywhere -- an ASCII dependency graph, not prose -- is 0.225.
/// 1/10 leaves better than twice that margin and still refuses any loop
/// that dominates its output. This is defence in depth behind the `length`
/// check, which is the one that separates the observed failures, so it is
/// tuned to let a borderline output through rather than refuse it.
const REPETITION_MAX_TOKENS_PER_DISTINCT: usize = 10;

/// Why [`screen_summary_output`] refused a summarizer completion.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SummaryRejection {
    /// The provider stopped at `max_tokens` (`finish_reason == "length"`).
    /// The text is cut off, and both summarizer prompts ask for a few
    /// sentences, far under either cap, so reaching the cap is itself the
    /// failure.
    Truncated,
    /// The text finished but is dominated by repeated tokens.
    Repetitive,
}

impl SummaryRejection {
    /// Value of the `check` field on the rejection `warn!`.
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Truncated => "finish_reason_length",
            Self::Repetitive => "repetition",
        }
    }
}

/// Decide whether a summarizer completion may replace a stored summary
/// (#176).
///
/// Both summary writers replace rather than append: the episodic summarizer
/// upserts over the session's accumulated summary, and the compaction path
/// overwrites the rolling summary and advances `messages_covered` in the
/// same step. One bad generation therefore destroys whatever it replaces,
/// and is then fed back as the base for the next summary. A refused output
/// leaves the stored summary as it was; each caller applies that policy.
///
/// `text` is the non-empty completion text. Emptiness is the caller's check,
/// because each path reports it differently.
pub(crate) fn screen_summary_output(
    text: &str,
    finish_reason: Option<&str>,
) -> Result<(), SummaryRejection> {
    if finish_reason == Some(FINISH_REASON_LENGTH) {
        return Err(SummaryRejection::Truncated);
    }
    if is_repetitive(text) {
        return Err(SummaryRejection::Repetitive);
    }
    Ok(())
}

/// Whether `text` is dominated by repeated tokens. Tokens are split on
/// whitespace with case and punctuation kept, which keeps more of them
/// distinct and so errs toward accepting. See
/// [`REPETITION_MAX_TOKENS_PER_DISTINCT`] for the threshold. Text in a script
/// written without spaces (Chinese, Japanese, Thai) rarely reaches
/// [`REPETITION_MIN_TOKENS`], so this check effectively never judges it; a
/// loop there is caught only when it runs to the cap (`length`).
fn is_repetitive(text: &str) -> bool {
    let mut distinct = HashSet::new();
    let mut total = 0usize;
    for token in text.split_whitespace() {
        distinct.insert(token);
        total += 1;
    }
    total >= REPETITION_MIN_TOKENS && total > distinct.len() * REPETITION_MAX_TOKENS_PER_DISTINCT
}

/// Generate a summary via a lightweight LLM call.
///
/// `Ok(None)` means there was nothing to summarize and no call was made; `Err`
/// means a call was made and produced no usable summary.
async fn generate_llm(
    llm: &LlmClient,
    params: &SummaryParams,
) -> Result<Option<String>, SummaryFailure> {
    // #1098: strip the extended-thinking trace from the run output before
    // anything else so the summarizer LLM never sees reasoning content as
    // "agent response". The strip happens up front so the early-return
    // emptiness check below evaluates against the sanitized output and a
    // reasoning-only run produces no summary (instead of an LLM-rephrased
    // reasoning dump).
    let sanitized_output =
        strip_reasoning_from_output(&params.run_output, params.run_reasoning.as_deref());

    if params.run_input.is_empty()
        && sanitized_output.is_empty()
        && params
            .prior_turns
            .iter()
            .all(|t| t.input.is_empty() && t.output.is_empty())
    {
        return Ok(None);
    }

    let system_prompt = include_str!("../prompts/session_summarizer.md").trim();

    // Detect DM sessions and extract the peer agent name so the summarizer
    // uses the actual agent name instead of "user".
    let dm_peer = extract_dm_peer(&params.context_id, &params.agent_name);

    let mut user_content = String::new();

    // For DM sessions, prepend context so the LLM knows who the participants
    // are and uses actual agent names instead of generic "user"/"agent".
    if let Some(ref peer) = dm_peer {
        user_content.push_str(&format!(
            "Context: This is a DM conversation between agent \"{}\" and agent \"{peer}\". \
             Use their actual names in the summary, not \"user\" or \"agent\".\n\n",
            params.agent_name
        ));
    }

    // Include existing summary for the LLM to extend.
    if let Some(ref existing) = params.existing_summary
        && !existing.is_empty()
    {
        user_content.push_str("Existing session summary:\n");
        user_content.push_str(existing);
        if params.prior_turns.is_empty() {
            user_content.push_str("\n\n---\n\nNew interaction to incorporate:\n\n");
        } else {
            user_content.push_str("\n\n---\n\nNew interactions to incorporate:\n\n");
        }
    }

    // The turns to summarise: earlier ones folded into this request, then
    // this run's own. Each is rendered as the message and the reply to it.
    let input_label = match &dm_peer {
        Some(peer) => format!("{peer}'s message"),
        None => "User input".to_string(),
    };
    let output_label = match &dm_peer {
        Some(_) => format!("{}'s response", params.agent_name),
        None => "Agent response".to_string(),
    };
    let turns: Vec<(&str, &str)> = params
        .prior_turns
        .iter()
        .map(|t| (t.input.as_str(), t.output.as_str()))
        .chain(std::iter::once((
            params.run_input.as_str(),
            sanitized_output.as_str(),
        )))
        .collect();
    user_content.push_str(&render_turns(&turns, &input_label, &output_label));

    let model = params
        .summary_model
        .as_deref()
        .unwrap_or_else(|| llm.default_model());

    let messages = vec![
        LlmMessage::system(system_prompt),
        LlmMessage::user(user_content),
    ];

    // A provider that needs a key it does not have would refuse the call,
    // after the conversation had gone out with it. Don't send it.
    if llm.missing_required_key() {
        warn!(
            provider = llm.provider(),
            "Session summary not sent: the summary provider needs an API key and has none"
        );
        return Err(SummaryFailure::missing_key(llm, model));
    }

    let request = CompletionRequest::new(model)
        .with_messages(messages)
        .with_temperature(0.3)
        .with_max_tokens(params.summary_max_tokens);

    match llm.complete(request).await {
        Ok(response) => {
            let choice = response.choices.into_iter().next();
            let finish_reason = choice.as_ref().and_then(|c| c.finish_reason.as_deref());
            // The summary is `content`, never `reasoning_content` (#176).
            // The reasoning fallback that used to sit here was for models
            // that spend the whole budget thinking and return null content
            // -- a `length` finish, which `screen_summary_output` refuses
            // whichever field the text came from. What it salvaged was a
            // thinking trace cut off mid-thought, the text #1098 keeps out
            // of summaries on the agent side. With no content this path
            // yields `None` and `apply_llm_fallback` decides what, if
            // anything, is written.
            let text = choice.as_ref().and_then(|c| c.message.content.as_deref());
            match text {
                Some(t) if !t.trim().is_empty() => {
                    let t = t.trim();
                    if let Err(rejection) = screen_summary_output(t, finish_reason) {
                        warn!(
                            finish_reason = finish_reason.unwrap_or("unknown"),
                            output_len = t.len(),
                            check = rejection.as_str(),
                            "LLM summarizer output rejected"
                        );
                        return Err(SummaryFailure::unusable_output(llm, model));
                    }
                    Ok(Some(t.to_string()))
                }
                _ => {
                    warn!(
                        has_content = choice.as_ref().is_some_and(|c| c.message.content.is_some()),
                        has_reasoning = choice
                            .as_ref()
                            .is_some_and(|c| c.message.reasoning_content.is_some()),
                        has_tool_calls = choice
                            .as_ref()
                            .is_some_and(|c| c.message.tool_calls.is_some()),
                        finish_reason = finish_reason.unwrap_or("unknown"),
                        "LLM summarizer returned empty response"
                    );
                    Err(SummaryFailure::unusable_output(llm, model))
                }
            }
        }
        Err(e) => {
            error!("LLM summarizer call failed: {e}");
            Err(SummaryFailure::from_error(&e, llm, model))
        }
    }
}

/// Render `turns` (oldest first) for the summarizer prompt: each as
/// `{input_label}:` and `{output_label}:` blocks, each side cut to
/// [`LLM_CONTEXT_BYTES`] with `[...truncated]`.
///
/// One turn renders exactly as a single run always has. Several share a
/// budget of `LLM_CONTEXT_BYTES` per turn up to [`MAX_BUDGETED_TURNS`]
/// turns, separated by a blank line (each turn starts with its own label).
/// When they overflow it, turns are left out whole from the middle, with an
/// `[N turns omitted]` line in their place. The newest turn is always kept,
/// then the first (in a DM's first batch, the opening message: the topic),
/// then as many of the newest others as fit. An omitted turn never reaches
/// episodic memory later, so the ends are what count.
fn render_turns(turns: &[(&str, &str)], input_label: &str, output_label: &str) -> String {
    let side = |label: &str, text: &str| {
        let snippet = truncate_to_char_boundary(text, LLM_CONTEXT_BYTES);
        let mut out = format!("{label}:\n{snippet}");
        if text.len() > snippet.len() {
            out.push_str("\n[...truncated]");
        }
        out
    };
    let rendered: Vec<String> = turns
        .iter()
        .map(|(input, output)| {
            let mut turn = side(input_label, input);
            if !output.is_empty() {
                turn.push_str("\n\n");
                turn.push_str(&side(output_label, output));
            }
            turn
        })
        .collect();
    if rendered.len() <= 1 {
        return rendered.into_iter().next().unwrap_or_default();
    }

    let budget = LLM_CONTEXT_BYTES * rendered.len().min(MAX_BUDGETED_TURNS);
    let last = rendered.len() - 1;
    let mut used = rendered[last].len();
    let keep_first = used + rendered[0].len() <= budget;
    if keep_first {
        used += rendered[0].len();
    }
    // The newest of the turns between the first and the last that fit.
    let mut tail_start = last;
    for i in (1..last).rev() {
        if used + rendered[i].len() > budget {
            break;
        }
        used += rendered[i].len();
        tail_start = i;
    }

    let head_end = usize::from(keep_first);
    let omitted = tail_start - head_end;
    let mut parts: Vec<String> = Vec::new();
    if keep_first {
        parts.push(rendered[0].clone());
    }
    if omitted > 0 {
        let noun = if omitted == 1 { "turn" } else { "turns" };
        parts.push(format!("[{omitted} {noun} omitted]"));
    }
    parts.extend(rendered[tail_start..].iter().cloned());
    parts.join("\n\n")
}

// ---------------------------------------------------------------------------
// Context injection formatting
// ---------------------------------------------------------------------------

use crate::context::estimate_tokens;
use alms_session::SessionSummary;

/// Format a list of [`SessionSummary`] records into the episodic injection
/// string, respecting a token budget.
///
/// Summaries are expected to arrive in `updated_at DESC` order (most recent
/// first).  This function preserves that order so the most recently active
/// session appears closest to the current conversation in the context window,
/// giving it the strongest LLM recency bias.
///
/// When the formatted summaries would exceed `budget_tokens`, the oldest
/// summaries (at the end of the list) are dropped first.  If even the header
/// alone exceeds the budget, `None` is returned.
///
/// Returns `None` when `summaries` is empty or all summaries are empty strings.
///
/// **Defense-in-depth filtering:** Entries whose `source_label` is `None` are
/// silently skipped.  Under normal operation subagent sessions never get a
/// summary row, but this guard prevents manually-inserted or corrupt rows from
/// leaking into the episodic context.
///
/// **Budget contract:** The caller is responsible for ensuring `budget_tokens`
/// is already clamped to the configured percentage cap (15% of
/// `max_input_tokens` by default, enforced in
/// [`alms_core::config::ContextConfig::normalize_episodic`]).  This function does not re-enforce
/// the cap — it trusts the budget it receives.
pub fn format_episodic_for_injection(
    summaries: &[SessionSummary],
    budget_tokens: usize,
) -> Option<String> {
    if summaries.is_empty() || budget_tokens == 0 {
        return None;
    }

    let header = "[Your conversation history across sessions — most recent first]\n";
    // I8: Reserve tokens for the XML wrapper tags that delimit episodic data.
    let xml_overhead_tokens =
        estimate_tokens("<episodic_memory>\n") + estimate_tokens("\n</episodic_memory>");
    let header_tokens = estimate_tokens(header) + xml_overhead_tokens;
    if header_tokens >= budget_tokens {
        return None;
    }

    let mut remaining = budget_tokens - header_tokens;
    let mut entries: Vec<String> = Vec::new();

    for summary in summaries {
        if summary.summary.is_empty() {
            continue;
        }

        // S2: Defense-in-depth -- skip entries without a source_label.
        // Under normal operation subagent sessions never get a summary row,
        // but if one is manually inserted (or exists from before source_label
        // was added), filtering here prevents it from appearing in the context.
        let label = match &summary.source_label {
            Some(l) if !l.is_empty() => l.as_str(),
            _ => continue,
        };

        // Format: **<source_label> — session <id8> (last active: <date>)**\n<summary>
        //
        // The 8-char prefix of the SessionId UUID is sufficient for the agent
        // to plug into `read_session` (paired with one `list_my_sessions` call
        // for prefix verification if needed). The full UUID would add ~28
        // chars per entry; the 8-char form keeps the token overhead small
        // while making episodic memory actionable (#1106).
        let updated = summary.updated_at.0.format("%Y-%m-%d %H:%M UTC");
        let session_id_str = summary.session_id.0.to_string();
        let id_prefix = &session_id_str[..session_id_str.len().min(8)];
        let entry = format!(
            "\n**{label} — session {id_prefix} (last active: {updated})**\n{}",
            summary.summary
        );

        let entry_tokens = estimate_tokens(&entry);
        if entry_tokens > remaining {
            // Budget exhausted -- stop adding entries.
            break;
        }
        remaining -= entry_tokens;
        entries.push(entry);
    }

    if entries.is_empty() {
        return None;
    }

    // I8: Wrap the entire episodic block in XML tags to clearly delimit it as
    // data (not instructions).  This reduces the risk of a compromised
    // summariser injecting content that the LLM treats as system instructions.
    let open_tag = "<episodic_memory>\n";
    let close_tag = "\n</episodic_memory>";

    // Pre-allocate: budget_tokens * 3 approximates the char capacity since
    // estimate_tokens uses chars/3.
    let mut result = String::with_capacity(budget_tokens * 3);
    result.push_str(open_tag);
    result.push_str(header);
    for entry in &entries {
        result.push_str(entry);
    }
    result.push_str(close_tag);

    Some(result)
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use alms_core::config::RunSummaryMode;

    // derive_source_label tests have moved to alms_core::source_label::tests.

    // -- heuristic mode -----------------------------------------------------

    fn heuristic_params(input: &str, context_id: &str, existing: Option<&str>) -> SummaryParams {
        heuristic_params_with_name(input, context_id, existing, "myagent")
    }

    fn heuristic_params_with_name(
        input: &str,
        context_id: &str,
        existing: Option<&str>,
        agent_name: &str,
    ) -> SummaryParams {
        SummaryParams {
            mode: RunSummaryMode::Heuristic,
            agent_id: AgentId::new(),
            session_id: SessionId::new(),
            run_id: RunId::new(),
            run_input: input.to_string(),
            run_output: "Some output".to_string(),
            run_reasoning: None,
            context_id: context_id.to_string(),
            existing_summary: existing.map(|s| s.to_string()),
            summary_model: None,
            agent_name: agent_name.to_string(),
            summary_max_tokens: 1000,
            prior_turns: Vec::new(),
        }
    }

    #[test]
    fn test_heuristic_basic_format() {
        let params = heuristic_params("How do I configure CORS?", "web-chat-123", None);
        let result = generate_heuristic(&params).unwrap();
        // run_output is "Some output" so the entry includes `-> "Some output"`
        assert_eq!(result, "\"How do I configure CORS?\" -> \"Some output\"");
    }

    #[test]
    fn test_heuristic_no_output() {
        // When run_output is empty, only the input is shown.
        let mut params = heuristic_params("How do I configure CORS?", "web-chat-123", None);
        params.run_output = String::new();
        let result = generate_heuristic(&params).unwrap();
        assert_eq!(result, "\"How do I configure CORS?\"");
    }

    #[test]
    fn test_heuristic_truncates_long_input() {
        let long_input = "a".repeat(200);
        let params = heuristic_params(&long_input, "web-chat-123", None);
        let result = generate_heuristic(&params).unwrap();
        // The result now includes `-> "Some output"` after the input snippet.
        assert!(result.contains("...\""), "input should be truncated");
        assert!(
            result.contains("-> \"Some output\""),
            "output should be present"
        );
    }

    #[test]
    fn test_heuristic_empty_input_returns_none() {
        let params = heuristic_params("", "web-chat-123", None);
        assert!(generate_heuristic(&params).is_none());
    }

    #[test]
    fn test_heuristic_appends_to_existing() {
        let existing = "\"First question about CORS\"";
        let params = heuristic_params("Second question about auth", "web-chat-123", Some(existing));
        let result = generate_heuristic(&params).unwrap();
        assert!(result.contains("First question about CORS"));
        assert!(result.contains("Second question about auth"));
        // Two lines
        assert_eq!(result.lines().count(), 2);
    }

    #[test]
    fn test_heuristic_trims_old_entries_when_over_budget() {
        // Create an existing summary that is already near the limit.
        let mut existing_lines: Vec<String> = Vec::new();
        for i in 0..10 {
            existing_lines.push(format!(
                "\"Question number {i} about something fairly long to fill space\""
            ));
        }
        let existing = existing_lines.join("\n");
        let params = heuristic_params(
            "New question after many old ones",
            "web-chat-123",
            Some(&existing),
        );
        let result = generate_heuristic(&params).unwrap();

        // trim_oldest_lines keeps lines from the end until the next line would
        // exceed the budget, with the guarantee that at least the last line is
        // always kept.  Therefore either:
        //   (a) the result fits within the budget, or
        //   (b) the result is exactly one line (the newest) which exceeds the
        //       budget by itself.
        let line_count = result.lines().count();
        if line_count > 1 {
            assert!(
                result.len() <= HEURISTIC_MAX_TOTAL_BYTES,
                "Multi-line result ({} bytes) should fit within budget ({})",
                result.len(),
                HEURISTIC_MAX_TOTAL_BYTES,
            );
        }
        // Must contain the newest entry
        assert!(result.contains("New question after many old ones"));
        // Must have trimmed at least some old entries (we started with 10).
        assert!(
            line_count < 11,
            "Expected some old entries trimmed, got {line_count} lines"
        );
    }

    #[test]
    fn test_heuristic_dm_session_included() {
        let params = heuristic_params_with_name("Hello", "dm:alice:bob", None, "alice");
        let result = generate_heuristic(&params).unwrap();
        assert!(
            result.starts_with('"'),
            "DM session summary should not include source_label prefix, got: {result}"
        );
    }

    #[test]
    fn test_heuristic_subagent_session_skipped() {
        let params = heuristic_params("Hello", "subagent_task_42", None);
        assert!(generate_heuristic(&params).is_none());
    }

    #[test]
    fn test_heuristic_telegram_label() {
        let params = heuristic_params("Hello from telegram", "telegram_bot_12345", None);
        let result = generate_heuristic(&params).unwrap();
        assert!(
            result.starts_with('"'),
            "Telegram summary should not include source_label prefix, got: {result}"
        );
    }

    #[test]
    fn test_heuristic_job_label() {
        let params = heuristic_params("Generate daily report", "job_daily-report", None);
        let result = generate_heuristic(&params).unwrap();
        assert!(
            result.starts_with('"'),
            "Job summary should not include source_label prefix, got: {result}"
        );
    }

    #[test]
    fn test_heuristic_dm_includes_run_output() {
        // Bug 2 regression: DM summaries must include the agent's reply.
        let mut params =
            heuristic_params_with_name("Hey, can you help?", "dm:alice:bob", None, "alice");
        params.run_output = "Sure, what do you need?".to_string();
        let result = generate_heuristic(&params).unwrap();
        assert!(
            result.contains("Hey, can you help?"),
            "Should contain input: {result}"
        );
        assert!(
            result.contains("Sure, what do you need?"),
            "Should contain output: {result}"
        );
        assert!(
            result.contains("->"),
            "Should contain arrow separator: {result}"
        );
    }

    #[test]
    fn test_heuristic_truncates_long_output() {
        let long_output = "b".repeat(200);
        let mut params = heuristic_params("short input", "web-chat-123", None);
        params.run_output = long_output;
        let result = generate_heuristic(&params).unwrap();
        assert!(
            result.contains("-> \""),
            "Should contain output section: {result}"
        );
        assert!(
            result.ends_with("...\""),
            "Long output should be truncated: {result}"
        );
    }

    // -- #1098 reasoning-strip regression -----------------------------------
    //
    // These tests validate the fix for issue #1098: the episodic summarizer
    // must NOT ingest extended-thinking traces emitted by reasoning models.
    //
    // The leak path: when the runtime takes the `[Thinking]`-only fallback
    // in `finalize_content_and_reasoning` (reasoning model exhausted
    // `max_tokens` before producing visible output), the entire reasoning
    // trace is promoted into `RunOutput.response`. Pre-fix that string
    // would flow to `run_output` and the summarizer (both heuristic and
    // LLM modes) would faithfully quote / paraphrase the reasoning into
    // `session_summaries.summary`. Post-fix the runtime ALSO surfaces
    // the same trace on `RunOutput.reasoning`, the gateway threads it
    // through as `SummaryParams.run_reasoning`, and `strip_reasoning_from_output`
    // drops it before either summarizer mode sees it.

    /// Pure-function unit tests for the strip helper.  Walks every branch.
    #[test]
    fn test_strip_reasoning_none_passes_through() {
        assert_eq!(
            strip_reasoning_from_output("plain response", None),
            "plain response"
        );
    }

    #[test]
    fn test_strip_reasoning_empty_passes_through() {
        // Empty reasoning means the final turn had no thinking deltas.
        assert_eq!(
            strip_reasoning_from_output("plain response", Some("")),
            "plain response"
        );
    }

    #[test]
    fn test_strip_reasoning_exact_match_returns_empty() {
        // The `[Thinking]`-only fallback case: response IS the reasoning.
        let trace = "Let me reason about this. Step 1... step 2... step 3...";
        assert_eq!(strip_reasoning_from_output(trace, Some(trace)), "");
    }

    #[test]
    fn test_strip_reasoning_prefix_match_strips_prefix() {
        // Defense-in-depth: if a future provider regression concatenates
        // reasoning + visible content into one string, strip the prefix.
        let response = "Let me think step by step. Final answer is 42.";
        let reasoning = "Let me think step by step.";
        assert_eq!(
            strip_reasoning_from_output(response, Some(reasoning)),
            "Final answer is 42."
        );
    }

    #[test]
    fn test_strip_reasoning_non_prefix_passes_through() {
        // Conservative: don't strip arbitrary substrings.
        assert_eq!(
            strip_reasoning_from_output(
                "The final answer is 42.",
                Some("internal thinking about the problem"),
            ),
            "The final answer is 42."
        );
    }

    /// Heuristic regression: pre-fix, an assistant turn that fell back to
    /// reasoning-as-response would put the whole reasoning trace in the
    /// heuristic summary. Post-fix the heuristic shows the input only.
    #[test]
    fn test_heuristic_strips_reasoning_when_response_is_reasoning_fallback() {
        // Simulate `RunOutput` from the `[Thinking]`-only fallback path:
        // both response and reasoning carry the same trace.
        let reasoning_trace = "I need to think carefully. The user is asking \
            for X. Let me consider Y. Actually wait, maybe Z. \
            Hmm, let me reconsider — yes, Z is correct because...";
        let mut params = heuristic_params("What's the answer to my question?", "web-chat-1", None);
        params.run_output = reasoning_trace.to_string();
        params.run_reasoning = Some(reasoning_trace.to_string());

        let result = generate_heuristic(&params).expect("should produce a summary");

        assert!(
            !result.contains("think carefully"),
            "Heuristic summary must not include reasoning trace text, got: {result}"
        );
        assert!(
            !result.contains("reconsider"),
            "Heuristic summary must not include reasoning trace text, got: {result}"
        );
        // Input is still summarized — only the reasoning-as-output is dropped.
        assert!(
            result.contains("What's the answer to my question?"),
            "Heuristic summary must still include the user input, got: {result}"
        );
        // Output side should be empty (no `->` separator).
        assert!(
            !result.contains("->"),
            "Heuristic summary must not include an output arrow when response is reasoning, got: {result}"
        );
    }

    /// Heuristic happy path: `[Thinking, Text]` turns where response and
    /// reasoning differ — the strip must NOT remove legitimate response text.
    #[test]
    fn test_heuristic_preserves_response_when_reasoning_is_distinct() {
        let mut params = heuristic_params("How do I configure CORS?", "web-chat-1", None);
        params.run_output = "Set the Access-Control-Allow-Origin header.".to_string();
        params.run_reasoning = Some("The user wants CORS help. CORS is about cross-origin requests. The header is the right answer.".to_string());

        let result = generate_heuristic(&params).expect("should produce a summary");

        assert!(
            result.contains("Set the Access-Control-Allow-Origin header"),
            "Heuristic must preserve legitimate response, got: {result}"
        );
        // The reasoning text must not leak in.
        assert!(
            !result.contains("cross-origin requests"),
            "Reasoning content must not leak into the heuristic summary, got: {result}"
        );
    }

    /// LLM-mode regression: pre-fix, when the runtime emits a `[Thinking]`-
    /// only fallback the summarizer LLM would see the reasoning trace as
    /// the "Agent response" and faithfully paraphrase it. Post-fix the
    /// summarizer prompt omits the response section entirely.
    #[tokio::test]
    async fn test_llm_summary_strips_reasoning_when_response_is_reasoning_fallback() {
        let llm = LlmClient::new(crate::llm_types::LlmConfig {
            mock: true,
            ..Default::default()
        })
        .unwrap();
        let reasoning_trace = "Let me think... I'll consider option A vs B vs C. Going with B.";
        let params = SummaryParams {
            mode: RunSummaryMode::Llm,
            agent_id: AgentId::new(),
            session_id: SessionId::new(),
            run_id: RunId::new(),
            run_input: "Pick an option for me".into(),
            run_output: reasoning_trace.to_string(),
            run_reasoning: Some(reasoning_trace.to_string()),
            context_id: "web-chat-1".into(),
            existing_summary: None,
            summary_model: None,
            agent_name: "myagent".into(),
            summary_max_tokens: 1000,
            prior_turns: Vec::new(),
        };
        // The mock LLM echoes back the user_content sent to it. After the
        // strip the user_content should not contain the reasoning trace
        // (no "Agent response" section).
        let result = generate_session_summary(&llm, &params).await;
        let summary = result.expect("should produce a summary");
        // The mock prefixes with "[mock] " and returns the assembled user
        // content verbatim. If the strip did its job, the assembled
        // content has only the input section, no output section, and
        // therefore no reasoning text.
        assert!(
            !summary.contains("option A vs B vs C"),
            "LLM summary must not quote reasoning trace, got: {summary}"
        );
        assert!(
            !summary.contains("Agent response"),
            "LLM summarizer must not emit an Agent response section when response is reasoning, got: {summary}"
        );
        // The user input section should still be present.
        assert!(
            summary.contains("User input"),
            "LLM summarizer must still include the user input section, got: {summary}"
        );
    }

    /// LLM-mode happy path: distinct response and reasoning — the response
    /// must reach the summarizer.
    #[tokio::test]
    async fn test_llm_summary_preserves_response_when_reasoning_is_distinct() {
        let llm = LlmClient::new(crate::llm_types::LlmConfig {
            mock: true,
            ..Default::default()
        })
        .unwrap();
        let params = SummaryParams {
            mode: RunSummaryMode::Llm,
            agent_id: AgentId::new(),
            session_id: SessionId::new(),
            run_id: RunId::new(),
            run_input: "How do I configure CORS?".into(),
            run_output: "Set the Access-Control-Allow-Origin header.".into(),
            run_reasoning: Some(
                "Thinking about CORS — it's about cross-origin requests.".to_string(),
            ),
            context_id: "web-chat-1".into(),
            existing_summary: None,
            summary_model: None,
            agent_name: "myagent".into(),
            summary_max_tokens: 1000,
            prior_turns: Vec::new(),
        };
        let summary = generate_session_summary(&llm, &params)
            .await
            .expect("should produce a summary");
        // The legitimate response must reach the summarizer (and the mock
        // echoes it back).
        assert!(
            summary.contains("Set the Access-Control-Allow-Origin header"),
            "LLM summary must preserve legitimate response, got: {summary}"
        );
        // The reasoning text must not leak in.
        assert!(
            !summary.contains("cross-origin requests"),
            "Reasoning content must not leak into the LLM summary, got: {summary}"
        );
    }

    /// Heuristic: empty input + reasoning-as-output should produce nothing.
    /// Pre-fix the heuristic would happily quote the reasoning trace; post-fix
    /// the run_input check fires first (heuristic returns None on empty
    /// input) — verify the strip is order-safe.
    #[test]
    fn test_heuristic_empty_input_with_reasoning_fallback_returns_none() {
        let mut params = heuristic_params("", "web-chat-1", None);
        params.run_output = "internal reasoning trace".to_string();
        params.run_reasoning = Some("internal reasoning trace".to_string());
        assert!(generate_heuristic(&params).is_none());
    }

    // -- trim_oldest_lines --------------------------------------------------

    #[test]
    fn test_trim_oldest_lines_no_trim_needed() {
        let text = "line1\nline2";
        assert_eq!(trim_oldest_lines(text, 100), text);
    }

    #[test]
    fn test_trim_oldest_lines_removes_oldest() {
        let text = "oldest line that is quite long\nmiddle line\nnewest line";
        let result = trim_oldest_lines(text, 30);
        assert!(!result.contains("oldest"));
        assert!(result.contains("newest line"));
    }

    #[test]
    fn test_trim_oldest_lines_keeps_at_least_last() {
        let text = "line1\nline2\nvery long last line that exceeds budget by itself";
        let result = trim_oldest_lines(text, 10);
        // Should keep the last line even though it exceeds budget
        assert!(result.contains("very long last line"));
        assert!(!result.contains("line1"));
    }

    // truncate_to_char_boundary tests have moved to alms_core::source_label::tests.

    // -- generate_session_summary (integration with mode dispatch) ----------

    #[tokio::test]
    async fn test_summary_off_mode_returns_none() {
        let llm = LlmClient::new(crate::llm_types::LlmConfig {
            mock: true,
            ..Default::default()
        })
        .unwrap();
        let params = SummaryParams {
            mode: RunSummaryMode::Off,
            agent_id: AgentId::new(),
            session_id: SessionId::new(),
            run_id: RunId::new(),
            run_input: "hello".into(),
            run_output: "world".into(),
            run_reasoning: None,
            context_id: "web-chat-1".into(),
            existing_summary: None,
            summary_model: None,
            agent_name: "myagent".into(),
            summary_max_tokens: 1000,
            prior_turns: Vec::new(),
        };
        assert!(generate_session_summary(&llm, &params).await.is_none());
    }

    #[tokio::test]
    async fn test_summary_heuristic_mode() {
        let llm = LlmClient::new(crate::llm_types::LlmConfig {
            mock: true,
            ..Default::default()
        })
        .unwrap();
        let params = SummaryParams {
            mode: RunSummaryMode::Heuristic,
            agent_id: AgentId::new(),
            session_id: SessionId::new(),
            run_id: RunId::new(),
            run_input: "How do I set up CORS?".into(),
            run_output: "You need to configure headers...".into(),
            run_reasoning: None,
            context_id: "web-chat-1".into(),
            existing_summary: None,
            summary_model: None,
            agent_name: "myagent".into(),
            summary_max_tokens: 1000,
            prior_turns: Vec::new(),
        };
        let result = generate_session_summary(&llm, &params).await.unwrap();
        assert!(result.contains("How do I set up CORS?"));
        assert!(
            result.starts_with('"'),
            "Heuristic summary should not include source_label prefix, got: {result}"
        );
    }

    #[tokio::test]
    async fn test_summary_llm_mode_with_mock() {
        let llm = LlmClient::new(crate::llm_types::LlmConfig {
            mock: true,
            ..Default::default()
        })
        .unwrap();
        let params = SummaryParams {
            mode: RunSummaryMode::Llm,
            agent_id: AgentId::new(),
            session_id: SessionId::new(),
            run_id: RunId::new(),
            run_input: "Help me debug this error".into(),
            run_output: "The issue is in your config file".into(),
            run_reasoning: None,
            context_id: "web-chat-1".into(),
            existing_summary: None,
            summary_model: None,
            agent_name: "myagent".into(),
            summary_max_tokens: 1000,
            prior_turns: Vec::new(),
        };
        // Mock LLM returns a canned response -- we just verify it doesn't panic
        // and returns Some.
        let result = generate_session_summary(&llm, &params).await;
        assert!(result.is_some());
    }

    #[tokio::test]
    async fn test_summary_llm_mode_with_existing_summary() {
        let llm = LlmClient::new(crate::llm_types::LlmConfig {
            mock: true,
            ..Default::default()
        })
        .unwrap();
        let params = SummaryParams {
            mode: RunSummaryMode::Llm,
            agent_id: AgentId::new(),
            session_id: SessionId::new(),
            run_id: RunId::new(),
            run_input: "Follow-up question about CORS".into(),
            run_output: "Added the header, should work now".into(),
            run_reasoning: None,
            context_id: "web-chat-1".into(),
            existing_summary: Some("Debugged CORS issue in gateway.rs.".into()),
            summary_model: None,
            agent_name: "myagent".into(),
            summary_max_tokens: 1000,
            prior_turns: Vec::new(),
        };
        // Should not panic, should return Some
        let result = generate_session_summary(&llm, &params).await;
        assert!(result.is_some());
    }

    #[tokio::test]
    async fn test_summary_excluded_session_returns_none() {
        let llm = LlmClient::new(crate::llm_types::LlmConfig {
            mock: true,
            ..Default::default()
        })
        .unwrap();
        // DM sessions are now included (not excluded), only subagent and episodic
        // sessions should return None.
        for ctx in &["subagent_task_1", "episodic:myagent"] {
            let params = SummaryParams {
                mode: RunSummaryMode::Heuristic,
                agent_id: AgentId::new(),
                session_id: SessionId::new(),
                run_id: RunId::new(),
                run_input: "hello".into(),
                run_output: "world".into(),
                run_reasoning: None,
                context_id: ctx.to_string(),
                existing_summary: None,
                summary_model: None,
                agent_name: "myagent".into(),
                summary_max_tokens: 1000,
                prior_turns: Vec::new(),
            };
            assert!(
                generate_session_summary(&llm, &params).await.is_none(),
                "Expected None for context_id={ctx}"
            );
        }
    }

    #[tokio::test]
    async fn test_summary_dm_session_produces_summary() {
        let llm = LlmClient::new(crate::llm_types::LlmConfig {
            mock: true,
            ..Default::default()
        })
        .unwrap();
        let params = SummaryParams {
            mode: RunSummaryMode::Heuristic,
            agent_id: AgentId::new(),
            session_id: SessionId::new(),
            run_id: RunId::new(),
            run_input: "hello from DM".into(),
            run_output: "hi back".into(),
            run_reasoning: None,
            context_id: "dm:alice:bob".into(),
            existing_summary: None,
            summary_model: None,
            agent_name: "alice".into(),
            summary_max_tokens: 1000,
            prior_turns: Vec::new(),
        };
        let result = generate_session_summary(&llm, &params).await;
        assert!(result.is_some(), "DM sessions should now produce summaries");
        let text = result.unwrap();
        assert!(
            text.starts_with('"'),
            "DM summary should not include source_label prefix, got: {text}"
        );
    }

    // -- LLM-mode fallback to heuristic (#832) -----------------------------

    /// LLM path errors -> apply_llm_fallback invokes the heuristic and
    /// produces a heuristic-shaped string instead of silently dropping the
    /// summary.
    #[test]
    fn test_llm_fallback_on_error_uses_heuristic() {
        let params = SummaryParams {
            mode: RunSummaryMode::Llm,
            agent_id: AgentId::new(),
            session_id: SessionId::new(),
            run_id: RunId::new(),
            run_input: "How do I configure CORS?".into(),
            run_output: "Set Access-Control-Allow-Origin.".into(),
            run_reasoning: None,
            context_id: "web-chat-1".into(),
            existing_summary: None,
            summary_model: None,
            agent_name: "myagent".into(),
            summary_max_tokens: 1000,
            prior_turns: Vec::new(),
        };
        // Simulate the LLM path having errored out (returns None, mirroring
        // the `error!("LLM summarizer call failed: {e}")` branch).
        let result = apply_llm_fallback(None, &params);
        let text = result.expect("fallback should produce a heuristic summary");
        // Heuristic shape: `"<input>" -> "<output>"`
        assert_eq!(
            text,
            "\"How do I configure CORS?\" -> \"Set Access-Control-Allow-Origin.\""
        );
    }

    /// LLM path returns empty content -> apply_llm_fallback invokes the
    /// heuristic and produces a heuristic-shaped string instead of silently
    /// dropping the summary.
    #[test]
    fn test_llm_fallback_on_empty_uses_heuristic() {
        let params = SummaryParams {
            mode: RunSummaryMode::Llm,
            agent_id: AgentId::new(),
            session_id: SessionId::new(),
            run_id: RunId::new(),
            run_input: "Help me debug this error".into(),
            run_output: "The issue is in your config file.".into(),
            run_reasoning: None,
            context_id: "web-chat-1".into(),
            existing_summary: None,
            summary_model: None,
            agent_name: "myagent".into(),
            summary_max_tokens: 1000,
            prior_turns: Vec::new(),
        };
        // Simulate the LLM path having returned empty content (returns None,
        // mirroring the `warn!("LLM summarizer returned empty response")`
        // branch -- e.g. a reasoning model that exhausted summary_max_tokens
        // on thinking with no visible output, or a transient provider hiccup).
        let result = apply_llm_fallback(None, &params);
        let text = result.expect("fallback should produce a heuristic summary");
        assert_eq!(
            text,
            "\"Help me debug this error\" -> \"The issue is in your config file.\""
        );
    }

    /// When the LLM path succeeds, the fallback is a no-op pass-through and
    /// the heuristic is NOT invoked.
    #[test]
    fn test_llm_fallback_passthrough_on_success() {
        let params = SummaryParams {
            mode: RunSummaryMode::Llm,
            agent_id: AgentId::new(),
            session_id: SessionId::new(),
            run_id: RunId::new(),
            run_input: "anything".into(),
            run_output: "anything".into(),
            run_reasoning: None,
            context_id: "web-chat-1".into(),
            existing_summary: None,
            summary_model: None,
            agent_name: "myagent".into(),
            summary_max_tokens: 1000,
            prior_turns: Vec::new(),
        };
        let llm_text = "LLM-generated summary text".to_string();
        let result = apply_llm_fallback(Some(llm_text.clone()), &params);
        assert_eq!(result, Some(llm_text));
    }

    /// When the LLM path returns None AND the heuristic would also return
    /// None (e.g. excluded subagent session), the fallback returns None as
    /// well -- the silent-skip path is preserved for sessions that genuinely
    /// shouldn't be summarized.
    #[test]
    fn test_llm_fallback_returns_none_when_heuristic_also_skips() {
        let params = SummaryParams {
            mode: RunSummaryMode::Llm,
            agent_id: AgentId::new(),
            session_id: SessionId::new(),
            run_id: RunId::new(),
            run_input: "hello".into(),
            run_output: "world".into(),
            run_reasoning: None,
            // Subagent context is excluded by derive_source_label, so the
            // heuristic returns None.
            context_id: "subagent_task_1".into(),
            existing_summary: None,
            summary_model: None,
            agent_name: "myagent".into(),
            summary_max_tokens: 1000,
            prior_turns: Vec::new(),
        };
        assert!(apply_llm_fallback(None, &params).is_none());
    }

    /// Regression test for PR #884 follow-up: when the LLM path fails *and*
    /// `existing_summary` is non-empty (a typical LLM-mode paragraph), the
    /// fallback must NOT invoke the heuristic.  Otherwise the heuristic would
    /// concatenate a short heuristic line onto the long existing paragraph and
    /// `trim_oldest_lines(_, 500)` would evict the paragraph — silently
    /// dropping real history on every transient LLM failure.
    ///
    /// Expected behavior: `apply_llm_fallback` returns `None`, the upsert
    /// path is skipped, and the existing summary stays intact in the DB.
    #[test]
    fn test_llm_fallback_preserves_existing_summary_on_failure() {
        // 450-byte LLM-mode paragraph -- representative of accumulated history.
        let existing = "x".repeat(450);
        let params = SummaryParams {
            mode: RunSummaryMode::Llm,
            agent_id: AgentId::new(),
            session_id: SessionId::new(),
            run_id: RunId::new(),
            run_input: "Follow-up question after a failure".into(),
            run_output: "Some new response".into(),
            run_reasoning: None,
            context_id: "web-chat-1".into(),
            existing_summary: Some(existing.clone()),
            summary_model: None,
            agent_name: "myagent".into(),
            summary_max_tokens: 1000,
            prior_turns: Vec::new(),
        };
        // Simulate LLM failure (provider call errored or empty content).
        let result = apply_llm_fallback(None, &params);
        assert!(
            result.is_none(),
            "Must return None to preserve existing summary, got: {result:?}"
        );

        // Sanity check: verify the bug we're guarding against -- the heuristic,
        // if invoked, would have evicted the 450-byte paragraph and persisted
        // only the new heuristic-shaped line, silently losing the history.
        let heuristic_result = generate_heuristic(&params).expect("heuristic produces a string");
        assert!(
            !heuristic_result.contains(&existing),
            "Heuristic eviction precondition: with a 450-byte existing summary + heuristic line, \
             trim_oldest_lines(_, 500) drops the older line. If this assertion ever fails, the \
             eviction risk is gone and the safeguard above can be reconsidered."
        );
    }

    // -- #176: summarizer output screening ----------------------------------
    //
    // A generation cut off at `max_tokens`, or one looping on a few words,
    // used to be persisted like a finished summary -- over the session's
    // accumulated one, since the LLM path replaces rather than appends.
    // Observed live: the token `our` repeated to the 1000-token cap, upserted
    // five times over good summaries.

    use alms_test_support::{Canned, ScriptedLlm, capture_events};

    /// The row #176 found in `session_summaries`: `our` x 1000, 3999 bytes.
    fn degenerate_our() -> String {
        vec!["our"; 1000].join(" ")
    }

    const GOOD_SUMMARY: &str =
        "Helped canary schedule the nightly report job and confirmed its first run succeeded.";

    /// An OpenAI-shaped non-streaming completion -- the wire shape of the
    /// default `openrouter` provider, and of the summary pair's.
    fn completion_body(content: Option<&str>, reasoning: Option<&str>, finish: &str) -> String {
        serde_json::json!({
            "id": "summary-1",
            "object": "chat.completion",
            "created": 0,
            "model": "summary-model",
            "choices": [{
                "index": 0,
                "message": {
                    "role": "assistant",
                    "content": content,
                    "reasoning_content": reasoning,
                },
                "finish_reason": finish,
            }],
        })
        .to_string()
    }

    fn scripted_client(llm: &ScriptedLlm) -> LlmClient {
        LlmClient::new(crate::llm_types::LlmConfig {
            base_url: llm.base_url(),
            api_key: "test-key".into(),
            default_model: "summary-model".into(),
            timeout_secs: 5,
            ..Default::default()
        })
        .unwrap()
    }

    fn llm_params(existing: Option<&str>) -> SummaryParams {
        SummaryParams {
            mode: RunSummaryMode::Llm,
            agent_id: AgentId::new(),
            session_id: SessionId::new(),
            run_id: RunId::new(),
            run_input: "Schedule the nightly report".into(),
            run_output: "Scheduled it for 16:00.".into(),
            run_reasoning: None,
            context_id: "web-chat-1".into(),
            existing_summary: existing.map(str::to_string),
            summary_model: None,
            agent_name: "canary".into(),
            summary_max_tokens: 1000,
            prior_turns: Vec::new(),
        }
    }

    /// What `generate_heuristic` writes for [`llm_params`]' run.
    const HEURISTIC_LINE: &str = "\"Schedule the nightly report\" -> \"Scheduled it for 16:00.\"";

    #[test]
    fn screen_rejects_a_length_finish() {
        // Refused on the finish alone: a well-formed opening that the cap
        // cut off is still cut off.
        assert_eq!(
            screen_summary_output(
                "Helped canary schedule the nightly report job and",
                Some("length")
            ),
            Err(SummaryRejection::Truncated)
        );
        assert_eq!(
            screen_summary_output(&degenerate_our(), Some("length")),
            Err(SummaryRejection::Truncated)
        );
    }

    #[test]
    fn screen_rejects_repetitive_output_that_finishes_normally() {
        for finish in [Some("stop"), None] {
            assert_eq!(
                screen_summary_output(&degenerate_our(), finish),
                Err(SummaryRejection::Repetitive),
                "finish={finish:?}"
            );
        }
        // A loop on a phrase, not only on one token.
        let phrase_loop = "Discussed the deployment plan with jack and ".repeat(30);
        assert_eq!(
            screen_summary_output(phrase_loop.trim(), Some("stop")),
            Err(SummaryRejection::Repetitive)
        );
    }

    #[test]
    fn screen_accepts_a_normal_summary() {
        for finish in [Some("stop"), None] {
            assert_eq!(
                screen_summary_output(GOOD_SUMMARY, finish),
                Ok(()),
                "finish={finish:?}"
            );
        }
        // Compaction-length (the prompt asks for 3-7 sentences), with the
        // names and function words a real summary repeats.
        let compaction = "The user asked alice to move the gateway config onto the layered \
            loader. Alice read gateway.rs and config.rs, found that the env overlay was applied \
            before validation, and moved it after. The user asked for a test, and alice added \
            one covering an empty ALMS_DB_PATH and ran the suite, which passed. The user then \
            asked about the summary cap, and alice explained that summary_max_tokens bounds the \
            summarizer, not the agent. The session ended with the change committed on a \
            feature branch and a PR opened against develop.";
        assert_eq!(screen_summary_output(compaction, Some("stop")), Ok(()));
    }

    /// Pins the two constants: nothing under [`REPETITION_MIN_TOKENS`] is
    /// judged, and the line is a distinct-token ratio of exactly 1/10.
    #[test]
    fn screen_repetition_threshold_is_one_distinct_token_in_ten() {
        let short = vec!["ok"; REPETITION_MIN_TOKENS - 1].join(" ");
        assert_eq!(screen_summary_output(&short, Some("stop")), Ok(()));
        let at_min = vec!["ok"; REPETITION_MIN_TOKENS].join(" ");
        assert_eq!(
            screen_summary_output(&at_min, Some("stop")),
            Err(SummaryRejection::Repetitive)
        );

        // Ten distinct tokens, ten times each: on the line, accepted.
        let at_line = (0..100)
            .map(|i| format!("w{}", i % 10))
            .collect::<Vec<_>>()
            .join(" ");
        assert_eq!(screen_summary_output(&at_line, Some("stop")), Ok(()));
        // One more repeat tips it over.
        assert_eq!(
            screen_summary_output(&format!("{at_line} w0"), Some("stop")),
            Err(SummaryRejection::Repetitive)
        );
    }

    /// A store-backed `SessionManager` holding one session on `context_id`.
    fn manager_with_session(context_id: &str) -> (SessionManager, AgentId, SessionId) {
        let store = alms_session::SqliteStore::open_in_memory().unwrap();
        let manager =
            SessionManager::with_store(alms_session::SessionConfig::default(), store).unwrap();
        let agent_id = AgentId::new();
        let session = alms_session::Session::new(agent_id, context_id);
        manager.store().unwrap().save_session(&session).unwrap();
        (manager, agent_id, session.id)
    }

    fn persist_request(
        agent_id: AgentId,
        session_id: SessionId,
        context_id: &str,
    ) -> PersistSummaryRequest {
        let params = llm_params(None);
        PersistSummaryRequest {
            mode: params.mode,
            agent_id,
            session_id,
            run_id: RunId::new(),
            run_input: params.run_input,
            run_output: params.run_output,
            run_reasoning: None,
            context_id: context_id.into(),
            summary_model: None,
            agent_name: params.agent_name,
            summary_max_tokens: params.summary_max_tokens,
            prior_turns: Vec::new(),
        }
    }

    // -- what the gateway is told about the LLM call ------------------------

    fn scripted_client_on(llm: &ScriptedLlm, provider: &str, key: &str) -> LlmClient {
        LlmClient::new(crate::llm_types::LlmConfig {
            provider: provider.into(),
            base_url: llm.base_url(),
            api_key: key.into(),
            default_model: "summary-model".into(),
            timeout_secs: 5,
            ..crate::llm_types::LlmConfig::default()
        })
        .unwrap()
    }

    /// The failure must come out even though the heuristic fallback still
    /// writes a row: the row is exactly what hid the failure before.
    #[tokio::test]
    async fn a_failed_call_is_reported_even_when_the_heuristic_writes_a_row() {
        let llm = ScriptedLlm::always(Canned::json(401, r#"{"error":"no auth"}"#)).await;
        let (manager, agent_id, session_id) = manager_with_session("web-chat-1");

        let outcome = generate_and_persist_summary(
            &manager,
            &scripted_client_on(&llm, "openrouter", ""),
            persist_request(agent_id, session_id, "web-chat-1"),
        )
        .await;

        let SummaryOutcome::Failed(failure) = outcome else {
            panic!("expected a failure, got {outcome:?}");
        };
        assert_eq!(failure.code, crate::SummaryFailureCode::MissingKey);
        assert_eq!(failure.provider, "openrouter");
        assert_eq!(
            llm.calls(),
            0,
            "a provider that needs a key gets no request without one"
        );
        assert!(
            manager
                .store()
                .unwrap()
                .load_session_summary(agent_id, session_id)
                .unwrap()
                .is_some(),
            "precondition: the heuristic fallback wrote a row"
        );
    }

    /// A provider the config declares without a key (a local Ollama) needs
    /// none, so the keyless guard must not stop its call.
    #[tokio::test]
    async fn a_provider_declared_without_a_key_is_still_sent_to() {
        let body = completion_body(Some(GOOD_SUMMARY), None, "stop");
        let llm = ScriptedLlm::always(Canned::json(200, body)).await;
        let (manager, agent_id, session_id) = manager_with_session("web-chat-1");

        let outcome = generate_and_persist_summary(
            &manager,
            &scripted_client_on(&llm, "ollama", ""),
            persist_request(agent_id, session_id, "web-chat-1"),
        )
        .await;

        assert_eq!(outcome, SummaryOutcome::Succeeded);
        assert_eq!(llm.calls(), 1);
    }

    /// A key the provider refuses is still a call that was made: the guard
    /// only covers a key that is absent.
    #[tokio::test]
    async fn a_refused_key_is_reported_as_rejected() {
        let llm = ScriptedLlm::always(Canned::json(401, r#"{"error":"bad key"}"#)).await;
        let (manager, agent_id, session_id) = manager_with_session("web-chat-1");

        let outcome = generate_and_persist_summary(
            &manager,
            &scripted_client_on(&llm, "openrouter", "dummy-bad-key"),
            persist_request(agent_id, session_id, "web-chat-1"),
        )
        .await;

        let SummaryOutcome::Failed(failure) = outcome else {
            panic!("expected a failure, got {outcome:?}");
        };
        assert_eq!(failure.code, crate::SummaryFailureCode::RejectedKey);
        assert_eq!(llm.calls(), 1);
    }

    #[tokio::test]
    async fn a_failed_call_with_an_existing_summary_is_reported_too() {
        let llm = ScriptedLlm::always(Canned::json(404, r#"{"error":"no such model"}"#)).await;
        let (manager, agent_id, session_id) = manager_with_session("web-chat-1");
        manager
            .store()
            .unwrap()
            .upsert_session_summary(agent_id, session_id, GOOD_SUMMARY, None, Some("User chat"))
            .unwrap();

        let outcome = generate_and_persist_summary(
            &manager,
            &scripted_client_on(&llm, "my-proxy", "k"),
            persist_request(agent_id, session_id, "web-chat-1"),
        )
        .await;

        let SummaryOutcome::Failed(failure) = outcome else {
            panic!("expected a failure, got {outcome:?}");
        };
        assert_eq!(failure.code, crate::SummaryFailureCode::RejectedRequest);
        assert_eq!(failure.provider, "my-proxy");
    }

    #[tokio::test]
    async fn an_unusable_reply_is_reported_as_a_failure() {
        let body = completion_body(Some("cut off mid"), None, "length");
        let llm = ScriptedLlm::always(Canned::json(200, body)).await;
        let (manager, agent_id, session_id) = manager_with_session("web-chat-1");

        let outcome = generate_and_persist_summary(
            &manager,
            &scripted_client_on(&llm, "openrouter", "k"),
            persist_request(agent_id, session_id, "web-chat-1"),
        )
        .await;

        let SummaryOutcome::Failed(failure) = outcome else {
            panic!("expected a failure, got {outcome:?}");
        };
        assert_eq!(failure.code, crate::SummaryFailureCode::UnusableOutput);
    }

    #[tokio::test]
    async fn a_good_reply_is_reported_as_success() {
        let body = completion_body(Some(GOOD_SUMMARY), None, "stop");
        let llm = ScriptedLlm::always(Canned::json(200, body)).await;
        let (manager, agent_id, session_id) = manager_with_session("web-chat-1");

        let outcome = generate_and_persist_summary(
            &manager,
            &scripted_client(&llm),
            persist_request(agent_id, session_id, "web-chat-1"),
        )
        .await;

        assert_eq!(outcome, SummaryOutcome::Succeeded);
    }

    /// No call was made, so nothing is known about the provider: this must
    /// neither raise nor clear what the session is showing.
    #[tokio::test]
    async fn no_llm_call_reports_not_attempted() {
        let llm = ScriptedLlm::always(Canned::json(401, "{}")).await;
        let (manager, agent_id, session_id) = manager_with_session("web-chat-1");

        let mut heuristic = persist_request(agent_id, session_id, "web-chat-1");
        heuristic.mode = RunSummaryMode::Heuristic;
        let outcome =
            generate_and_persist_summary(&manager, &scripted_client(&llm), heuristic).await;
        assert_eq!(outcome, SummaryOutcome::NotAttempted);

        let mut excluded = persist_request(agent_id, session_id, "subagent_x");
        excluded.context_id = "subagent_x".into();
        let outcome =
            generate_and_persist_summary(&manager, &scripted_client(&llm), excluded).await;
        assert_eq!(outcome, SummaryOutcome::NotAttempted);

        assert_eq!(llm.calls(), 0);
    }

    /// The incident, end to end through the store: a refused generation
    /// leaves the stored summary exactly as it was -- the text and the
    /// `last_run_id`, so not even a rewrite of the same text happened.
    /// Once for each check.
    #[tokio::test]
    async fn rejected_generation_keeps_the_existing_summary() {
        let cut_off = "Helped canary schedule the nightly report job and";
        for (check, body) in [
            ("length", completion_body(Some(cut_off), None, "length")),
            (
                "repetition",
                completion_body(Some(&degenerate_our()), None, "stop"),
            ),
        ] {
            let llm = ScriptedLlm::always(Canned::json(200, body)).await;
            let (manager, agent_id, session_id) = manager_with_session("web-chat-1");
            let store = manager.store().unwrap();
            let prior_run = RunId::new();
            store
                .upsert_session_summary(
                    agent_id,
                    session_id,
                    GOOD_SUMMARY,
                    Some(prior_run),
                    Some("User chat"),
                )
                .unwrap();

            generate_and_persist_summary(
                &manager,
                &scripted_client(&llm),
                persist_request(agent_id, session_id, "web-chat-1"),
            )
            .await;

            assert_eq!(
                llm.calls(),
                1,
                "[{check}] the summarizer must have been asked, or nothing was refused"
            );
            let row = store
                .load_session_summary(agent_id, session_id)
                .unwrap()
                .expect("the existing row must survive");
            assert_eq!(row.summary, GOOD_SUMMARY, "[{check}]");
            assert_eq!(row.last_run_id, Some(prior_run), "[{check}]");
        }
    }

    /// #176's job session had no summary yet, so nothing was protected and
    /// the degenerate text became its summary for good: a `once` job's
    /// session never runs again. With no history to protect,
    /// `apply_llm_fallback` writes the heuristic line instead.
    #[tokio::test]
    async fn rejected_generation_on_a_fresh_session_falls_back_to_the_heuristic() {
        let llm = ScriptedLlm::always(Canned::json(
            200,
            completion_body(Some(&degenerate_our()), None, "length"),
        ))
        .await;
        let context_id = "job_34b1b24f";
        let (manager, agent_id, session_id) = manager_with_session(context_id);

        generate_and_persist_summary(
            &manager,
            &scripted_client(&llm),
            persist_request(agent_id, session_id, context_id),
        )
        .await;

        assert_eq!(llm.calls(), 1);
        let row = manager
            .store()
            .unwrap()
            .load_session_summary(agent_id, session_id)
            .unwrap()
            .expect("the heuristic line must be written");
        assert_eq!(row.summary, HEURISTIC_LINE);
    }

    /// The `reasoning_content` fallback is gone. Its budget-exhausted case
    /// is a `length` finish and would be refused anyway; the `stop` case is
    /// the one the length check alone would let through. Either way the
    /// trace is not the summary: the path yields nothing and the fallback
    /// policy decides, here the heuristic line.
    #[tokio::test]
    async fn reasoning_content_is_never_used_as_the_summary() {
        let trace = "Let me think about this summary. The user wants a report scheduled, \
            so I should mention the time and";
        for finish in ["length", "stop"] {
            let llm = ScriptedLlm::always(Canned::json(
                200,
                completion_body(None, Some(trace), finish),
            ))
            .await;

            let summary = generate_session_summary(&scripted_client(&llm), &llm_params(None)).await;

            assert_eq!(llm.calls(), 1, "[{finish}]");
            assert_eq!(summary.as_deref(), Some(HEURISTIC_LINE), "[{finish}]");
        }
    }

    /// The refusal is a `warn!` carrying what an operator needs to tell the
    /// two checks apart from each other and from an empty response.
    #[test]
    fn rejection_is_logged_with_finish_reason_output_len_and_check() {
        for (finish, check) in [("length", "finish_reason_length"), ("stop", "repetition")] {
            let body = completion_body(Some(&degenerate_our()), None, finish);
            let captured = capture_events(tracing::Level::WARN, || {
                // Driven on this thread because the capture is per-thread;
                // the scripted server runs on wiremock's own thread.
                let rt = tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                    .unwrap();
                rt.block_on(async {
                    let llm = ScriptedLlm::always(Canned::json(200, body)).await;
                    let params = llm_params(Some(GOOD_SUMMARY));
                    let summary = generate_session_summary(&scripted_client(&llm), &params).await;
                    assert_eq!(summary, None, "existing summary kept, nothing to write");
                });
            });

            let event = captured
                .iter()
                .find(|e| e.message == "LLM summarizer output rejected")
                .unwrap_or_else(|| panic!("[{finish}] no rejection warn; got {captured}"));
            assert_eq!(event.field("finish_reason"), Some(finish));
            assert_eq!(event.field("output_len"), Some("3999"));
            assert_eq!(event.field("check"), Some(check));
        }
    }

    // -- format_episodic_for_injection ----------------------------------------

    use alms_core::Timestamp;
    use alms_session::SessionSummary;

    fn make_summary(summary: &str, minutes_ago: i64) -> SessionSummary {
        make_summary_with_label(summary, minutes_ago, Some("User chat"))
    }

    fn make_summary_with_label(
        summary: &str,
        minutes_ago: i64,
        label: Option<&str>,
    ) -> SessionSummary {
        let ts = chrono::Utc::now() - chrono::Duration::minutes(minutes_ago);
        SessionSummary {
            agent_id: AgentId::new(),
            session_id: SessionId::new(),
            summary: summary.to_string(),
            last_run_id: None,
            updated_at: Timestamp(ts),
            source_label: label.map(|s| s.to_string()),
        }
    }

    #[test]
    fn test_format_episodic_empty_input() {
        assert!(format_episodic_for_injection(&[], 1000).is_none());
    }

    #[test]
    fn test_format_episodic_zero_budget() {
        let summaries = vec![make_summary("Hello world", 5)];
        assert!(format_episodic_for_injection(&summaries, 0).is_none());
    }

    #[test]
    fn test_format_episodic_single_summary() {
        let summaries = vec![make_summary("Debugged CORS issue in gateway.rs.", 10)];
        let result = format_episodic_for_injection(&summaries, 5000).unwrap();
        // I8: output is wrapped in XML tags
        assert!(
            result.starts_with("<episodic_memory>\n[Your conversation history across sessions")
        );
        assert!(result.ends_with("</episodic_memory>"));
        assert!(result.contains("Debugged CORS issue"));
        // #1106: header now includes session_id prefix between label and date.
        assert!(result.contains("**User chat — session "));
        assert!(result.contains("(last active:"));
        // Verify the actual 8-char prefix of the session_id is in the header.
        let session_id_str = summaries[0].session_id.0.to_string();
        let id_prefix = &session_id_str[..8];
        assert!(
            result.contains(&format!("**User chat — session {id_prefix} (last active:")),
            "Header must contain the 8-char session_id prefix between label and date \
             (got: {result})"
        );
    }

    #[test]
    fn test_format_episodic_multiple_summaries_preserves_order() {
        let summaries = vec![
            make_summary("Most recent session activity.", 5),
            make_summary("Older session activity.", 60),
        ];
        let result = format_episodic_for_injection(&summaries, 5000).unwrap();
        // Most recent should appear before older in the string
        let pos_recent = result.find("Most recent").unwrap();
        let pos_older = result.find("Older session").unwrap();
        assert!(
            pos_recent < pos_older,
            "Most recent summary should appear first in the output"
        );
    }

    #[test]
    fn test_format_episodic_budget_trims_oldest() {
        // Create summaries where fitting all of them would exceed a small budget.
        let summaries = vec![
            make_summary("Summary A with some text.", 5),
            make_summary("Summary B with some text.", 10),
            make_summary("Summary C with some text.", 15),
        ];
        // Each summary entry is roughly:
        //   "\n**User chat — session xxxxxxxx (last active: ...)**\n<text>"
        // which is about 90-100 chars => ~30 tokens (per #1106 the header now
        // carries a 19-char session_id segment).  Header + XML wrapper is
        // ~34 tokens.  Budget of 95 should fit header + wrapper + 1-2 entries
        // but not all 3.
        let result = format_episodic_for_injection(&summaries, 95).unwrap();
        assert!(result.contains("Summary A"), "Newest must be included");
        // Oldest (C) should be dropped
        assert!(
            !result.contains("Summary C"),
            "Oldest summary should be dropped when budget is tight"
        );
    }

    #[test]
    fn test_format_episodic_skips_empty_summaries() {
        let summaries = vec![
            make_summary("", 5),
            make_summary("Real summary here.", 10),
            make_summary("", 15),
        ];
        let result = format_episodic_for_injection(&summaries, 5000).unwrap();
        assert!(result.contains("Real summary here."));
        // Only the header and one entry -- no blank entries
        let session_count = result.matches("**User chat").count();
        assert_eq!(session_count, 1, "Only non-empty summaries should appear");
    }

    #[test]
    fn test_format_episodic_all_empty_returns_none() {
        let summaries = vec![make_summary("", 5), make_summary("", 10)];
        assert!(format_episodic_for_injection(&summaries, 5000).is_none());
    }

    // -- S1: source label in headers ------------------------------------------

    #[test]
    fn test_format_episodic_uses_source_label_in_header() {
        let summaries = vec![
            make_summary_with_label("Web session.", 5, Some("User chat")),
            make_summary_with_label("Telegram session.", 10, Some("Telegram chat")),
        ];
        let result = format_episodic_for_injection(&summaries, 5000).unwrap();
        // #1106: header format is `**<label> — session <id8> (last active: ...)`
        assert!(
            result.contains("**User chat — session "),
            "Should use 'User chat' label (got: {result})"
        );
        assert!(
            result.contains("**Telegram chat — session "),
            "Should use 'Telegram chat' label (got: {result})"
        );
    }

    // -- #1106: regression -- session_id is included in every entry's header --

    /// Regression for #1106 — every labelled episodic entry must carry its
    /// session_id (truncated to the first 8 chars of the UUID) in the
    /// header so the agent can directly feed it into `read_session` without
    /// first calling `list_my_sessions` to map labels back to ids.
    ///
    /// Pre-fix, `format_episodic_for_injection` emitted
    /// `**<label> (last active: <date>)**\n<summary>` with no session
    /// handle. This test fails on that shape: it builds three summaries
    /// across mixed session types (user-facing, Telegram, DM), each with
    /// distinct session_ids, and asserts every one of those ids appears as
    /// its 8-char prefix in the formatted output.
    #[test]
    fn test_format_episodic_includes_session_id_in_each_entry() {
        let summaries = vec![
            make_summary_with_label("Web session content.", 5, Some("User chat")),
            make_summary_with_label("Telegram session content.", 10, Some("Telegram chat")),
            make_summary_with_label("DM session content.", 15, Some("DM with bob")),
        ];
        let result = format_episodic_for_injection(&summaries, 5000).unwrap();

        for summary in &summaries {
            let id_prefix = &summary.session_id.0.to_string()[..8];
            assert!(
                result.contains(id_prefix),
                "Formatted episodic memory must contain session_id prefix {id_prefix} \
                 for summary {:?}. Without it, agents cannot dereference an episodic \
                 entry into a concrete session_id for read_session (#1106). Got:\n{result}",
                summary.summary
            );
        }

        // And specifically each must appear adjacent to its own label, not
        // merely somewhere in the output — guards against accidental shape
        // changes that would make the id present but unparseable.
        let web_id_prefix = &summaries[0].session_id.0.to_string()[..8];
        let tg_id_prefix = &summaries[1].session_id.0.to_string()[..8];
        let dm_id_prefix = &summaries[2].session_id.0.to_string()[..8];
        assert!(result.contains(&format!("**User chat — session {web_id_prefix} ")));
        assert!(result.contains(&format!("**Telegram chat — session {tg_id_prefix} ")));
        assert!(result.contains(&format!("**DM with bob — session {dm_id_prefix} ")));
    }

    // -- S2: defense-in-depth: entries without source_label are skipped --------

    #[test]
    fn test_format_episodic_skips_no_source_label() {
        let summaries = vec![
            make_summary_with_label("Labelled entry.", 5, Some("User chat")),
            make_summary_with_label("No label entry.", 10, None),
            make_summary_with_label("Empty label entry.", 15, Some("")),
        ];
        let result = format_episodic_for_injection(&summaries, 5000).unwrap();
        assert!(result.contains("Labelled entry."));
        assert!(
            !result.contains("No label entry."),
            "Entries without source_label should be filtered out"
        );
        assert!(
            !result.contains("Empty label entry."),
            "Entries with empty source_label should be filtered out"
        );
    }

    #[test]
    fn test_format_episodic_all_missing_labels_returns_none() {
        let summaries = vec![
            make_summary_with_label("Entry A.", 5, None),
            make_summary_with_label("Entry B.", 10, None),
        ];
        assert!(
            format_episodic_for_injection(&summaries, 5000).is_none(),
            "All entries without labels should result in None"
        );
    }

    // -- S4: integration test (DB -> format -> inject) -------------------------

    /// Integration test: insert summaries into a real (in-memory) SQLite store,
    /// load them, format them, and verify the episodic content that would be
    /// injected into the context window.
    #[test]
    fn test_integration_db_to_formatted_injection() {
        use alms_session::Session;
        use alms_session::sqlite::SqliteStore;

        let store = SqliteStore::open_in_memory().unwrap();
        let agent_id = AgentId::new();

        // Create three sessions from different channels.
        let s_web = Session::new(agent_id, "web-chat-1");
        let s_tg = Session::new(agent_id, "telegram_bot_123");
        let s_current = Session::new(agent_id, "web-chat-2");
        store.save_session(&s_web).unwrap();
        store.save_session(&s_tg).unwrap();
        store.save_session(&s_current).unwrap();

        // Insert summaries with source labels (as the generation code would).
        store
            .upsert_session_summary(
                agent_id,
                s_web.id,
                "Debugged CORS issue in gateway config.",
                None,
                Some("User chat"),
            )
            .unwrap();
        std::thread::sleep(std::time::Duration::from_millis(10));
        store
            .upsert_session_summary(
                agent_id,
                s_tg.id,
                "Discussed deployment on VPS.",
                None,
                Some("Telegram chat"),
            )
            .unwrap();

        // Load summaries excluding the current session.
        let summaries = store
            .load_session_summaries(agent_id, 50, Some(&s_current.id))
            .unwrap();
        assert_eq!(
            summaries.len(),
            2,
            "Should load 2 summaries (current excluded)"
        );

        // Format for injection.
        let formatted =
            format_episodic_for_injection(&summaries, 5000).expect("Should produce formatted text");

        // Verify structure.  I8: output wrapped in XML tags.
        assert!(
            formatted.starts_with("<episodic_memory>\n[Your conversation history across sessions"),
            "Should start with XML tag and header"
        );
        assert!(
            formatted.ends_with("</episodic_memory>"),
            "Should end with closing XML tag"
        );
        // #1106: header format is `**<label> — session <id8> (last active: ...)`.
        assert!(
            formatted.contains("**Telegram chat — session "),
            "Telegram summary should have correct source label (got: {formatted})"
        );
        assert!(
            formatted.contains("**User chat — session "),
            "Web summary should have correct source label (got: {formatted})"
        );
        // Verify the actual 8-char session_id prefixes are present in the output.
        let web_id_prefix = &s_web.id.0.to_string()[..8];
        let tg_id_prefix = &s_tg.id.0.to_string()[..8];
        assert!(
            formatted.contains(&format!(
                "**User chat — session {web_id_prefix} (last active:"
            )),
            "Web entry must include its session_id prefix"
        );
        assert!(
            formatted.contains(&format!(
                "**Telegram chat — session {tg_id_prefix} (last active:"
            )),
            "Telegram entry must include its session_id prefix"
        );
        assert!(
            formatted.contains("Debugged CORS issue"),
            "Web summary content should be present"
        );
        assert!(
            formatted.contains("Discussed deployment"),
            "Telegram summary content should be present"
        );

        // Verify ordering: most recent (Telegram, inserted second) should appear first.
        let tg_pos = formatted.find("Discussed deployment").unwrap();
        let web_pos = formatted.find("Debugged CORS").unwrap();
        assert!(
            tg_pos < web_pos,
            "Most recent summary (Telegram) should appear before older one (web)"
        );

        // Verify that DM sessions WITH a proper source label ARE included.
        let s_dm = Session::new(agent_id, "dm:alice:bob");
        store.save_session(&s_dm).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(10));
        store
            .upsert_session_summary(
                agent_id,
                s_dm.id,
                "Discussed project architecture with bob.",
                None,
                Some("DM with bob"),
            )
            .unwrap();

        let summaries2 = store
            .load_session_summaries(agent_id, 50, Some(&s_current.id))
            .unwrap();
        assert_eq!(
            summaries2.len(),
            3,
            "Should load 3 summaries (web + tg + dm)"
        );

        let formatted2 = format_episodic_for_injection(&summaries2, 5000)
            .expect("Should produce text including DM entry");
        assert!(
            formatted2.contains("Discussed project architecture with bob"),
            "DM entry with source_label should be included"
        );
        // #1106: DM header also carries the session_id prefix.
        let dm_id_prefix = &s_dm.id.0.to_string()[..8];
        assert!(
            formatted2.contains(&format!(
                "**DM with bob — session {dm_id_prefix} (last active:"
            )),
            "DM entry should have correct source label header with session_id (got: {formatted2})"
        );
        // Three labelled entries should produce headers.
        let header_count = formatted2.matches("(last active:").count();
        assert_eq!(
            header_count, 3,
            "All three labelled entries should produce headers"
        );

        // Defense-in-depth: entries WITHOUT source_label are still filtered out.
        // Simulate a corrupt or manually-inserted row with no label.
        let s_orphan = Session::new(agent_id, "orphan-session");
        store.save_session(&s_orphan).unwrap();
        store
            .upsert_session_summary(
                agent_id,
                s_orphan.id,
                "Orphan content that should not appear.",
                None,
                None,
            )
            .unwrap();

        let summaries3 = store
            .load_session_summaries(agent_id, 50, Some(&s_current.id))
            .unwrap();
        assert_eq!(summaries3.len(), 4);

        let formatted3 = format_episodic_for_injection(&summaries3, 5000)
            .expect("Should still produce text from labelled entries");
        assert!(
            !formatted3.contains("Orphan content that should not appear"),
            "Entry without source_label must be filtered out"
        );
        // Only three labelled entries should produce headers.
        let header_count3 = formatted3.matches("(last active:").count();
        assert_eq!(
            header_count3, 3,
            "Only labelled entries should produce headers"
        );
    }

    // -- extract_dm_peer -------------------------------------------------------

    #[tokio::test]
    async fn test_concurrent_summary_race() {
        use alms_session::Session;

        let store = alms_session::SqliteStore::open_in_memory().unwrap();
        let session_manager = std::sync::Arc::new(
            SessionManager::with_store(alms_session::SessionConfig::default(), store).unwrap(),
        );
        let store = session_manager.store().unwrap().clone();
        let agent_id = AgentId::new();
        let s = Session::new(agent_id, "web-chat-race");
        store.save_session(&s).unwrap();

        let llm = LlmClient::new(crate::llm_types::LlmConfig {
            mock: true,
            ..Default::default()
        })
        .unwrap();

        let req_a = PersistSummaryRequest {
            mode: RunSummaryMode::Heuristic,
            agent_id,
            session_id: s.id,
            run_id: RunId::new(),
            run_input: "Input A".to_string(),
            run_output: "Output A".to_string(),
            run_reasoning: None,
            context_id: "web-chat-race".to_string(),
            summary_model: None,
            agent_name: "myagent".to_string(),
            summary_max_tokens: 1000,
            prior_turns: Vec::new(),
        };

        let req_b = PersistSummaryRequest {
            mode: RunSummaryMode::Heuristic,
            agent_id,
            session_id: s.id,
            run_id: RunId::new(),
            run_input: "Input B".to_string(),
            run_output: "Output B".to_string(),
            run_reasoning: None,
            context_id: "web-chat-race".to_string(),
            summary_model: None,
            agent_name: "myagent".to_string(),
            summary_max_tokens: 1000,
            prior_turns: Vec::new(),
        };

        let handle_a = tokio::spawn({
            let sm = session_manager.clone();
            let llm = llm.clone();
            async move {
                generate_and_persist_summary(&sm, &llm, req_a).await;
            }
        });

        let handle_b = tokio::spawn({
            let sm = session_manager.clone();
            let llm = llm.clone();
            async move {
                generate_and_persist_summary(&sm, &llm, req_b).await;
            }
        });

        let _ = tokio::join!(handle_a, handle_b);

        let final_summary = store.load_session_summary(agent_id, s.id).unwrap().unwrap();
        println!("Concurrent race final summary: {}", final_summary.summary);

        assert!(
            final_summary.summary.contains("Input A") && final_summary.summary.contains("Input B"),
            "Race condition lost one of the summaries! got: {}",
            final_summary.summary
        );
    }

    // -- coalescing a burst of runs (DM bounces) ---------------------------

    fn dm_turn(input: &str, output: &str, reasoning: Option<&str>) -> PersistSummaryRequest {
        PersistSummaryRequest {
            mode: RunSummaryMode::Llm,
            agent_id: AgentId(uuid::Uuid::nil()),
            session_id: SessionId(uuid::Uuid::nil()),
            run_id: RunId::new(),
            run_input: input.into(),
            run_output: output.into(),
            run_reasoning: reasoning.map(str::to_string),
            context_id: "dm:buddy:tester".into(),
            summary_model: None,
            agent_name: "tester".into(),
            summary_max_tokens: 1000,
            prior_turns: Vec::new(),
        }
    }

    #[test]
    fn coalescing_nothing_or_one_request_changes_nothing() {
        assert!(coalesce_summary_requests(Vec::new()).is_none());
        let only = dm_turn("hi", "thinking... hello", Some("thinking..."));
        let run_id = only.run_id;
        let merged = coalesce_summary_requests(vec![only]).unwrap();
        assert_eq!(merged.run_id, run_id);
        assert_eq!(merged.run_output, "thinking... hello");
        assert_eq!(
            merged.run_reasoning.as_deref(),
            Some("thinking..."),
            "a single request still strips its own reasoning downstream"
        );
    }

    #[test]
    fn coalescing_keeps_every_turn_in_order_under_the_newest_run() {
        let first = dm_turn("three hearts", "and nine brains", None);
        let second = dm_turn("correction: one brain", "trace", Some("trace"));
        let third = dm_turn("distributed control", "agreed", None);
        let newest = third.run_id;

        let merged = coalesce_summary_requests(vec![first, second, third]).unwrap();

        assert_eq!(
            merged.run_id, newest,
            "last_run_id must name the newest run"
        );
        assert_eq!(merged.run_input, "distributed control", "the newest turn");
        assert_eq!(merged.run_output, "agreed");
        assert_eq!(
            merged.prior_turns,
            vec![
                SummaryTurn {
                    input: "three hearts".into(),
                    output: "and nine brains".into(),
                },
                SummaryTurn {
                    input: "correction: one brain".into(),
                    output: String::new(),
                },
            ],
            "each message keeps its own reply, a reasoning-only one as empty"
        );
        assert_eq!(merged.context_id, "dm:buddy:tester");
    }

    fn turns_params(turns: &[(String, String)]) -> SummaryParams {
        let (last_in, last_out) = turns.last().unwrap().clone();
        SummaryParams {
            prior_turns: turns[..turns.len() - 1]
                .iter()
                .map(|(input, output)| SummaryTurn {
                    input: input.clone(),
                    output: output.clone(),
                })
                .collect(),
            run_input: last_in,
            run_output: last_out,
            context_id: "dm:buddy:tester".into(),
            agent_name: "tester".into(),
            ..llm_params(None)
        }
    }

    /// Tim's B1 on #217: a batch must not share one 2000-byte cut that keeps
    /// its oldest bytes. The newest turn reaches the summarizer, each
    /// message next to its reply, and dropped turns are counted.
    #[tokio::test]
    async fn a_long_batch_reaches_the_summarizer_newest_first_and_paired() {
        let llm = ScriptedLlm::always(Canned::json(
            200,
            completion_body(Some("They traded facts."), None, "stop"),
        ))
        .await;
        let turns: Vec<(String, String)> = (0..12)
            .map(|i| {
                (
                    format!("MSG{i:02} {}", "m".repeat(1800)),
                    format!("REPLY{i:02} {}", "r".repeat(1800)),
                )
            })
            .collect();
        let total: usize = turns.iter().map(|(a, b)| a.len() + b.len()).sum();
        assert!(
            total > 2000 * MAX_BUDGETED_TURNS,
            "the batch overflows the whole budget"
        );

        let summary = generate_session_summary(&scripted_client(&llm), &turns_params(&turns)).await;
        assert_eq!(summary.as_deref(), Some("They traded facts."));

        let body: serde_json::Value = serde_json::from_str(&llm.request_bodies().await[0]).unwrap();
        let prompt = body["messages"][1]["content"].as_str().unwrap();
        assert!(
            prompt.contains("MSG11") && prompt.contains("REPLY11"),
            "newest turn kept"
        );
        assert!(
            prompt.contains("MSG00") && prompt.contains("REPLY00"),
            "the opening turn kept too"
        );
        assert!(prompt.contains("MSG10"), "then the newest others");
        assert!(!prompt.contains("MSG05"), "the middle is what goes");
        assert!(prompt.contains("turns omitted]"), "{prompt:.200}");
        let marker = prompt.find("turns omitted]").unwrap();
        let (m0, m10, r10, m11) = (
            prompt.find("MSG00").unwrap(),
            prompt.find("MSG10").unwrap(),
            prompt.find("REPLY10").unwrap(),
            prompt.find("MSG11").unwrap(),
        );
        assert!(
            m0 < marker && marker < m10,
            "the gap sits where the turns were"
        );
        assert!(m10 < r10 && r10 < m11, "each reply right after its message");
        assert!(
            !prompt.contains("\n---\n"),
            "turns are separated lightly, not as sections: {prompt:.300}"
        );
        assert!(prompt.contains("buddy's message:") && prompt.contains("tester's response:"));
    }

    /// One omitted turn is "1 turn".
    #[test]
    fn a_single_omitted_turn_is_singular() {
        let turns: Vec<(String, String)> = (0..3)
            .map(|i| {
                (
                    format!("M{i} {}", "m".repeat(1150)),
                    format!("R{i} {}", "r".repeat(1150)),
                )
            })
            .collect();
        let pairs: Vec<(&str, &str)> = turns
            .iter()
            .map(|(a, b)| (a.as_str(), b.as_str()))
            .collect();
        let rendered = render_turns(&pairs, "in", "out");
        assert!(rendered.contains("[1 turn omitted]"), "{rendered:.300}");
        assert!(rendered.contains("M0 ") && rendered.contains("M2 ") && !rendered.contains("M1 "));
    }

    /// A batch says "interactions"; a single run keeps "interaction".
    #[tokio::test]
    async fn a_batch_is_introduced_as_interactions() {
        let llm = ScriptedLlm::always(Canned::json(
            200,
            completion_body(Some("ok summary"), None, "stop"),
        ))
        .await;
        let turns: Vec<(String, String)> =
            (0..2).map(|i| (format!("m{i}"), format!("r{i}"))).collect();
        let params = SummaryParams {
            existing_summary: Some("Earlier they met.".into()),
            ..turns_params(&turns)
        };
        generate_session_summary(&scripted_client(&llm), &params).await;
        let body: serde_json::Value = serde_json::from_str(&llm.request_bodies().await[0]).unwrap();
        let prompt = body["messages"][1]["content"].as_str().unwrap();
        assert!(
            prompt.contains("New interactions to incorporate:"),
            "{prompt}"
        );
    }

    /// The heuristic records every turn of a batch, one line each.
    #[test]
    fn a_batch_writes_one_heuristic_line_per_turn() {
        let turns: Vec<(String, String)> = (0..3)
            .map(|i| (format!("msg {i}"), format!("reply {i}")))
            .collect();
        let params = SummaryParams {
            mode: RunSummaryMode::Heuristic,
            ..turns_params(&turns)
        };
        assert_eq!(
            generate_heuristic(&params).unwrap(),
            "\"msg 0\" -> \"reply 0\"\n\"msg 1\" -> \"reply 1\"\n\"msg 2\" -> \"reply 2\""
        );
    }
}
