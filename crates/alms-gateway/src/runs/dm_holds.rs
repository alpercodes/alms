// SPDX-License-Identifier: Apache-2.0

//! Holding a DM end's report until the agent's sibling DMs end, then
//! reporting them together.
//!
//! An agent working from a user-facing chat (web chat, Telegram) often
//! starts several DMs for one piece of work — Lead DMs Reviewer, and from
//! inside that DM DMs Coder; both are recorded with the web chat as Lead's
//! source. Each end used to start its own report run on the chat at once.
//! The first one then reported while the other DM was still working ("tests
//! still fail"), and by the time the second ended the agent had already
//! answered the user.
//!
//! So a completed end whose report would run on a user-facing chat while
//! the bus still sees another of the agent's DMs from that chat open
//! (`MessageSource::ConversationEnded::open_sibling_dms`) is **held** here
//! instead: its banner is still shown, but no run starts. The end that
//! leaves no sibling open runs one report — [`format_dm_ends_report`] —
//! covering every held end plus its own. A hold is released anyway after
//! [`HOLD_MAX_SECS`] (swept by `job_episode_sweep_loop`), naming the DMs
//! still open; an interrupted last end, or one reported in a job episode,
//! releases the group as its own run.
//!
//! Holds are in memory only. A restart drops them: those ends keep their
//! banner, and nothing reports them (`read_messages` still has the
//! conversations). While an end is held the user sees the banner; the agent
//! is not told about the held end until the report runs (`read_messages`
//! has it) — the banner is a display marker, stripped before the provider.
//!
//! A held end is rendered later than it happened, when the pair may already
//! have started a new conversation in the same (per-pair) DM session. Each
//! end therefore carries the identity of its own `dm_ended` marker, and both
//! its transcript and its actions list are bounded to that conversation:
//! after the previous end marker, up to this one ([`conversation_window`]).

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use alms_coordinator::message_bus::DmEndMarker;
use alms_core::{AgentId, SessionId};
use alms_tools::message_sender::ConversationEndReason;
use chrono::{DateTime, Utc};
use parking_lot::Mutex;

use super::dm_own_actions::{DM_OWN_ACTIONS_MAX_CHARS, OWN_ACTIONS_MIN_BUDGET};
use super::notifications::{
    DmTranscript, OwnActions, dm_end_reason_text, fill_template, format_dm_conversation_history,
    interrupted_end_cause, load_own_dm_actions,
};
use crate::server::AppState;

/// The longest an end is held waiting for its siblings, in seconds. A
/// sibling DM that never ends (an agent that stops replying without
/// `ignore_message`) would otherwise keep the user waiting until the
/// bus's 30-minute inactivity expiry, and an expired pair has no end to
/// release anything.
pub(crate) const HOLD_MAX_SECS: u64 = 20 * 60;

/// Total transcript budget, in bytes, a combined report shares between its
/// ended DMs ([`transcript_budget`]).
const ENDS_REPORT_TOTAL_CHARS: usize = 12_000;

/// The smallest per-DM share of [`ENDS_REPORT_TOTAL_CHARS`].
const ENDS_REPORT_MIN_PER_DM: usize = 1_500;

/// Template for the combined report, loaded at compile time from
/// `crates/alms-runtime/prompts/dm_ends_report.md`.
const DM_ENDS_REPORT_TEMPLATE: &str =
    include_str!("../../../alms-runtime/prompts/dm_ends_report.md");

/// The source of "now" for hold deadlines. Injectable so tests can move
/// past [`HOLD_MAX_SECS`] without waiting or backdating an `Instant` (which
/// underflows on Windows shortly after boot, #1240).
pub(crate) type HoldClock = Arc<dyn Fn() -> Instant + Send + Sync>;

/// One ended DM whose report is waiting for its siblings.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct HeldEnd {
    /// The other party of the ended DM (the trigger's `from_name`).
    pub(crate) peer_name: String,
    pub(crate) reason: ConversationEndReason,
    /// Whether the reader ended it (selects the reason wording).
    pub(crate) self_notification: bool,
    /// The pair's shared DM session.
    pub(crate) dm_session_id: SessionId,
    /// The end's own `dm_ended` marker, which bounds what is rendered.
    pub(crate) ended_marker: Option<DmEndMarker>,
    /// When it ended: the marker's time, or when the trigger was handled if
    /// there is no marker. Orders the report's sections.
    pub(crate) ended_at: DateTime<Utc>,
}

/// The held ends of one agent on one chat.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct HeldGroup {
    pub(crate) agent_id: AgentId,
    /// The chat the report runs on.
    pub(crate) session_id: SessionId,
    /// Its context id, needed to create the run.
    pub(crate) context_id: String,
    /// In the order they were held.
    pub(crate) ends: Vec<HeldEnd>,
    /// The sibling DMs (by peer) still open as of the latest end seen.
    pub(crate) still_open: Vec<String>,
    /// When the first end was held; the deadline runs from here.
    first_held: Instant,
}

/// In-memory registry of held DM ends, keyed by (agent, chat session).
pub(crate) struct HeldDmEnds {
    groups: Mutex<HashMap<(AgentId, SessionId), HeldGroup>>,
    clock: HoldClock,
    max_hold: Duration,
}

impl std::fmt::Debug for HeldDmEnds {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HeldDmEnds")
            .field("groups", &self.groups.lock().len())
            .field("max_hold", &self.max_hold)
            .finish_non_exhaustive()
    }
}

impl Default for HeldDmEnds {
    fn default() -> Self {
        Self::with_clock(Arc::new(Instant::now))
    }
}

impl HeldDmEnds {
    /// A registry reading "now" from `clock`, with the [`HOLD_MAX_SECS`]
    /// deadline.
    pub(crate) fn with_clock(clock: HoldClock) -> Self {
        Self {
            groups: Mutex::new(HashMap::new()),
            clock,
            max_hold: Duration::from_secs(HOLD_MAX_SECS),
        }
    }

    /// Hold `end` for `agent_id` on `session_id`, with `still_open` the
    /// sibling DMs it is waiting for. Starts the deadline on the group's
    /// first end; a later end only adds itself and replaces `still_open`.
    pub(crate) fn hold(
        &self,
        agent_id: AgentId,
        session_id: SessionId,
        context_id: &str,
        end: HeldEnd,
        still_open: Vec<String>,
    ) {
        let now = (self.clock)();
        let mut groups = self.groups.lock();
        let group = groups
            .entry((agent_id, session_id))
            .or_insert_with(|| HeldGroup {
                agent_id,
                session_id,
                context_id: context_id.to_string(),
                ends: Vec::new(),
                still_open: Vec::new(),
                first_held: now,
            });
        group.ends.push(end);
        group.still_open = still_open;
    }

    /// Whether ends are held for `agent_id` on `session_id`.
    pub(crate) fn is_holding(&self, agent_id: AgentId, session_id: SessionId) -> bool {
        self.groups.lock().contains_key(&(agent_id, session_id))
    }

    /// Replace the open siblings a group is waiting for, if it exists (an
    /// interrupted sibling end that leaves others open).
    pub(crate) fn set_still_open(
        &self,
        agent_id: AgentId,
        session_id: SessionId,
        still_open: Vec<String>,
    ) {
        if let Some(group) = self.groups.lock().get_mut(&(agent_id, session_id)) {
            group.still_open = still_open;
        }
    }

    /// Remove and return the group for `agent_id` on `session_id`.
    pub(crate) fn take(&self, agent_id: AgentId, session_id: SessionId) -> Option<HeldGroup> {
        self.groups.lock().remove(&(agent_id, session_id))
    }

    /// Remove and return every group held for [`HOLD_MAX_SECS`] or longer.
    pub(crate) fn take_expired(&self) -> Vec<HeldGroup> {
        let now = (self.clock)();
        let mut groups = self.groups.lock();
        let expired: Vec<(AgentId, SessionId)> = groups
            .iter()
            .filter(|(_, group)| now.saturating_duration_since(group.first_held) >= self.max_hold)
            .map(|(key, _)| *key)
            .collect();
        expired
            .into_iter()
            .filter_map(|key| groups.remove(&key))
            .collect()
    }

    /// A copy of the group for `agent_id` on `session_id`, if any.
    #[cfg(test)]
    pub(crate) fn snapshot(&self, agent_id: AgentId, session_id: SessionId) -> Option<HeldGroup> {
        self.groups.lock().get(&(agent_id, session_id)).cloned()
    }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/// Per-DM transcript budget, in bytes, for a report of `n_ends` ended DMs:
/// the transcripts share [`ENDS_REPORT_TOTAL_CHARS`], at least
/// [`ENDS_REPORT_MIN_PER_DM`] each.
///
/// Each actions list keeps the single-end [`DM_OWN_ACTIONS_MAX_CHARS`]: the
/// smallest transcript share already equals it, so there is nothing to
/// split.
pub(super) fn transcript_budget(n_ends: usize) -> usize {
    (ENDS_REPORT_TOTAL_CHARS / n_ends.max(1)).max(ENDS_REPORT_MIN_PER_DM)
}

// A list that does not fit whole in less than this renders as nothing.
const _: () = assert!(DM_OWN_ACTIONS_MAX_CHARS >= OWN_ACTIONS_MIN_BUDGET);

/// The part of a DM session that is one ended conversation.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct ConversationWindow {
    /// Index of the conversation's first message (after the previous end
    /// marker).
    pub(super) start: usize,
    /// Index one past its last message (the end's own marker, exclusive).
    pub(super) end: usize,
    /// The previous end marker's time: only later tool calls are listed.
    pub(super) since: Option<DateTime<Utc>>,
    /// This end's marker time: only earlier-or-equal tool calls are listed.
    pub(super) until: Option<DateTime<Utc>>,
}

/// Locate the conversation an end marker closed in a pair's DM session:
/// from the previous `dm_ended` marker (exclusive) to this one.
///
/// The marker is found by message id. When the trigger carries a marker
/// that is not in the session (its history was replaced during the hold),
/// the conversation cannot be told apart from any later one, so the result
/// is `None` and nothing is rendered from the session: guessing by time or
/// taking the latest conversation could report another conversation as
/// this one. With no marker at all (a trigger the bus did not build) the
/// window is the session's latest conversation, as the single-end report
/// reads it — up to the last `dm_ended` marker after the last message, or
/// the end of the session.
pub(super) fn conversation_window(
    messages: &[alms_session::Message],
    marker: Option<&DmEndMarker>,
) -> Option<ConversationWindow> {
    let is_end = |msg: &alms_session::Message| {
        msg.metadata
            .as_ref()
            .and_then(|m| m.get("message_type"))
            .and_then(|v| v.as_str())
            == Some("dm_ended")
    };
    let end = match marker {
        Some(marker) => messages.iter().position(|m| m.id == marker.message_id)?,
        None => {
            // The latest conversation: the last end marker that follows the
            // last conversational message closes it, if there is one.
            let last_message = messages
                .iter()
                .rposition(|m| !alms_tools::dm_filter::is_synthetic_marker(m));
            match last_message {
                Some(last) => messages[last..]
                    .iter()
                    .position(is_end)
                    .map_or(messages.len(), |offset| last + offset),
                None => messages.len(),
            }
        }
    };
    let previous_end = messages[..end].iter().rposition(is_end);
    Some(ConversationWindow {
        start: previous_end.map_or(0, |index| index + 1),
        end,
        since: previous_end.map(|index| messages[index].timestamp.0),
        until: messages.get(end).map(|m| m.timestamp.0),
    })
}

/// One ended DM as a report section.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct RenderedEnd {
    pub(super) peer_name: String,
    /// The reason sentence ([`dm_end_reason_text`]).
    pub(super) reason_text: String,
    pub(super) transcript: DmTranscript,
    pub(super) actions: OwnActions,
    pub(super) ended_at: DateTime<Utc>,
}

/// Render `end` for `reader` within the given budgets, bounded to the
/// conversation its marker closed.
fn render_end(
    state: &AppState,
    agent_id: AgentId,
    reader: &str,
    end: &HeldEnd,
    transcript_budget: usize,
) -> RenderedEnd {
    let messages = state
        .session_manager
        .get_history(end.dm_session_id)
        .inspect_err(|e| {
            tracing::warn!(
                dm_session = %end.dm_session_id.0,
                error = %e,
                "Failed to fetch DM history for the combined DM-ended report"
            );
        })
        .unwrap_or_default();
    let (transcript, actions) = match conversation_window(&messages, end.ended_marker.as_ref()) {
        Some(window) => (
            format_dm_conversation_history(
                &messages[window.start..window.end],
                Some(reader),
                transcript_budget,
            ),
            load_own_dm_actions(
                state,
                end.dm_session_id,
                agent_id,
                reader,
                window.since,
                window.until,
                DM_OWN_ACTIONS_MAX_CHARS,
            ),
        ),
        // The conversation cannot be located: the section says so and
        // points at `read_messages` instead of showing another one.
        None => {
            tracing::warn!(
                dm_session = %end.dm_session_id.0,
                peer = %end.peer_name,
                "Held DM end's marker is not in the DM session — reporting it without \
                 transcript or actions"
            );
            (DmTranscript::default(), OwnActions::Unavailable)
        }
    };
    RenderedEnd {
        peer_name: end.peer_name.clone(),
        reason_text: dm_end_reason_text(&end.peer_name, &end.reason, end.self_notification),
        transcript,
        actions,
        ended_at: end.ended_at,
    }
}

/// Why a held group is reported before all its siblings ended normally.
#[derive(Debug, Clone, Copy)]
pub(super) enum EarlyRelease<'a> {
    /// The last sibling's conversation was cut short (#1258): no run for
    /// it, so the held ends go out on their own, noting it.
    CutShort {
        peer_name: &'a str,
        reason: &'a ConversationEndReason,
    },
    /// The last sibling's end resolved to a scheduled job's episode, so it
    /// is reported in the job; the held ends go out on their own.
    RoutedToJob { peer_name: &'a str },
}

/// Build the combined report input for `ends` (in any order) on behalf of
/// `reader`: one section per end, oldest end first.
pub(super) fn build_ends_report(
    state: &AppState,
    agent_id: AgentId,
    reader: &str,
    mut ends: Vec<HeldEnd>,
    still_open: &[String],
    early: Option<EarlyRelease<'_>>,
) -> String {
    ends.sort_by_key(|end| end.ended_at);
    let budget = transcript_budget(ends.len());
    let rendered: Vec<RenderedEnd> = ends
        .iter()
        .map(|end| render_end(state, agent_id, reader, end, budget))
        .collect();
    format_dm_ends_report(&rendered, reader, still_open, early)
}

/// `"A"`, `"A" and "B"`, `"A", "B" and "C"`.
fn quoted_names(names: &[String]) -> String {
    let quoted: Vec<String> = names.iter().map(|n| format!("\"{n}\"")).collect();
    match quoted.split_last() {
        None => String::new(),
        Some((last, [])) => last.clone(),
        Some((last, rest)) => format!("{} and {last}", rest.join(", ")),
    }
}

/// Format the combined DM-ended report from `prompts/dm_ends_report.md`.
///
/// `ends` are rendered as sections in end-time order. `still_open` names
/// the sibling DMs that have not ended (a deadline release); `early` notes a
/// conversation that was cut short. Filled in one pass ([`fill_template`]),
/// so nothing a peer wrote into a transcript is read as a placeholder.
pub(super) fn format_dm_ends_report(
    ends: &[RenderedEnd],
    self_name: &str,
    still_open: &[String],
    early: Option<EarlyRelease<'_>>,
) -> String {
    let mut ordered: Vec<&RenderedEnd> = ends.iter().collect();
    ordered.sort_by_key(|end| end.ended_at);

    let mut sections = String::new();
    for end in ordered {
        let peer = &end.peer_name;
        let ended = end.ended_at.format("%H:%M UTC");
        sections.push_str(&format!(
            "--- Conversation with \"{peer}\" (ended {ended}) ---\n"
        ));
        sections.push_str(&end.reason_text);
        sections.push_str("\n\n");
        if end.transcript.text.is_empty() {
            sections.push_str(&format!(
                "(The transcript could not be loaded. Use read_messages(from: \"{peer}\").)"
            ));
        } else {
            sections.push_str(&end.transcript.text);
        }
        match &end.actions {
            OwnActions::Listed(block) if !block.is_empty() => {
                sections.push_str("\n\n");
                sections.push_str(block);
            }
            OwnActions::Unavailable => sections.push_str(
                "\n\n(Your tool calls in that conversation could not be loaded, so this \
                 shows only the messages.)",
            ),
            OwnActions::Listed(_) | OwnActions::None => {}
        }
        sections.push_str("\n\n");
    }
    // The template has `{sections}\n{still_open_note}\n`: with no trailing
    // break here, an empty note leaves exactly one blank line after the last
    // section, and a note (`\n<note>\n`) sits between two blank lines.
    let sections = sections.trim_end().to_string();

    let mut notes: Vec<String> = Vec::new();
    match early {
        Some(EarlyRelease::CutShort { peer_name, reason }) => notes.push(format!(
            "Your conversation with \"{peer_name}\" was cut short before it finished ({}), so \
             it is not reported above. Use read_messages(from: \"{peer_name}\") to review it.",
            interrupted_end_cause(reason)
        )),
        Some(EarlyRelease::RoutedToJob { peer_name }) => notes.push(format!(
            "Your conversation with \"{peer_name}\" has also ended; it is reported in the \
             scheduled job it belongs to, not here."
        )),
        None => {}
    }
    if !still_open.is_empty() {
        let (noun, outcome) = if still_open.len() == 1 {
            ("conversation", "Its outcome")
        } else {
            ("conversations", "Their outcomes")
        };
        notes.push(format!(
            "Still in progress, not yet reported: {noun} with {}. {outcome} will arrive in a \
             later turn.",
            quoted_names(still_open)
        ));
    }
    let still_open_note = if notes.is_empty() {
        String::new()
    } else {
        format!("\n{}\n", notes.join("\n"))
    };

    fill_template(
        DM_ENDS_REPORT_TEMPLATE,
        &[
            ("sections", &sections),
            ("still_open_note", &still_open_note),
            ("self_name", self_name),
        ],
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;
    use std::sync::atomic::{AtomicU64, Ordering};

    fn at(minute: u32) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 12, 1, 10, minute, 0).unwrap()
    }

    fn rendered(peer: &str, minute: u32, transcript: &str) -> RenderedEnd {
        RenderedEnd {
            peer_name: peer.to_string(),
            reason_text: format!("Your DM conversation with agent \"{peer}\" has ended."),
            transcript: DmTranscript {
                text: transcript.to_string(),
                has_reader_lines: true,
            },
            actions: OwnActions::None,
            ended_at: at(minute),
        }
    }

    fn held(peer: &str) -> HeldEnd {
        HeldEnd {
            peer_name: peer.to_string(),
            reason: ConversationEndReason::Ignored,
            self_notification: true,
            dm_session_id: SessionId::deterministic_dm("lead", peer),
            ended_marker: None,
            ended_at: Utc::now(),
        }
    }

    /// A clock the test moves by hand.
    fn manual_clock() -> (HoldClock, Arc<AtomicU64>) {
        let base = Instant::now();
        let offset = Arc::new(AtomicU64::new(0));
        let reading = Arc::clone(&offset);
        let clock: HoldClock =
            Arc::new(move || base + Duration::from_secs(reading.load(Ordering::SeqCst)));
        (clock, offset)
    }

    #[test]
    fn ends_report_orders_sections_by_end_time() {
        let report = format_dm_ends_report(
            &[
                rendered("coder", 9, "[10:08] coder: fixed"),
                rendered("reviewer", 3, "[10:02] reviewer: two issues"),
            ],
            "lead",
            &[],
            None,
        );
        let reviewer = report
            .find("--- Conversation with \"reviewer\" (ended 10:03 UTC) ---\n")
            .unwrap();
        let coder = report
            .find("--- Conversation with \"coder\" (ended 10:09 UTC) ---\n")
            .unwrap();
        assert!(reviewer < coder, "earlier end first: {report}");
        assert!(report.starts_with("[DM conversations ended]"), "{report}");
        assert!(report.contains("lines marked \"You (lead)\""), "{report}");
        assert!(!report.contains("Still in progress"), "{report}");
        assert!(
            report.contains("[10:08] coder: fixed\n\nThe transcripts"),
            "no stray note, one blank line before the closing text: {report}"
        );
    }

    #[test]
    fn ends_report_values_are_not_rescanned_for_placeholders() {
        let report = format_dm_ends_report(
            &[rendered(
                "coder",
                1,
                "[10:00] coder: see {still_open_note} and {self_name} and {sections}",
            )],
            "lead",
            &["reviewer".to_string()],
            None,
        );
        assert!(
            report.contains("see {still_open_note} and {self_name} and {sections}"),
            "a peer's braces stay as written: {report}"
        );
        assert_eq!(report.matches("Still in progress").count(), 1, "{report}");
    }

    #[test]
    fn ends_report_names_still_open_peers_and_cut_short_conversations() {
        let report = format_dm_ends_report(
            &[rendered("reviewer", 1, "[10:00] reviewer: ok")],
            "lead",
            &["coder".to_string()],
            None,
        );
        assert!(
            report.contains(
                "Still in progress, not yet reported: conversation with \"coder\". Its outcome \
                 will arrive in a later turn."
            ),
            "{report}"
        );
        let two = format_dm_ends_report(
            &[rendered("reviewer", 1, "x")],
            "lead",
            &["coder".to_string(), "tester".to_string()],
            None,
        );
        assert!(
            two.contains("conversations with \"coder\" and \"tester\". Their outcomes"),
            "{two}"
        );

        let reason = ConversationEndReason::UserCancelled;
        let cut = format_dm_ends_report(
            &[rendered("reviewer", 1, "x")],
            "lead",
            &[],
            Some(EarlyRelease::CutShort {
                peer_name: "coder",
                reason: &reason,
            }),
        );
        assert!(
            cut.contains("Your conversation with \"coder\" was cut short before it finished (the run was cancelled by the user)"),
            "{cut}"
        );
        assert!(cut.contains("read_messages(from: \"coder\")"), "{cut}");

        let routed = format_dm_ends_report(
            &[rendered("reviewer", 1, "x")],
            "lead",
            &[],
            Some(EarlyRelease::RoutedToJob { peer_name: "coder" }),
        );
        assert!(
            routed.contains(
                "Your conversation with \"coder\" has also ended; it is reported in the \
                 scheduled job it belongs to, not here."
            ),
            "{routed}"
        );
    }

    #[test]
    fn ends_report_lists_actions_and_says_when_they_are_missing() {
        let mut with_actions = rendered("coder", 1, "[10:00] You (lead): fix it");
        with_actions.actions =
            OwnActions::Listed("Your actions there:\n[10:00] sent to \"x\": \"y\"".to_string());
        let mut missing = rendered("reviewer", 2, "[10:01] reviewer: ok");
        missing.actions = OwnActions::Unavailable;
        let report = format_dm_ends_report(&[with_actions, missing], "lead", &[], None);
        assert!(
            report.contains("[10:00] You (lead): fix it\n\nYour actions there:\n"),
            "{report}"
        );
        assert!(
            report.contains("could not be loaded, so this shows only the messages"),
            "{report}"
        );
    }

    #[test]
    fn per_dm_budget_shares_the_total_with_a_floor() {
        assert_eq!(transcript_budget(1), 12_000);
        assert_eq!(transcript_budget(2), 6_000);
        assert_eq!(transcript_budget(3), 4_000);
        assert_eq!(transcript_budget(20), 1_500);
        assert_eq!(transcript_budget(0), transcript_budget(1));
    }

    #[test]
    fn hold_groups_by_agent_and_chat_and_expires_on_the_clock() {
        let (clock, offset) = manual_clock();
        let holds = HeldDmEnds::with_clock(clock);
        let (lead, chat) = (AgentId::new(), SessionId::new());
        holds.hold(lead, chat, "web", held("reviewer"), vec!["coder".into()]);
        offset.store(HOLD_MAX_SECS - 10, Ordering::SeqCst);
        holds.hold(lead, chat, "web", held("tester"), vec!["coder".into()]);
        assert!(holds.is_holding(lead, chat));
        assert!(!holds.is_holding(AgentId::new(), chat));
        assert!(
            holds.take_expired().is_empty(),
            "the deadline runs from the first hold"
        );

        offset.store(HOLD_MAX_SECS, Ordering::SeqCst);
        let expired = holds.take_expired();
        assert_eq!(expired.len(), 1);
        let peers: Vec<&str> = expired[0]
            .ends
            .iter()
            .map(|e| e.peer_name.as_str())
            .collect();
        assert_eq!(peers, ["reviewer", "tester"]);
        assert_eq!(expired[0].still_open, ["coder"]);
        assert!(!holds.is_holding(lead, chat), "a released group is gone");
    }

    fn msg(id: &str, minute: u32, end: bool) -> alms_session::Message {
        alms_session::Message {
            id: id.to_string(),
            role: alms_session::Role::User,
            content: alms_session::Content::Text(if end { String::new() } else { id.into() }),
            timestamp: alms_core::Timestamp(at(minute)),
            metadata: Some(if end {
                serde_json::json!({"message_type": "dm_ended"})
            } else {
                serde_json::json!({"from_agent": "a", "message_type": "dm"})
            }),
        }
    }

    #[test]
    fn conversation_window_is_bounded_by_the_ends_own_marker() {
        let messages = [
            msg("m0", 0, false),
            msg("e1", 1, true),
            msg("m2", 2, false),
            msg("m3", 3, false),
            msg("e4", 4, true),
            // The pair's next conversation, started before the report.
            msg("m5", 5, false),
            msg("e6", 6, true),
            msg("m7", 7, false),
        ];
        let marker = |id: &str, minute| DmEndMarker {
            message_id: id.to_string(),
            at: at(minute),
        };
        assert_eq!(
            conversation_window(&messages, Some(&marker("e4", 4))).unwrap(),
            ConversationWindow {
                start: 2,
                end: 4,
                since: Some(at(1)),
                until: Some(at(4)),
            }
        );
        assert_eq!(
            conversation_window(&messages, Some(&marker("e1", 1))).unwrap(),
            ConversationWindow {
                start: 0,
                end: 1,
                since: None,
                until: Some(at(1)),
            }
        );
        // A marker that is not in the session: nothing, never a guess. A
        // later end marker at the same time (e6) or the latest conversation
        // (m7) would be another conversation reported as this one.
        assert_eq!(
            conversation_window(&messages, Some(&marker("gone", 6))),
            None
        );
        assert_eq!(
            conversation_window(&messages, Some(&marker("gone", 4))),
            None
        );
        assert_eq!(conversation_window(&[], Some(&marker("e4", 4))), None);
        // No marker: the latest conversation, still open here.
        assert_eq!(
            conversation_window(&messages, None).unwrap(),
            ConversationWindow {
                start: 7,
                end: 8,
                since: Some(at(6)),
                until: None,
            }
        );
        // No marker, latest conversation closed: up to its marker.
        assert_eq!(
            conversation_window(&messages[..7], None).unwrap(),
            ConversationWindow {
                start: 5,
                end: 6,
                since: Some(at(4)),
                until: Some(at(6)),
            }
        );
    }
}
