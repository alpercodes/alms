// SPDX-License-Identifier: Apache-2.0

//! Agent-to-agent message bus (Layer 2 -- Phase 1: DM only).
//!
//! The `MessageBus` routes messages between agents via shared DM sessions.
//! Each DM conversation uses a **single shared session** -- both agents
//! read from and write to the same session. All messages are stored as
//! `Role::User` with `{from_agent, from_agent_id}` metadata. The
//! `ContextBuilder` performs perspective mapping at context-building time:
//! messages where `from_agent == self` become `"assistant"`, others stay
//! `"user"`.
//!
//! ## Loop prevention
//!
//! The MessageBus tracks a **depth counter** per DM pair that counts
//! consecutive bounces (A->B->A->B...). Delivery is refused when depth
//! exceeds `MAX_DM_DEPTH`. The depth counter resets automatically when
//! no messages have been exchanged for `DEPTH_EXPIRY_SECS` seconds,
//! allowing fresh conversation bursts after a quiet period.
//!
//! ## Module layout
//!
//! - [`bus`] -- `MessageBus` struct and `MessageSender` trait implementation
//! - `mod` (this file) -- shared types (`RunTrigger`, `MessageSource`) and constants

mod bus;

#[cfg(test)]
mod tests;

// Re-export the public API so external callers still use
// `alms_coordinator::message_bus::MessageBus` etc.
pub use bus::MessageBus;

use alms_core::{AgentId, SessionId};
use alms_tools::message_sender::ConversationEndReason;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

/// Maximum message forwarding depth. Prevents infinite A -> B -> A loops.
const MAX_DM_DEPTH: u32 = 20;

/// Seconds of inactivity after which the depth counter resets for a DM pair.
///
/// Raised from 60s to 1800s (30 minutes) because complex agent runs can
/// easily exceed one minute. See discussion on #362 / decision D5 in #384.
const DEPTH_EXPIRY_SECS: u64 = 1800;

/// A per-DM-pair inactivity stamp, taken when the pair was last touched.
///
/// Recorded at activity time (`ActivityStamp::now`) and queried with
/// [`ActivityStamp::is_expired`] once `DEPTH_EXPIRY_SECS` of quiet have
/// passed. It stores the *deadline* rather than the activity instant, so
/// expiry is a forward comparison (`now >= deadline`) instead of a backward
/// one (`now - stamp >= window`).
///
/// That representation is what makes an expired stamp constructible without
/// subtracting from `Instant::now()`. Backdating a real `Instant` is not
/// portable: on Windows the `Instant` epoch is system boot, so
/// `Instant::now() - Duration::from_secs(DEPTH_EXPIRY_SECS + 1)` underflows
/// and panics with "overflow when subtracting duration from instant" whenever
/// machine uptime is below 30 minutes. Tests use
/// `ActivityStamp::already_expired` instead, which never subtracts and so
/// cannot depend on how recently the machine booted. See #1240.
#[derive(Debug, Clone, Copy)]
pub(crate) struct ActivityStamp {
    /// The instant at which the stamped entry becomes reclaimable.
    expires_at: Instant,
}

impl ActivityStamp {
    /// Stamp activity as happening now: expires `DEPTH_EXPIRY_SECS` from now.
    pub(crate) fn now() -> Self {
        Self {
            expires_at: Instant::now() + Duration::from_secs(DEPTH_EXPIRY_SECS),
        }
    }

    /// Whether `DEPTH_EXPIRY_SECS` have elapsed since the stamped activity.
    pub(crate) fn is_expired(&self) -> bool {
        Instant::now() >= self.expires_at
    }

    /// Stamp an entry that is *already* past its inactivity window.
    ///
    /// Test-only seam for fabricating an expired entry. `Instant` is
    /// monotonic and non-decreasing, so the `Instant::now()` read inside a
    /// later [`is_expired`](Self::is_expired) is always `>=` this one and the
    /// stamp always reads as expired — with no dependence on system uptime.
    #[cfg(test)]
    pub(crate) fn already_expired() -> Self {
        Self {
            expires_at: Instant::now(),
        }
    }
}

/// Buffer capacity for the bounded `RunTrigger` channel (#842 / B11).
///
/// Was an unbounded channel — a runaway producer (e.g. a tight DM ping-pong
/// or a burst of `ConversationEnded` notifications) could grow it without
/// limit. Producers reserve capacity before mutating DM state. A full buffer
/// therefore produces an explicit, side-effect-free delivery error instead
/// of blocking an agent run that may be needed to free gateway queue space.
pub const RUN_TRIGGER_CHANNEL_CAPACITY: usize = 1024;

/// Buffer capacity for the bounded `DmEvent` channel (#842 / B11).
///
/// Same rationale as [`RUN_TRIGGER_CHANNEL_CAPACITY`]; these events drive
/// live DM SSE forwarding and are pushed with back-pressure.
pub const DM_EVENT_CHANNEL_CAPACITY: usize = 1024;

// ---------------------------------------------------------------------------
// RunTrigger -- sent to the gateway to create runs
// ---------------------------------------------------------------------------

/// A request to create a run on a target agent's session.
///
/// The gateway's `run_trigger_loop` receives these and creates runs.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunTrigger {
    pub agent_id: AgentId,
    pub session_id: SessionId,
    pub input: String,
    pub source: MessageSource,
    /// Context ID for the target session (needed by execute_run).
    pub context_id: String,
}

// ---------------------------------------------------------------------------
// DmEvent -- forwarded to the gateway for SSE emission to DM session viewers
// ---------------------------------------------------------------------------

/// An event that occurs on a DM session and needs to be forwarded to SSE
/// subscribers watching that session.
///
/// The `MessageBus` has no access to the gateway's SSE infrastructure, so it
/// sends these events via a channel that the gateway's `dm_event_loop`
/// consumes.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DmEvent {
    /// The DM session that the message was persisted to.
    pub session_id: SessionId,
    /// The agent who sent/authored the message.
    pub from_agent: String,
    /// The agent ID of the sender.
    pub from_agent_id: AgentId,
    /// The message text that was persisted.
    pub message: String,
    /// Timestamp of the message.
    pub ts: DateTime<Utc>,
}

/// Who originated the message.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum MessageSource {
    /// Peer-to-peer DM from another agent.
    Agent {
        from_agent: AgentId,
        from_name: String,
    },
    /// Subagent completion notification (bridged from the existing channel).
    SubagentCompletion,
    /// A DM conversation was ended (ignore_message or depth exceeded).
    ///
    /// Both the peer and the sender (when the sender has a source session)
    /// receive a one-shot notification run so they can act on the
    /// conversation outcome. See #384 for the full lifecycle design and
    /// #556 for the sender self-notification addition.
    ConversationEnded {
        from_agent: AgentId,
        from_name: String,
        reason: ConversationEndReason,
        /// `true` for the ender's own self-notification (#556 / #1215): the
        /// RECIPIENT is the agent that ended the DM, and `from_name` is the
        /// PEER. The formatter must then use self-appropriate wording and must
        /// NEVER attribute the ending to `from_name`. `false` for the peer
        /// notification (the normal case), where `from_name` IS the ender and
        /// "Agent {from_name} ended the conversation" is correct.
        self_notification: bool,
        /// The session the target agent was in when they first called
        /// `send_message` for this DM pair (e.g. `web-chat-12345`).
        /// If present, the notification run is routed to this session so
        /// the user sees the agent's reaction. If `None`, the notification
        /// falls back to the `notifications:{agent}` session.
        ///
        /// For the peer trigger, this is the peer's source session.
        /// For the sender self-notification (#556), this is the sender's
        /// own source session.
        source_session_id: Option<SessionId>,
        /// The recipient's OTHER DMs that are still open and were started
        /// from the same `source_session_id` (named by peer), when this end
        /// was emitted. Empty when there is no source session or no such DM.
        ///
        /// The gateway uses it to hold this end's report on a user-facing
        /// chat until the last of those DMs ends, then runs one combined
        /// report (see `HeldDmEnds` in the gateway). A sibling is open when
        /// its pair has a source entry for the recipient pointing at the
        /// same session and its inactivity stamp has not expired. Computed
        /// by `end_conversation_locked` after this pair's own entries are
        /// removed, under one bus-wide lock, so of two ends racing to be the
        /// last, at most one sees the other as open: the worst case is two
        /// reports, never a hold nothing releases (the gateway's deadline
        /// bounds even that).
        #[serde(default)]
        open_sibling_dms: Vec<String>,
        /// The `dm_ended` marker this end wrote to the DM session: its
        /// message id and timestamp. A report built later than the end (a
        /// held one) bounds the conversation it renders to the window
        /// between the previous end marker and this one, so a conversation
        /// the pair started meanwhile is not reported as this one. `None`
        /// only for triggers not built by the bus (tests, old payloads).
        #[serde(default)]
        ended_marker: Option<DmEndMarker>,
    },
}

/// Identity of the `dm_ended` marker a conversation end wrote: see
/// [`MessageSource::ConversationEnded::ended_marker`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DmEndMarker {
    /// The marker message's id in the DM session.
    pub message_id: String,
    /// The marker message's timestamp.
    pub at: DateTime<Utc>,
}
