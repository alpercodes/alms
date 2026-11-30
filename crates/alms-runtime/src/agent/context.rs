// SPDX-License-Identifier: Apache-2.0

use crate::context::{
    ContextBuilder, ESTIMATED_BYTES_PER_TOKEN, HISTORY_RESERVE, estimate_session_message_tokens,
    estimate_tokens, is_stripped_display_marker,
};
use crate::events::PHASE_SUMMARIZING;
use crate::llm_types::*;
use alms_core::AlmsResult;
use alms_core::config::RunSummaryMode;
use alms_session::{ContextSummary, Role as SessionRole, SessionManager};
use tracing::{debug, error, info, warn};

use super::AgentRuntime;

/// Granularity of the workspace prompt budget, in bytes.
///
/// The budget is rounded down to a whole step so that, under budget pressure,
/// a truncated file in an unchanged workspace is cut in the same place from
/// one run to the next. Without it, every turn's input length moved the cut
/// by a few bytes, and an agent whose files were being cut missed the
/// system-block prompt cache on every message. Each byte of input moves the
/// unrounded budget by about half a byte, so two inputs d bytes apart land on
/// different steps about d / 2 KiB of the time: a few hundred bytes rarely
/// matters, 2 KiB always does.
const WORKSPACE_BUDGET_STEP_BYTES: usize = 1024;

/// The first request of a run, and the workspace budget every system-prompt
/// rebuild in that run must reuse.
pub(crate) struct BuiltContext {
    pub(crate) messages: Vec<LlmMessage>,
    pub(crate) workspace_budget_bytes: usize,
}

/// Whether a DM-session row is one both participants see: text that is
/// not a reasoning row. See the compaction transcript in
/// `AgentRuntime::maybe_summarize`.
fn is_shared_dm_message(msg: &alms_session::Message) -> bool {
    let is_text = matches!(msg.content, alms_session::Content::Text(_));
    let is_reasoning = msg
        .metadata
        .as_ref()
        .and_then(|m| m.get("message_type"))
        .and_then(|v| v.as_str())
        == Some("reasoning");
    is_text && !is_reasoning
}

impl AgentRuntime {
    /// [`Self::assemble_system_prompt_with_budget`] at the budget a run with
    /// no input, history or episodic block would get. Test-only: the runtime
    /// always passes the budget [`Self::build_context_with_budget`] computed.
    #[cfg(test)]
    pub(crate) fn assemble_system_prompt(&self, base_prompt: &str, include_user: bool) -> String {
        let fixed_prompt = self.fixed_system_prompt_for_budget(base_prompt, None);
        let budget_bytes = self.workspace_prompt_budget_bytes(&fixed_prompt, 0);
        self.assemble_system_prompt_with_budget(base_prompt, include_user, budget_bytes)
    }

    /// Assemble the full system prompt for a given stage, appending workspace
    /// files if attached.
    ///
    /// Order is `{base_prompt}\n\n{workspace_prefix}` so the foundational
    /// role/identity prompt comes first and agent-specific personalization
    /// (personality / goals / user / memories) follows. This matches common
    /// LLM prompting practice (role/identity first, personalization later)
    /// and puts the most specific instructions nearer the end of the system
    /// block.
    ///
    /// Note: this swap is structurally cleaner but does not in itself improve
    /// Anthropic prompt-cache hit rates. The cache breakpoint in
    /// `anthropic.rs` attaches `cache_control` to the entire trailing system
    /// block atomically, so any byte drift inside that block (workspace
    /// updates, memory edits) invalidates the cached prefix regardless of
    /// internal order.
    ///
    /// When `include_user` is false, `user.md` is omitted from the workspace
    /// prefix. This is used for non-user-facing sessions — the contexts
    /// [`Self::is_user_facing_context`] rejects, which is the one place the
    /// list is written down.
    ///
    /// `workspace_budget_bytes` is the run's budget from
    /// [`Self::build_context_with_budget`]. Every call in a run passes the same
    /// value, so an unchanged workspace produces the same bytes on the first
    /// request and on every tool-loop rebuild. A file that does not fit whole is
    /// windowed. A file the budget cut is reported once per run as a
    /// `WORKSPACE_PROMPT_TRUNCATED` warning; a `memories.md` that is only past
    /// its fixed window is not.
    pub(crate) fn assemble_system_prompt_with_budget(
        &self,
        base_prompt: &str,
        include_user: bool,
        workspace_budget_bytes: usize,
    ) -> String {
        if let Some(ref ws) = self.workspace {
            let (prefix, truncations) = ws.build_system_prompt_prefix_with_budget_and_truncations(
                include_user,
                workspace_budget_bytes,
            );
            self.emit_workspace_prompt_truncations(ws, truncations);
            if prefix.is_empty() {
                base_prompt.to_string()
            } else {
                format!("{}\n\n{}", base_prompt, prefix)
            }
        } else {
            base_prompt.to_string()
        }
    }

    fn emit_workspace_prompt_truncations(
        &self,
        workspace: &crate::workspace::AgentWorkspace,
        truncations: Vec<crate::workspace::WorkspacePromptTruncation>,
    ) {
        for truncation in truncations {
            if !workspace.mark_truncation_warning_reported(truncation.file) {
                continue;
            }

            let agent_name = self.agent_name.as_deref().unwrap_or("unnamed agent");
            let message = format!(
                "Workspace file {} for agent {agent_name} contains {} bytes and exceeds the {} bytes available to it in this run's prompt budget. A partial window is included to preserve conversation history, and whole-file writes are refused until a complete view is available.",
                truncation.file.filename(),
                truncation.total_bytes,
                truncation.injection_limit_bytes,
            );
            warn!(
                agent_id = %self.agent_id.0,
                agent_name = %agent_name,
                file = truncation.file.filename(),
                total_bytes = truncation.total_bytes,
                injection_limit_bytes = truncation.injection_limit_bytes,
                "Truncated workspace file in system prompt to preserve conversation history"
            );
            if let Some(sender) = &self.event_sender {
                let _ = sender.send(crate::events::RuntimeEvent::Warning {
                    code: "WORKSPACE_PROMPT_TRUNCATED".to_string(),
                    message,
                    source_agent: None,
                });
            }
        }
    }

    /// The non-workspace part of the largest system prompt this run can send:
    /// the base prompt, the `tool_loop` guidance every rebuild adds, and the
    /// DM addendum when there is one. Only measured, never sent.
    pub(crate) fn fixed_system_prompt_for_budget(
        &self,
        base_prompt: &str,
        dm_peer: Option<&str>,
    ) -> String {
        let mut fixed_prompt = base_prompt.to_string();
        fixed_prompt.push_str("\n\n");
        // Reserve continuation guidance now so rebuilds can keep the same
        // workspace allocation when they add it after the first tool batch.
        fixed_prompt.push_str(&self.config.prompts.tool_loop);
        if let Some(peer) = dm_peer {
            fixed_prompt.push_str(&Self::dm_addendum(peer));
        }
        fixed_prompt
    }

    /// The byte budget for workspace file contents in one run's system prompt:
    /// half of what `max_input_tokens` leaves after `fixed_system_prompt`,
    /// `other_context_tokens` and two history reserves, rounded down to a
    /// whole [`WORKSPACE_BUDGET_STEP_BYTES`].
    pub(crate) fn workspace_prompt_budget_bytes(
        &self,
        fixed_system_prompt: &str,
        other_context_tokens: usize,
    ) -> usize {
        // Keep one reserve for ContextBuilder and one for history itself;
        // workspace files can use only half of the remaining headroom.
        let fixed_overhead = estimate_tokens(fixed_system_prompt)
            .saturating_add(other_context_tokens)
            .saturating_add(HISTORY_RESERVE.saturating_mul(2));
        let headroom_tokens = self
            .config
            .context_config
            .max_input_tokens
            .saturating_sub(fixed_overhead)
            / 2;
        let budget_bytes = headroom_tokens.saturating_mul(ESTIMATED_BYTES_PER_TOKEN);
        budget_bytes - budget_bytes % WORKSPACE_BUDGET_STEP_BYTES
    }

    /// Returns true if the given context_id represents a user-facing session
    /// (web chat, Telegram, etc.) where `user.md` should be included in the
    /// system prompt.  Non-user-facing contexts — the prefixes listed in the
    /// body — return false.
    ///
    /// This is a **policy** over context types, not a classification of
    /// them. `alms_core::classify_session_type` is the single source of
    /// truth for *what type a context id is*, and its doc tells callers not
    /// to keep their own prefix checks — that directive is about the type
    /// mapping, and this function does not compete with it. What this
    /// decides is *which types get `user.md`*, exactly as the gateway's
    /// `is_internal_context_id` decides which types receive user-facing
    /// notifications. Those are two policies over the same types, they are
    /// free to disagree (a `job_` session gets no `user.md` but does show in
    /// the sidebar), and folding either into the classifier would turn a
    /// type into a policy. Keep them separate.
    ///
    /// NOTE: This function is **default-open** — unknown context_id prefixes
    /// are treated as user-facing.  When adding a new non-user-facing context
    /// type, add its prefix to the exclusion list below, and nowhere else:
    /// every other mention of "non-user-facing" in this crate points here
    /// rather than repeating the list.  `episodic:` is the cautionary tale:
    /// the prefix was reserved (#372) three days after this list was written
    /// and fell through to injection until it was added.
    pub(crate) fn is_user_facing_context(context_id: &str) -> bool {
        // These prefixes indicate non-user-facing sessions.
        !(context_id.starts_with("dm:")
            || context_id.starts_with("subagent_")
            || context_id.starts_with("job_")
            || context_id.starts_with("notifications:")
            || context_id.starts_with("episodic:"))
    }

    /// [`Self::build_context_with_budget`] without the workspace budget, for
    /// tests that only inspect the first request.
    #[cfg(test)]
    pub(crate) async fn build_context(
        &self,
        session_manager: &SessionManager,
        session_id: &alms_core::SessionId,
        context_id: &str,
        input: &str,
    ) -> AlmsResult<Vec<LlmMessage>> {
        self.build_context_with_budget(session_manager, session_id, context_id, input)
            .await
            .map(|built| built.messages)
    }

    /// Build context window for LLM using ContextBuilder.
    ///
    /// For the `compact` strategy (renamed from `sliding-summary` in
    /// #869) this is async because it may call the LLM to compress
    /// old messages into a rolling summary.
    ///
    /// For DM sessions (context_id starts with `"dm:"`), perspective mapping is
    /// applied: messages from this agent become `Role::Assistant` so the LLM
    /// sees them as its own previous responses.
    ///
    /// This is also where the run's workspace budget is computed, once, and
    /// returned in [`BuiltContext`] so every tool-loop rebuild reuses it. It
    /// depends on the configuration, the input and whether the run has an
    /// episodic block, but not on history, so a long session does not
    /// squeeze the workspace files.
    pub(crate) async fn build_context_with_budget(
        &self,
        session_manager: &SessionManager,
        session_id: &alms_core::SessionId,
        context_id: &str,
        input: &str,
    ) -> AlmsResult<BuiltContext> {
        let include_user = Self::is_user_facing_context(context_id);

        // Start the run with no record of what the agent has been shown of
        // its workspace (#1310). The budget-aware prompt assembly below
        // immediately refills it for every file it injects, so the effect is
        // to scope the record to this run: a view recorded by a previous run
        // must not authorise a whole-file `workspace_write` in this one,
        // where that run's context is gone. `user.md` is the case that makes
        // this observable — it is injected only for user-facing contexts, so
        // without the reset a webchat run could license a DM run's blind
        // replacement of it.
        if let Some(ref ws) = self.workspace {
            ws.forget_shown_files();
        }

        let dm_peer = if self.dm_implicit_reply && context_id.starts_with("dm:") {
            self.dm_peer_name(context_id)
        } else {
            None
        };

        let history = match session_manager.get_context_history(*session_id) {
            Ok(h) => h,
            Err(e) => {
                error!(session_id = ?session_id, error = %e, "Failed to load session history — running without context");
                Vec::new()
            }
        };

        // Load episodic summaries from other sessions when enabled.
        // This gives the agent cross-session awareness — it can see what it was
        // doing in other conversations without re-reading full transcripts.
        //
        // Loaded BEFORE the `maybe_summarize` call (PR #1012 / Codex review
        // medium #2) so the trigger threshold can subtract its token cost
        // from the available context window. Otherwise a large episodic
        // block could push assembled history above `history_budget` and
        // cause `build_compact` to start dropping messages verbatim
        // before `maybe_summarize` ever fired.
        //
        // Never on a subagent run (#1278). This restores the symmetry the
        // write side has always had: `derive_source_label` returns `None`
        // for a `subagent_` context and both writers early-return on it, so
        // no `session_summaries` row is ever *created* for a subagent
        // session. The read side had no such gate, and #1278 made that
        // matter: a named subagent now runs under the invoked agent's
        // registry id, so `load_session_summaries(self.agent_id)` — which
        // filters on `agent_id` alone — would inject the invoked agent's
        // summaries of its own operator chats, Telegram threads, DMs
        // (labelled `DM with <peer>`) and scheduled jobs into a context
        // whose output goes back verbatim to the invoking parent as the
        // `invoke_agent` result.
        //
        // That is not a check being crossed so much as one being routed
        // around: every session-reading *tool* is agent-scoped
        // (`read_session`, `list_my_sessions`, `read_messages`,
        // `read_subagent_session`), and the context builder is the one
        // reader with no boundary at all. Gating here is also the cheap
        // direction — `run_summary_mode` defaults to `Llm`, so this fired
        // on stock configuration and spent `run_summary_budget` (15% of
        // `max_input_tokens`) on every named subagent run.
        //
        // Keyed on the run's own `context_id`, not on the agent, so it
        // covers ephemeral subagents identically and needs no knowledge of
        // how the session was filed.
        let is_subagent_run = alms_core::classify_session_type(context_id) == "subagent";
        let episodic_text: Option<String> = if self.config.context_config.run_summary_mode
            != RunSummaryMode::Off
            && !is_subagent_run
        {
            self.load_episodic_summaries(session_manager, session_id)
        } else {
            None
        };

        let fixed_system_prompt =
            self.fixed_system_prompt_for_budget(&self.config.system_prompt, dm_peer.as_deref());
        // Charge an episodic block at its ceiling, `run_summary_budget`, not
        // at its length. The block is rebuilt from the other sessions'
        // summaries on every run, so its length changes from turn to turn,
        // and charging that would move a truncated file's cut with it. The
        // formatter fits the block within the ceiling, framing included.
        let episodic_tokens = if episodic_text
            .as_deref()
            .is_some_and(|text| !text.is_empty())
        {
            self.config.context_config.run_summary_budget
        } else {
            0
        };
        let other_context_tokens = estimate_tokens(input).saturating_add(episodic_tokens);
        let workspace_budget_bytes =
            self.workspace_prompt_budget_bytes(&fixed_system_prompt, other_context_tokens);
        let mut system_prompt = self.assemble_system_prompt_with_budget(
            &self.config.system_prompt,
            include_user,
            workspace_budget_bytes,
        );

        // For peer-triggered DM runs, append the implicit-reply addendum
        // (`dm_recipient.md`): the agent's final message text is delivered
        // to the peer automatically by the gateway's DM completion gate
        // (#1154) — no tool call required. The peer is selected only when the
        // same defense-in-depth gate used by delivery accepts this run.
        if let Some(peer) = dm_peer {
            system_prompt.push_str(&Self::dm_addendum(&peer));
            debug!(
                peer = %peer,
                context_id = %context_id,
                "Injected DM recipient system prompt"
            );
        }

        // For the `compact` strategy (formerly `sliding-summary`, #869),
        // attempt to compress old messages before building context. On
        // failure we log a warning and fall back (None summary → verbatim
        // tail, same as truncate). The legacy `"sliding-summary"` value
        // is accepted as a back-compat alias here so a hand-edited config
        // that bypassed both rewrite paths still routes through the
        // summariser.
        let strategy = self.config.context_config.strategy.as_str();
        let summary_text: Option<String> = if strategy == "compact" || strategy == "sliding-summary"
        {
            self.emit_status(PHASE_SUMMARIZING, None);
            let current = session_manager.get_summary(*session_id).unwrap_or_default();
            // PR #1012 / Codex review medium #2: derive the compaction
            // trigger from the EFFECTIVE history budget, not the raw
            // `max_input_tokens`. The non-history overhead — system
            // prompt, current input, episodic block, plus the same
            // `HISTORY_RESERVE` reserve `ContextBuilder` uses — must be
            // subtracted so `maybe_summarize` fires before
            // `build_compact` starts dropping messages by token budget.
            // Mirrors the calculation in `ContextBuilder::build_with_perspective`.
            //
            // PR #1012 / Tim review item 4: `HISTORY_RESERVE` is imported
            // from `crate::context` so the trigger threshold and the
            // builder budget cannot silently desync if a future edit
            // bumps the reserve in one file but not the other.
            let system_tokens = estimate_tokens(&system_prompt);
            let input_tokens = estimate_tokens(input);
            let episodic_tokens = episodic_text
                .as_deref()
                .filter(|s| !s.is_empty())
                .map(|t| estimate_tokens(t) + 4)
                .unwrap_or(0);
            let overhead_tokens = system_tokens + input_tokens + episodic_tokens + HISTORY_RESERVE;
            match self
                .maybe_summarize(
                    session_manager,
                    *session_id,
                    &history,
                    current,
                    overhead_tokens,
                    context_id.starts_with("dm:"),
                )
                .await
            {
                Ok(s) => Some(s.text).filter(|t| !t.is_empty()),
                Err(e) => {
                    warn!(
                        "Compact-strategy compression failed, falling back to truncation: {}",
                        e
                    );
                    None
                }
            }
        } else {
            None
        };

        // Wire the agent's workspace root into the builder so that
        // `session_msg_to_llm` can detect tool-result messages that
        // reference a swept spill file (#921 review fix #3) and swap the
        // recovery hint for an "expired" notice.
        let builder = ContextBuilder::new(self.config.context_config.clone())
            .with_workspace_root(self.workspace_root_for_truncate());

        // For DM sessions, apply perspective mapping so the LLM sees its own
        // previous messages as Role::Assistant instead of Role::User.
        let perspective = if context_id.starts_with("dm:") {
            if let Some(ref name) = self.agent_name {
                debug!(
                    agent_name = %name,
                    context_id = %context_id,
                    "Applying perspective mapping for DM session"
                );
                Some(name.as_str())
            } else {
                warn!(
                    context_id = %context_id,
                    "DM session detected but agent_name not set — perspective mapping skipped"
                );
                None
            }
        } else {
            None
        };

        Ok(BuiltContext {
            messages: builder.build_with_perspective(
                &system_prompt,
                &history,
                input,
                summary_text.as_deref(),
                perspective,
                episodic_text.as_deref(),
            ),
            workspace_budget_bytes,
        })
    }

    /// Load episodic summaries from other sessions and format them for
    /// injection into the context window.
    ///
    /// Returns `None` when no summaries are available, the feature is off,
    /// or no SQLite store is configured.
    fn load_episodic_summaries(
        &self,
        session_manager: &SessionManager,
        current_session_id: &alms_core::SessionId,
    ) -> Option<String> {
        let budget = self.config.context_config.run_summary_budget;

        // S5: Derive the DB limit from the budget instead of a hardcoded 50.
        // A typical formatted entry is ~50-100 tokens.  We use a conservative
        // 30 tokens-per-entry estimate (plus some margin) so we fetch enough
        // rows but avoid pulling far more than the formatter can use.
        const MIN_TOKENS_PER_ENTRY: usize = 30;
        const MARGIN: usize = 5;
        let db_limit = (budget / MIN_TOKENS_PER_ENTRY) + MARGIN;

        let summaries = match session_manager.load_session_summaries(
            self.agent_id,
            db_limit,
            Some(current_session_id),
        ) {
            Ok(s) => s,
            Err(e) => {
                warn!("Failed to load episodic summaries: {e}");
                return None;
            }
        };

        if summaries.is_empty() {
            debug!(
                agent_id = %self.agent_id.0,
                session_id = %current_session_id.0,
                db_limit = db_limit,
                has_store = session_manager.store().is_some(),
                "No episodic summaries found for this agent"
            );
            return None;
        }

        // S3: Subtract 4 tokens from the budget to account for the per-message
        // overhead that build_with_perspective adds when injecting the episodic
        // text as a system message (+4 for message framing).
        let effective_budget = budget.saturating_sub(4);

        debug!(
            summary_count = summaries.len(),
            budget_tokens = effective_budget,
            db_limit = db_limit,
            "Formatting episodic summaries for injection"
        );

        crate::episodic::format_episodic_for_injection(&summaries, effective_budget)
    }

    /// Check whether history has grown past the compaction threshold and, if so,
    /// call the LLM to extend the rolling summary with the oldest uncovered messages.
    ///
    /// Returns the (possibly updated) `ContextSummary`. On success the updated
    /// summary is also persisted via `session_manager.update_summary()`. A
    /// summarizer output that `episodic::screen_summary_output` refuses
    /// (#176) is logged and dropped, and `current` comes back unchanged.
    ///
    /// **#869 redesign.** Compaction is now driven by **token thresholds**
    /// rather than message counts. The pre-#869 shape fired when
    /// `uncovered.len() - recent_window >= summary_interval` and compressed
    /// `[messages_covered .. history.len() - recent_window]`. The new
    /// shape fires when the assembled tail's token estimate crosses
    /// `compact_trigger_pct` of the EFFECTIVE history budget
    /// (`max_input_tokens` minus the system / input / episodic /
    /// reserve overhead the caller passes in `overhead_tokens`), and
    /// compresses everything older than the verbatim window sized at
    /// `compact_retain_pct` of that same effective budget.
    /// `messages_covered` semantics are unchanged — it still tracks
    /// the index where verbatim history begins.
    ///
    /// **PR #1012 / Codex review medium #2.** `overhead_tokens` was
    /// added so the trigger lines up with `ContextBuilder`'s actual
    /// `history_budget` calculation; otherwise large workspace / system
    /// prompts or episodic blocks could push assembled history above
    /// the builder's budget and cause `build_compact` to silently drop
    /// older messages verbatim before this method ever fired.
    async fn maybe_summarize(
        &self,
        session_manager: &SessionManager,
        session_id: alms_core::SessionId,
        history: &[alms_session::Message],
        mut current: ContextSummary,
        overhead_tokens: usize,
        is_dm: bool,
    ) -> AlmsResult<ContextSummary> {
        let cfg = &self.config.context_config;
        // Effective context window is the raw model max minus the
        // non-history overhead (system prompt + current input +
        // episodic block + reserve). `saturating_sub` so a degenerate
        // overhead larger than `max_input_tokens` clamps to 0 and the
        // compaction path simply never fires (the truncate-by-budget
        // walk in `build_compact` is then the operative bound).
        let effective_budget = cfg.max_input_tokens.saturating_sub(overhead_tokens);
        // Degenerate case: overhead consumed the entire context window.
        // The truncate-by-budget walk in `build_compact` is the only
        // operative bound; skip the LLM-driven compaction call.
        if effective_budget == 0 {
            return Ok(current);
        }
        let trigger_tokens = (cfg.compact_trigger_pct * effective_budget as f32) as usize;
        let retain_tokens = (cfg.compact_retain_pct * effective_budget as f32) as usize;

        // Guard against corrupt messages_covered value.
        current.messages_covered = current.messages_covered.min(history.len());

        let uncovered = &history[current.messages_covered..];

        // Early-out cheap path: if the uncovered tail's token estimate is
        // below the trigger threshold there is no work to do. This is the
        // hot path on every turn — short-circuit before we walk the tail.
        //
        // #1204(a): synthetic display-only markers (job notifications,
        // DM-ended, subagent completion — see
        // `context::is_stripped_display_marker`) are stripped before the
        // LLM call, so they cost the context window nothing. Counting them
        // here (they can be ~1000 tokens each since the #1196 cap raise)
        // would fire compaction earlier than the real content warrants.
        // Same exemption as history selection (#1201/#1203); error markers
        // and real turns are never exempt.
        let uncovered_tokens: usize = uncovered
            .iter()
            .filter(|m| !is_stripped_display_marker(m))
            .map(estimate_session_message_tokens)
            .sum();
        if uncovered_tokens < trigger_tokens {
            return Ok(current);
        }

        // Walk backwards from the newest uncovered message, collecting
        // messages whose cumulative tokens fit `retain_tokens`. Everything
        // older than that boundary becomes the compress range.
        let mut keep_tokens = 0usize;
        // `keep_start_idx` is the index in `history` where the verbatim
        // tail begins. Starts past-the-end (= compress everything if
        // nothing fits in the retain budget).
        let mut keep_start_idx = history.len();
        for (i, m) in uncovered.iter().enumerate().rev() {
            // #1204(a): display-only markers are free here too — a large
            // marker near the tail must not eat the retain budget and push
            // real turns into the compress range prematurely.
            let t = if is_stripped_display_marker(m) {
                0
            } else {
                estimate_session_message_tokens(m)
            };
            if keep_tokens + t > retain_tokens {
                break;
            }
            keep_tokens += t;
            keep_start_idx = current.messages_covered + i;
        }

        let compress_end = keep_start_idx;
        let to_compress = &history[current.messages_covered..compress_end];
        if to_compress.is_empty() {
            return Ok(current);
        }

        // #1204(b): exclude synthetic display-only markers from the
        // summarizer transcript. They are stripped before every LLM call,
        // but the rolling summary DOES reach the LLM — serializing marker
        // text verbatim here would bake it into the summary (content
        // pollution, the worse half of #1204). The predicate matches only
        // `synthetic: true` non-error `Role::System` markers, so real
        // content is never filtered.
        //
        // A DM session's rolling summary is one row both participants read.
        // So it is built only from what both of them see: the DM messages
        // themselves. Each agent's reasoning rows (mid-run text, tool calls,
        // tool results, persisted with `message_type: "reasoning"`) and any
        // non-text content are left out. The context builder already keeps a
        // peer's reasoning rows out of an agent's context
        // (`is_peer_reasoning_message`), and a summary of them would carry
        // them across anyway. The cost: the compacting agent's own tool
        // history in the compressed range does not survive in the summary.
        //
        // `is_dm` comes from the caller's context id, not from a session
        // lookup here, so a failed lookup cannot treat a DM as private.
        let transcript_sources: Vec<&alms_session::Message> = to_compress
            .iter()
            .filter(|m| !is_stripped_display_marker(m))
            .filter(|m| !is_dm || is_shared_dm_message(m))
            .collect();
        if transcript_sources.is_empty() {
            // The compress range is exclusively display-only markers.
            // Unreachable under the enforced `compact_retain_pct + 0.10 <=
            // compact_trigger_pct` invariant (the trigger only fires on
            // real content, and the retain walk keeps at most
            // `retain_tokens` of it), but kept as a defensive branch:
            // advance coverage past the markers WITHOUT an LLM call — they
            // carry no LLM-visible content, so there is nothing to
            // summarize and skipping them permanently loses nothing.
            debug!(
                target: "alms.context",
                skipped = to_compress.len(),
                covered = compress_end,
                "Compact strategy: compress range was all display-only markers — \
                 advanced coverage without a summarization call"
            );
            current.messages_covered = compress_end;
            current.updated_at = Some(alms_core::Timestamp::now());
            session_manager.update_summary(session_id, current.clone())?;
            return Ok(current);
        }

        // Build summarization prompt
        let mut sum_messages = vec![LlmMessage::system(
            include_str!("../../prompts/summarizer.md").trim(),
        )];

        let user_prefix = if current.text.is_empty() {
            "Summarize the following conversation:".to_string()
        } else {
            format!(
                "Extend this existing summary with the new messages below.\n\
                 Existing summary:\n{}\n\nNew messages to incorporate:",
                current.text
            )
        };
        sum_messages.push(LlmMessage::user(user_prefix));

        // For DM sessions, use from_agent metadata to label messages with agent
        // names instead of raw roles (which are all Role::User in DM sessions).
        //
        // Every sender gets its bare name, the compacting agent included. The
        // rolling summary is stored per session (`context_summaries` is keyed
        // on `session_id`), so both DM participants read the one summary:
        // labelling the compacting agent's lines "You (name)" wrote that
        // agent's "you" into text its peer then read as its own. The summary
        // is kept in third person, and "you" is applied per reader when it is
        // rendered (`strategies::build_compact`).
        let mut has_agent_labels = false;

        let transcript: String = transcript_sources
            .iter()
            .map(|m| {
                let from = m
                    .metadata
                    .as_ref()
                    .and_then(|meta| meta.get("from_agent"))
                    .and_then(|v| v.as_str());

                let role_label: std::borrow::Cow<'_, str> = match from {
                    Some(sender) => {
                        has_agent_labels = true;
                        sender.to_string().into()
                    }
                    None => match m.role {
                        SessionRole::User => "User".into(),
                        SessionRole::Assistant => "Assistant".into(),
                        SessionRole::System => "System".into(),
                        SessionRole::Tool => "Tool".into(),
                    },
                };
                format!("{}: {}", role_label, m.content.to_display_string())
            })
            .collect::<Vec<_>>()
            .join("\n");

        // When agent labels are present (DM session), prepend an instruction
        // to the transcript so the summarizer preserves attribution.
        if has_agent_labels {
            let dm_summarizer_template = include_str!("../../prompts/dm_summarizer.md").trim();
            sum_messages.push(LlmMessage::user(
                dm_summarizer_template.replace("{transcript}", &transcript),
            ));
        } else {
            sum_messages.push(LlmMessage::user(transcript));
        }

        // #866: select the summary client. When the gateway has wired a
        // dedicated summary client (because `[context].summary_provider` is
        // set on the resolved config), the summary task targets a different
        // provider than the agent. Otherwise inherit the agent's `llm`.
        let summary_client = self.summary_llm.as_ref().unwrap_or(&self.llm);

        let model = self
            .config
            .context_config
            .summary_model
            .as_deref()
            .unwrap_or_else(|| summary_client.default_model());

        // Same rule as the episodic summarizer: a provider that needs a key it
        // does not have gets no conversation to refuse. `Err`, so the turn
        // takes the same fallback as any other failed compaction.
        if summary_client.missing_required_key() {
            warn!(
                target: "alms.context",
                provider = summary_client.provider(),
                "Compaction summary not sent: the summary provider needs an API key and has none"
            );
            self.emit_summary_status(Some(crate::SummaryFailure::missing_key(
                summary_client,
                model,
            )));
            return Err(alms_core::AlmsError::Runtime(format!(
                "summary provider '{}' needs an API key and has none",
                summary_client.provider()
            )));
        }

        let request = CompletionRequest::new(model)
            .with_messages(sum_messages)
            .with_temperature(0.3) // lower temp for factual compression
            .with_max_tokens(512);

        let response = match summary_client.complete(request).await {
            Ok(response) => response,
            Err(e) => {
                self.emit_summary_status(Some(crate::SummaryFailure::from_error(
                    &e,
                    summary_client,
                    model,
                )));
                return Err(e);
            }
        };

        let choice = response.choices.into_iter().next();
        let finish_reason = choice.as_ref().and_then(|c| c.finish_reason.clone());

        // #176: this write replaces the rolling summary AND advances
        // `messages_covered` past the compressed range, so an accepted bad
        // summary is the only trace those messages keep in the context
        // window. On a refusal -- no usable text, or text the screen
        // rejects -- neither field moves, in memory or in the store, and the
        // next compaction retries the same range. `Ok` rather than `Err`:
        // the caller treats `Err` as "build this turn without the rolling
        // summary", and the stored one is still good.
        //
        // `content` only, never `reasoning_content` -- the same rule as the
        // episodic summarizer: a reasoning trace is not a summary. Trimmed
        // first, as there, so whitespace alone counts as no text rather than
        // passing the screen (0 tokens) and replacing the summary.
        let new_text = choice
            .as_ref()
            .and_then(|c| c.message.content.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let Some(new_text) = new_text else {
            warn!(
                target: "alms.context",
                has_content = choice.as_ref().is_some_and(|c| c.message.content.is_some()),
                has_reasoning = choice
                    .as_ref()
                    .is_some_and(|c| c.message.reasoning_content.is_some()),
                has_tool_calls = choice
                    .as_ref()
                    .is_some_and(|c| c.message.tool_calls.is_some()),
                finish_reason = finish_reason.as_deref().unwrap_or("unknown"),
                covered = current.messages_covered,
                "Compact strategy: summarizer returned empty response -- rolling summary and coverage unchanged"
            );
            self.emit_summary_status(Some(crate::SummaryFailure::unusable_output(
                summary_client,
                model,
            )));
            return Ok(current);
        };

        if let Err(rejection) =
            crate::episodic::screen_summary_output(&new_text, finish_reason.as_deref())
        {
            warn!(
                target: "alms.context",
                finish_reason = finish_reason.as_deref().unwrap_or("unknown"),
                output_len = new_text.len(),
                check = rejection.as_str(),
                covered = current.messages_covered,
                "Compact strategy: summarizer output rejected -- rolling summary and coverage unchanged"
            );
            self.emit_summary_status(Some(crate::SummaryFailure::unusable_output(
                summary_client,
                model,
            )));
            return Ok(current);
        }

        current.text = new_text;
        current.messages_covered = compress_end;
        current.updated_at = Some(alms_core::Timestamp::now());

        self.emit_summary_status(None);
        session_manager.update_summary(session_id, current.clone())?;

        info!(
            target: "alms.context",
            compressed = to_compress.len(),
            covered = compress_end,
            retain_tokens = retain_tokens,
            trigger_tokens = trigger_tokens,
            "Compact strategy: compressed older messages into rolling summary"
        );

        Ok(current)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::llm_client::LlmClient;
    use crate::tools::ToolRegistry;
    use alms_core::config::ContextConfig;
    use alms_core::{AgentId, Timestamp};
    use alms_session::{Content, Message, Role, SessionConfig};

    /// Mock-LLM runtime with a `compact` context config sized so the token
    /// math in these tests is easy to reason about:
    /// `max_input_tokens = 1000`, defaults `compact_trigger_pct = 0.80` /
    /// `compact_retain_pct = 0.40` → with `overhead_tokens = 0` the trigger
    /// is 800 tokens and the verbatim retain window is 400 tokens.
    fn compact_runtime() -> AgentRuntime {
        compact_runtime_with(
            LlmClient::new(LlmConfig {
                mock: true,
                ..LlmConfig::default()
            })
            .unwrap(),
        )
    }

    /// [`compact_runtime`] on the given client, which is also the
    /// summarizer, since `summary_llm` is `None`.
    fn compact_runtime_with(llm: LlmClient) -> AgentRuntime {
        let config = crate::agent::AgentConfig {
            context_config: ContextConfig {
                strategy: "compact".into(),
                max_input_tokens: 1000,
                summary_model: None,
                ..Default::default()
            },
            ..Default::default()
        };
        AgentRuntime {
            agent_id: AgentId::new(),
            config,
            llm,
            summary_llm: None,
            tools: ToolRegistry::new(),
            workspace: None,
            event_sender: None,
            run_id: None,
            cancel_token: None,
            shutdown_token: None,
            unroutable_approval_denied: None,
            resolved_sandbox_root: None,
            shell_unrestricted: true,
            shell_default_env: std::collections::HashMap::new(),
            shell_permissions: alms_core::config::ShellPermissions::default(),
            shell_classification_mode: alms_core::config::ShellClassificationMode::default(),
            shell_spill_policy: alms_sandbox::shell::spill::ShellSpillPolicy::disabled(),
            tool_output_truncate_policy:
                crate::tool_output_truncate::ToolOutputTruncatePolicy::disabled(),
            extra_fs_read_roots: Vec::new(),
            agent_name: None,
            dm_implicit_reply: false,
        }
    }

    fn make_msg(role: Role, text: &str) -> Message {
        Message {
            id: uuid::Uuid::new_v4().to_string(),
            role,
            content: Content::Text(text.to_string()),
            timestamp: Timestamp::now(),
            metadata: None,
        }
    }

    /// Synthetic display-only lifecycle marker — the exact shape
    /// `gateway::runs::markers::persist_lifecycle_marker` writes
    /// (`Role::System` + `synthetic: true`, non-error type).
    fn make_lifecycle_marker(text: &str) -> Message {
        Message {
            id: uuid::Uuid::new_v4().to_string(),
            role: Role::System,
            content: Content::Text(text.to_string()),
            timestamp: Timestamp::now(),
            metadata: Some(serde_json::json!({
                "synthetic": true,
                "type": "job_notification",
            })),
        }
    }

    fn empty_summary() -> ContextSummary {
        ContextSummary {
            text: String::new(),
            messages_covered: 0,
            updated_at: None,
        }
    }

    /// ~100 tokens of real content per message (`estimate_tokens` = len/3).
    ///
    /// Every filler token is distinct. The mock LLM echoes the transcript
    /// back as the summary, and a phrase repeated on loop is exactly what
    /// the #176 repetition screen refuses to store. For `i < 100` each chunk
    /// is 22 bytes and replaces a 22-byte `"conversation content. "`, so the
    /// token math below is unchanged.
    fn real_turn(i: usize) -> String {
        let filler: String = (0..14)
            .map(|j| format!("topic{i:02}{j:02} detail{i:02}{j:02}. "))
            .collect();
        format!("real turn {i} — {filler}")
    }

    /// #1204(a): synthetic display-only markers must not count toward the
    /// compaction trigger. Real content sits well under the 800-token
    /// trigger; adding ~2000 tokens of marker text on top must NOT fire
    /// compaction (the markers are stripped before every LLM call, so the
    /// context the LLM sees is unchanged by them).
    #[tokio::test]
    async fn markers_do_not_trip_compaction_trigger() {
        let runtime = compact_runtime();
        let session_manager = SessionManager::new(SessionConfig::default());
        let session = session_manager.get_or_create(runtime.agent_id, "test");

        // ~600 tokens of real content (6 x ~100) — below the 800 trigger.
        let mut history: Vec<Message> = (0..6)
            .map(|i| {
                make_msg(
                    if i % 2 == 0 {
                        Role::User
                    } else {
                        Role::Assistant
                    },
                    &real_turn(i),
                )
            })
            .collect();
        // ~2000 tokens of display-only marker text (2 x ~1000) — the #1196
        // job-summary shape. Naively counted this pushes the estimate to
        // ~2600 >> 800 and compaction fires early.
        for _ in 0..2 {
            history.insert(
                2,
                make_lifecycle_marker(&format!(
                    "[Scheduled job: nightly report] {}",
                    "summary marker body. ".repeat(143)
                )),
            );
        }

        let result = runtime
            .maybe_summarize(
                &session_manager,
                session.id,
                &history,
                empty_summary(),
                0,
                false,
            )
            .await
            .expect("maybe_summarize must succeed");

        assert_eq!(
            result.messages_covered, 0,
            "display-only markers must not fire compaction — the real \
             content is under the trigger threshold"
        );
        assert!(
            result.text.is_empty(),
            "no summary may be generated when only markers push the estimate \
             over the trigger; got: {:?}",
            result.text
        );
    }

    /// Control for #1204(a): the SAME bulk as the marker test, but as real
    /// user turns, must still fire compaction — proving the exemption is
    /// scoped to synthetic markers and did not become a blanket "ignore
    /// large messages".
    #[tokio::test]
    async fn same_sized_real_content_still_trips_compaction_trigger() {
        let runtime = compact_runtime();
        let session_manager = SessionManager::new(SessionConfig::default());
        let session = session_manager.get_or_create(runtime.agent_id, "test");

        let mut history: Vec<Message> = (0..6)
            .map(|i| {
                make_msg(
                    if i % 2 == 0 {
                        Role::User
                    } else {
                        Role::Assistant
                    },
                    &real_turn(i),
                )
            })
            .collect();
        // Same ~2000-token bulk, but genuine content. Varied for the same
        // reason as `real_turn`, in chunks the same 18 bytes as the
        // `"important detail. "` they replace.
        for n in 0..2 {
            let filler: String = (0..180)
                .map(|k| format!("note{n}{k:03} details. "))
                .collect();
            history.insert(
                2,
                make_msg(Role::User, &format!("big real message: {filler}")),
            );
        }

        let result = runtime
            .maybe_summarize(
                &session_manager,
                session.id,
                &history,
                empty_summary(),
                0,
                false,
            )
            .await
            .expect("maybe_summarize must succeed");

        assert!(
            result.messages_covered > 0,
            "a same-sized REAL message must still count toward the trigger \
             and fire compaction"
        );
        assert!(
            !result.text.is_empty(),
            "compaction must produce a summary for real content"
        );
    }

    /// #1204(b): marker text must not be serialized into the summarizer
    /// transcript. The mock LLM echoes the transcript back (`[mock] {last
    /// user message}`), so the persisted rolling summary directly reveals
    /// what the summarizer was shown.
    #[tokio::test]
    async fn markers_excluded_from_summarizer_transcript() {
        let runtime = compact_runtime();
        let session_manager = SessionManager::new(SessionConfig::default());
        let session = session_manager.get_or_create(runtime.agent_id, "test");

        // ~1000 tokens of real content (10 x ~100) — over the 800 trigger.
        // The retain walk keeps the newest ~400 tokens verbatim, so the
        // oldest turns (and the marker placed among them) land in the
        // compress range.
        let mut history: Vec<Message> = (0..10)
            .map(|i| {
                make_msg(
                    if i % 2 == 0 {
                        Role::User
                    } else {
                        Role::Assistant
                    },
                    &real_turn(i),
                )
            })
            .collect();
        history.insert(
            1,
            make_lifecycle_marker(
                "[Scheduled job: nightly report completed] UNIQUE-MARKER-SENTINEL",
            ),
        );

        let result = runtime
            .maybe_summarize(
                &session_manager,
                session.id,
                &history,
                empty_summary(),
                0,
                false,
            )
            .await
            .expect("maybe_summarize must succeed");

        assert!(
            result.messages_covered > 0,
            "sanity: real content over the trigger must fire compaction"
        );
        assert!(
            result.text.contains("real turn 0"),
            "real content in the compress range must reach the summarizer; \
             summary: {:?}",
            result.text
        );
        assert!(
            !result.text.contains("UNIQUE-MARKER-SENTINEL"),
            "display-only marker text must never enter the summarizer \
             transcript (it would be baked into the rolling summary, which \
             DOES reach the LLM); summary: {:?}",
            result.text
        );
        // The persisted copy must match the returned one.
        let persisted = session_manager.get_summary(session.id).unwrap();
        assert!(!persisted.text.contains("UNIQUE-MARKER-SENTINEL"));
    }

    /// Tim's review of #215: the rolling summary is shared by both DM
    /// participants, so the compacting agent's lines must not reach the
    /// summarizer as "You (name)". The mock LLM echoes its last user message,
    /// so the stored summary shows exactly what the summarizer was given.
    #[tokio::test]
    async fn a_dm_compaction_labels_every_sender_by_name() {
        let mut runtime = compact_runtime();
        runtime.agent_name = Some("alice".into());
        let session_manager = SessionManager::new(SessionConfig::default());
        let session = session_manager.get_or_create(runtime.agent_id, "dm:alice:bob");

        let history: Vec<Message> = (0..10)
            .map(|i| {
                let mut msg = make_msg(Role::User, &real_turn(i));
                let from = if i % 2 == 0 { "alice" } else { "bob" };
                msg.metadata = Some(serde_json::json!({"from_agent": from, "message_type": "dm"}));
                msg
            })
            .collect();

        let result = runtime
            .maybe_summarize(
                &session_manager,
                session.id,
                &history,
                empty_summary(),
                0,
                true,
            )
            .await
            .expect("maybe_summarize must succeed");

        assert!(result.messages_covered > 0, "sanity: compaction fired");
        assert!(
            result.text.contains("alice: real turn 0") && result.text.contains("bob: real turn 1"),
            "both senders by name: {:?}",
            result.text
        );
        assert!(
            !result.text.contains("You ("),
            "no reader's \"you\" in the shared summary: {:?}",
            result.text
        );
    }

    /// The DM decision as `build_context` makes it, from the context id:
    /// a compaction of a `dm:` session keeps the peer's reasoning out of the
    /// stored shared summary. Fails if the call site passes `false`.
    #[tokio::test]
    async fn build_context_compacts_a_dm_without_the_peers_reasoning() {
        let mut runtime = compact_runtime();
        runtime.agent_name = Some("alice".into());
        runtime.config.context_config.max_input_tokens = 4000;
        let session_manager = SessionManager::new(SessionConfig::default());
        let dm_context = "dm:alice:bob";
        let session_id = alms_core::SessionId::deterministic_dm("alice", "bob");
        session_manager.get_or_create_shared(session_id, dm_context);

        let mut thinking = make_msg(Role::User, "PEER-REASONING-SENTINEL");
        thinking.metadata =
            Some(serde_json::json!({"from_agent": "bob", "message_type": "reasoning"}));
        for i in 0..60 {
            let mut msg = make_msg(Role::User, &real_turn(i));
            let from = if i % 2 == 0 { "alice" } else { "bob" };
            msg.metadata = Some(serde_json::json!({"from_agent": from, "message_type": "dm"}));
            session_manager.append_message(session_id, msg).unwrap();
            if i == 1 {
                session_manager
                    .append_message(session_id, thinking.clone())
                    .unwrap();
            }
        }

        runtime
            .build_context(&session_manager, &session_id, dm_context, "")
            .await
            .unwrap();

        let stored = session_manager.get_summary(session_id).unwrap();
        assert!(
            stored.messages_covered > 2,
            "sanity: compaction covered the sentinel row"
        );
        assert!(stored.text.contains("real turn 0"), "{:?}", stored.text);
        assert!(
            !stored.text.contains("PEER-REASONING-SENTINEL"),
            "the peer's reasoning reached the shared summary: {:?}",
            stored.text
        );
    }

    /// The other side of the same flag: a chat session belongs to one agent,
    /// so its compaction keeps the agent's own tool rows. Fails if the
    /// `build_context` call site passes `true`.
    #[tokio::test]
    async fn build_context_compacts_a_chat_session_with_its_tool_rows() {
        let mut runtime = compact_runtime();
        runtime.agent_name = Some("alice".into());
        runtime.config.context_config.max_input_tokens = 4000;
        let session_manager = SessionManager::new(SessionConfig::default());
        let session = session_manager.get_or_create(runtime.agent_id, "web");

        let tool_row = Message {
            content: Content::ToolResult {
                tool_id: "t1".into(),
                result: serde_json::json!({"out": "OWN-TOOL-SENTINEL"}),
            },
            ..make_msg(Role::Tool, "")
        };
        for i in 0..60 {
            let role = if i % 2 == 0 {
                Role::User
            } else {
                Role::Assistant
            };
            session_manager
                .append_message(session.id, make_msg(role, &real_turn(i)))
                .unwrap();
            if i == 1 {
                session_manager
                    .append_message(session.id, tool_row.clone())
                    .unwrap();
            }
        }

        runtime
            .build_context(&session_manager, &session.id, "web", "")
            .await
            .unwrap();

        let stored = session_manager.get_summary(session.id).unwrap();
        assert!(
            stored.messages_covered > 2,
            "sanity: compaction covered the tool row"
        );
        assert!(
            stored.text.contains("OWN-TOOL-SENTINEL"),
            "a chat session's own tool rows are summarised: {:?}",
            stored.text
        );
    }

    /// Tim's re-review of #215: the shared DM summary is built only from
    /// what both participants see. Neither agent's reasoning rows nor any
    /// non-text row reach the summarizer.
    #[tokio::test]
    async fn a_dm_compaction_leaves_out_reasoning_and_tool_rows() {
        let mut runtime = compact_runtime();
        runtime.agent_name = Some("alice".into());
        let session_manager = SessionManager::new(SessionConfig::default());
        let session = session_manager.get_or_create(runtime.agent_id, "dm:alice:bob");

        let mut history: Vec<Message> = (0..10)
            .map(|i| {
                let mut msg = make_msg(Role::User, &real_turn(i));
                let from = if i % 2 == 0 { "alice" } else { "bob" };
                msg.metadata = Some(serde_json::json!({"from_agent": from, "message_type": "dm"}));
                msg
            })
            .collect();
        let mut peer_thinking = make_msg(Role::User, "PEER-REASONING-SENTINEL");
        peer_thinking.metadata =
            Some(serde_json::json!({"from_agent": "bob", "message_type": "reasoning"}));
        let mut own_thinking = make_msg(Role::User, "OWN-REASONING-SENTINEL");
        own_thinking.metadata =
            Some(serde_json::json!({"from_agent": "alice", "message_type": "reasoning"}));
        let peer_tool = Message {
            content: Content::ToolResult {
                tool_id: "t1".into(),
                result: serde_json::json!({"out": "PEER-TOOL-SENTINEL"}),
            },
            metadata: Some(serde_json::json!({"from_agent": "bob"})),
            ..make_msg(Role::User, "")
        };
        history.insert(1, peer_thinking);
        history.insert(2, own_thinking);
        history.insert(3, peer_tool);

        let result = runtime
            .maybe_summarize(
                &session_manager,
                session.id,
                &history,
                empty_summary(),
                0,
                true,
            )
            .await
            .expect("maybe_summarize must succeed");

        assert!(result.messages_covered > 0, "sanity: compaction fired");
        assert!(result.text.contains("real turn 0"), "{:?}", result.text);
        for sentinel in [
            "PEER-REASONING-SENTINEL",
            "OWN-REASONING-SENTINEL",
            "PEER-TOOL-SENTINEL",
        ] {
            assert!(
                !result.text.contains(sentinel),
                "{sentinel} reached the shared summary: {:?}",
                result.text
            );
        }
    }

    /// One compaction against a summarizer that answers with `message` and
    /// `finish`, over a session whose rolling summary already covers two
    /// messages, followed by ten ~100-token turns: over the 800 trigger.
    /// Returns the seeded summary, `maybe_summarize`'s result, what the
    /// session manager holds afterwards, and the number of summarizer calls.
    async fn compact_against(
        message: serde_json::Value,
        finish: &str,
    ) -> (
        ContextSummary,
        AlmsResult<ContextSummary>,
        ContextSummary,
        usize,
    ) {
        use alms_test_support::{Canned, ScriptedLlm};

        let body = serde_json::json!({
            "id": "compact-1",
            "object": "chat.completion",
            "created": 0,
            "model": "summary-model",
            "choices": [{
                "index": 0,
                "message": message,
                "finish_reason": finish,
            }],
        })
        .to_string();
        let llm = ScriptedLlm::always(Canned::json(200, body)).await;
        let runtime = compact_runtime_with(
            LlmClient::new(LlmConfig {
                base_url: llm.base_url(),
                api_key: "test-key".into(),
                default_model: "summary-model".into(),
                timeout_secs: 5,
                ..LlmConfig::default()
            })
            .unwrap(),
        );
        let session_manager = SessionManager::new(SessionConfig::default());
        let session = session_manager.get_or_create(runtime.agent_id, "test");
        let seeded = ContextSummary {
            text: "Earlier, the user and alice agreed on the config layout.".into(),
            messages_covered: 2,
            updated_at: Some(Timestamp::now()),
        };
        session_manager
            .update_summary(session.id, seeded.clone())
            .unwrap();

        let history: Vec<Message> = (0..12)
            .map(|i| {
                make_msg(
                    if i % 2 == 0 {
                        Role::User
                    } else {
                        Role::Assistant
                    },
                    &real_turn(i),
                )
            })
            .collect();

        let result = runtime
            .maybe_summarize(
                &session_manager,
                session.id,
                &history,
                seeded.clone(),
                0,
                false,
            )
            .await;
        let persisted = session_manager.get_summary(session.id).unwrap();
        (seeded, result, persisted, llm.calls())
    }

    /// A refused compaction: `Ok`, one summarizer call, and the rolling
    /// summary and coverage as they were, returned and persisted.
    fn assert_left_untouched(
        case: &str,
        seeded: &ContextSummary,
        result: AlmsResult<ContextSummary>,
        persisted: &ContextSummary,
        calls: usize,
    ) {
        let result = result
            .unwrap_or_else(|e| panic!("[{case}] a refused summary is not an error, got Err: {e}"));
        assert_eq!(
            calls, 1,
            "[{case}] compaction must have fired and asked the summarizer"
        );
        assert_eq!(result.text, seeded.text, "[{case}]");
        assert_eq!(result.messages_covered, seeded.messages_covered, "[{case}]");
        assert_eq!(persisted.text, seeded.text, "[{case}]");
        assert_eq!(
            persisted.messages_covered, seeded.messages_covered,
            "[{case}]"
        );
        assert_eq!(persisted.updated_at, seeded.updated_at, "[{case}]");
    }

    /// #176 on the compaction path. An accepted summary replaces the rolling
    /// summary and advances `messages_covered` in one step, so a bad one
    /// would push the compressed messages out of the window with only the
    /// garbage standing in for them. A refused one must move neither field,
    /// in the returned value or in the session manager. Once for each check.
    #[tokio::test]
    async fn rejected_summary_leaves_rolling_summary_and_coverage_untouched() {
        let cut_off = "The user asked alice to move the gateway config and alice";
        let degenerate = vec!["our"; 512].join(" ");
        for (check, content, finish) in [
            ("length", cut_off.to_string(), "length"),
            ("repetition", degenerate, "stop"),
        ] {
            let (seeded, result, persisted, calls) = compact_against(
                serde_json::json!({"role": "assistant", "content": content}),
                finish,
            )
            .await;
            assert_left_untouched(check, &seeded, result, &persisted, calls);
        }
    }

    /// Run compaction against `reply` and return the runtime events it emitted
    /// about the summary call, and what `maybe_summarize` returned.
    async fn compaction_summary_status(
        reply: alms_test_support::Canned,
        api_key: &str,
        history_turns: usize,
    ) -> (
        Vec<Option<crate::SummaryFailure>>,
        AlmsResult<ContextSummary>,
        usize,
    ) {
        use alms_test_support::ScriptedLlm;

        let llm = ScriptedLlm::always(reply).await;
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let mut runtime = compact_runtime_with(
            LlmClient::new(LlmConfig {
                provider: "openrouter".into(),
                base_url: llm.base_url(),
                api_key: api_key.into(),
                default_model: "summary-model".into(),
                timeout_secs: 5,
                ..LlmConfig::default()
            })
            .unwrap(),
        );
        runtime.event_sender = Some(tx);
        let session_manager = SessionManager::new(SessionConfig::default());
        let session = session_manager.get_or_create(runtime.agent_id, "test");
        let history: Vec<Message> = (0..history_turns)
            .map(|i| make_msg(Role::User, &real_turn(i)))
            .collect();

        let result = runtime
            .maybe_summarize(
                &session_manager,
                session.id,
                &history,
                ContextSummary::default(),
                0,
                false,
            )
            .await;

        let agent_id = runtime.agent_id;
        drop(runtime);
        let mut statuses = Vec::new();
        while let Some(event) = rx.recv().await {
            if let crate::events::RuntimeEvent::SummaryStatus {
                agent_id: emitted_by,
                failure,
            } = event
            {
                assert_eq!(emitted_by, agent_id);
                statuses.push(failure);
            }
        }
        (statuses, result, llm.calls())
    }

    fn summary_body(content: &str, finish: &str) -> String {
        serde_json::json!({
            "id": "compact-1",
            "object": "chat.completion",
            "created": 0,
            "model": "summary-model",
            "choices": [{
                "index": 0,
                "message": {"role": "assistant", "content": content},
                "finish_reason": finish,
            }],
        })
        .to_string()
    }

    #[tokio::test]
    async fn a_failed_compaction_call_is_reported_and_still_errs() {
        use alms_test_support::Canned;
        let (statuses, result, calls) =
            compaction_summary_status(Canned::json(401, r#"{"error":"no auth"}"#), "", 12).await;
        assert!(result.is_err(), "the caller's fallback path must still run");
        assert_eq!(calls, 0, "no key, so the conversation is not sent");
        assert_eq!(statuses.len(), 1, "{statuses:?}");
        let failure = statuses[0].as_ref().expect("a failure");
        assert_eq!(failure.code, crate::SummaryFailureCode::MissingKey);
        assert_eq!(failure.provider, "openrouter");
    }

    #[tokio::test]
    async fn a_refused_compaction_reply_is_reported_as_unusable() {
        use alms_test_support::Canned;
        let (statuses, result, _) = compaction_summary_status(
            Canned::json(200, summary_body("cut off mid", "length")),
            "k",
            12,
        )
        .await;
        assert!(result.is_ok());
        assert_eq!(statuses.len(), 1, "{statuses:?}");
        assert_eq!(
            statuses[0].as_ref().expect("a failure").code,
            crate::SummaryFailureCode::UnusableOutput
        );
    }

    #[tokio::test]
    async fn a_good_compaction_reply_reports_no_failure() {
        use alms_test_support::Canned;
        let good = "The user asked alice to move the gateway config onto the layered loader,                     and alice did so and added a test covering the change.";
        let (statuses, result, _) =
            compaction_summary_status(Canned::json(200, summary_body(good, "stop")), "k", 12).await;
        assert_eq!(result.unwrap().text, good);
        assert_eq!(statuses, vec![None]);
    }

    /// Under the trigger no call is made, so nothing is known about the
    /// provider and nothing may be reported.
    #[tokio::test]
    async fn compaction_under_the_trigger_reports_nothing() {
        use alms_test_support::Canned;
        let (statuses, result, _) = compaction_summary_status(Canned::json(401, "{}"), "", 1).await;
        assert!(result.is_ok());
        assert!(statuses.is_empty(), "{statuses:?}");
    }

    /// A reply with no usable `content` is refused like a screened one:
    /// `Ok` with the stored summary, not `Err`. On `Err` the caller builds
    /// the turn without the rolling summary, and with coverage unmoved the
    /// same happens on every later turn over the trigger, so a summarizer
    /// that keeps answering this way would keep a good summary out of the
    /// prompt for good. The reasoning-only case is the one #176's removal of
    /// the `reasoning_content` fallback sends here. Whitespace is trimmed
    /// first: untrimmed, it passed the screen (0 tokens) and replaced the
    /// summary while advancing coverage.
    #[test]
    fn empty_summarizer_reply_leaves_rolling_summary_and_coverage_untouched() {
        let cases = [
            (
                "reasoning only",
                serde_json::json!({
                    "role": "assistant",
                    "content": null,
                    "reasoning_content": "The user wants a summary. Let me think about what",
                }),
                "false",
                "true",
            ),
            (
                "whitespace only",
                serde_json::json!({"role": "assistant", "content": "  \n\t "}),
                "true",
                "false",
            ),
            (
                "empty string",
                serde_json::json!({"role": "assistant", "content": ""}),
                "true",
                "false",
            ),
        ];
        for (case, message, has_content, has_reasoning) in cases {
            let captured = alms_test_support::capture_events(tracing::Level::WARN, || {
                // Driven on this thread because the capture is per-thread;
                // the scripted server runs on wiremock's own thread.
                let rt = tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                    .unwrap();
                rt.block_on(async {
                    let (seeded, result, persisted, calls) = compact_against(message, "stop").await;
                    assert_left_untouched(case, &seeded, result, &persisted, calls);
                });
            });

            let event = captured
                .at_target("alms.context")
                .find(|e| e.message.contains("summarizer returned empty response"))
                .unwrap_or_else(|| panic!("[{case}] no empty-response warn; got {captured}"));
            assert_eq!(event.field("has_content"), Some(has_content), "[{case}]");
            assert_eq!(
                event.field("has_reasoning"),
                Some(has_reasoning),
                "[{case}]"
            );
            assert_eq!(event.field("finish_reason"), Some("stop"), "[{case}]");
        }
    }
}
