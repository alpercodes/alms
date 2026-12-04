// SPDX-License-Identifier: Apache-2.0

use super::*;
use alms_core::{AgentId, SessionId, dm_context_id};
use alms_session::SessionConfig;
use alms_tools::message_sender::{ConversationEndReason, MessageSender, SendError};
use std::sync::Arc;
use tokio::sync::mpsc;

fn setup() -> (Arc<MessageBus>, mpsc::Receiver<RunTrigger>) {
    let session_manager = Arc::new(alms_session::SessionManager::new(SessionConfig::default()));
    // Bounded (#842 / B11) to match the production channel shape; generous
    // capacity so depth-exhaustion loops never block the test.
    let (tx, rx) = mpsc::channel(MAX_DM_DEPTH as usize + 16);
    let bus = Arc::new(MessageBus::new(session_manager, tx));
    (bus, rx)
}

/// After `exhaust_depth`, returns the identity of the agent whose next
/// send will overflow: `(sender_name, sender_id, peer_name, peer_id)`.
///
/// `MAX_DM_DEPTH` alternating messages start with alice (even indices),
/// so the next sender depends on whether the total count is even or odd.
fn overflow_sender(a: AgentId, b: AgentId) -> (&'static str, AgentId, &'static str, AgentId) {
    if MAX_DM_DEPTH.is_multiple_of(2) {
        ("alice", a, "bob", b)
    } else {
        ("bob", b, "alice", a)
    }
}

/// Send MAX_DM_DEPTH alternating messages between alice and bob to exhaust
/// the depth counter. After calling this, the next alternating send will
/// trigger `SendError::DepthExceeded`.
async fn exhaust_depth(bus: &MessageBus, alice_id: AgentId, bob_id: AgentId) {
    for i in 0..MAX_DM_DEPTH {
        if i % 2 == 0 {
            bus.send("alice", alice_id, "bob", bob_id, "ping", None)
                .await
                .unwrap();
        } else {
            bus.send("bob", bob_id, "alice", alice_id, "pong", None)
                .await
                .unwrap();
        }
    }
}

#[tokio::test]
async fn test_send_creates_shared_session() {
    let (bus, mut rx) = setup();
    let sender_id = AgentId::new();
    let recipient_id = AgentId::new();

    let receipt = bus
        .send("alice", sender_id, "bob", recipient_id, "Hello Bob!", None)
        .await
        .unwrap();

    // Both sides should resolve to the same session
    let expected_id = SessionId::deterministic_dm("alice", "bob");
    assert_eq!(receipt.session_id, expected_id);

    // Session should have one User message with from_agent metadata
    let history = bus.session_manager.get_history(receipt.session_id).unwrap();
    assert_eq!(history.len(), 1);
    assert_eq!(history[0].role, alms_session::Role::User);
    let meta = history[0].metadata.as_ref().unwrap();
    assert_eq!(meta["from_agent"], "alice");
    assert_eq!(meta["message_type"], "dm");

    // RunTrigger should have been emitted for the recipient
    let trigger = rx.try_recv().unwrap();
    assert_eq!(trigger.agent_id, recipient_id);
    assert_eq!(trigger.session_id, expected_id);
    assert_eq!(trigger.input, "Hello Bob!");
}

#[tokio::test]
async fn test_shared_session_accumulates_messages() {
    let (bus, _rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // Alice sends to Bob
    let r1 = bus
        .send("alice", alice_id, "bob", bob_id, "Hello Bob!", None)
        .await
        .unwrap();

    // Bob sends to Alice (same shared session, reversed order)
    let r2 = bus
        .send("bob", bob_id, "alice", alice_id, "Hi Alice!", None)
        .await
        .unwrap();

    // Both should resolve to the same session
    assert_eq!(r1.session_id, r2.session_id);

    // Session should have two messages
    let history = bus.session_manager.get_history(r1.session_id).unwrap();
    assert_eq!(history.len(), 2);
    assert_eq!(history[0].metadata.as_ref().unwrap()["from_agent"], "alice");
    assert_eq!(history[1].metadata.as_ref().unwrap()["from_agent"], "bob");

    // Both messages stored as Role::User
    assert_eq!(history[0].role, alms_session::Role::User);
    assert_eq!(history[1].role, alms_session::Role::User);
}

#[tokio::test]
async fn test_self_message_rejected() {
    let (bus, _rx) = setup();
    let agent_id = AgentId::new();

    let err = bus
        .send("alice", agent_id, "alice", agent_id, "echo", None)
        .await
        .unwrap_err();

    assert!(matches!(err, SendError::SelfMessage));
}

#[tokio::test]
async fn test_depth_exceeded_rejected() {
    let (bus, _rx) = setup();
    let a = AgentId::new();
    let b = AgentId::new();

    exhaust_depth(&bus, a, b).await;

    // Next alternating message should be rejected (depth > MAX_DM_DEPTH)
    let (sender, sender_id, peer, peer_id) = overflow_sender(a, b);
    let err = bus
        .send(sender, sender_id, peer, peer_id, "one more", None)
        .await
        .unwrap_err();
    assert!(matches!(err, SendError::DepthExceeded));
}

#[tokio::test]
async fn test_reply_not_blocked() {
    let (bus, _rx) = setup();
    let a = AgentId::new();
    let b = AgentId::new();

    // A -> B succeeds
    bus.send("alice", a, "bob", b, "msg1", None).await.unwrap();

    // B -> A should succeed immediately (no cooldown blocking replies)
    bus.send("bob", b, "alice", a, "reply", None).await.unwrap();
}

#[tokio::test]
async fn test_different_pairs_independent() {
    let (bus, _rx) = setup();
    let a = AgentId::new();
    let b = AgentId::new();
    let c = AgentId::new();

    // A -> B succeeds
    bus.send("alice", a, "bob", b, "msg1", None).await.unwrap();

    // A -> C should also succeed (different pair)
    bus.send("alice", a, "charlie", c, "msg2", None)
        .await
        .unwrap();
}

#[tokio::test]
async fn test_message_metadata_has_from_agent() {
    let (bus, _rx) = setup();
    let a = AgentId::new();
    let b = AgentId::new();

    let receipt = bus.send("alice", a, "bob", b, "Hello", None).await.unwrap();

    let history = bus.session_manager.get_history(receipt.session_id).unwrap();
    let meta = history[0].metadata.as_ref().unwrap();
    assert_eq!(meta["from_agent"], "alice");
    assert_eq!(meta["from_agent_id"], a.0.to_string());
}

#[tokio::test]
async fn test_depth_resets_after_activity_expires() {
    let (bus, _rx) = setup();
    let a = AgentId::new();
    let b = AgentId::new();

    exhaust_depth(&bus, a, b).await;

    // Next message should be rejected (depth exceeded)
    let (sender, sender_id, peer, peer_id) = overflow_sender(a, b);
    let err = bus
        .send(sender, sender_id, peer, peer_id, "overflow", None)
        .await
        .unwrap_err();
    assert!(matches!(err, SendError::DepthExceeded));

    // Simulate activity expiry: stamp this pair as already past its window.
    let dm_ctx = dm_context_id("alice", "bob");
    bus.last_activity
        .insert(dm_ctx.clone(), ActivityStamp::already_expired());

    // After activity expires, depth should be reset -- sending should succeed.
    let receipt = bus
        .send("alice", a, "bob", b, "fresh start", None)
        .await
        .unwrap();
    assert_eq!(
        receipt.session_id,
        SessionId::deterministic_dm("alice", "bob")
    );
}

/// Integration test: full DM round-trip through MessageBus verifying
/// shared session, correct metadata, and no duplicate messages.
///
/// This test exercises the flow that was broken by C1 (session split)
/// and C2 (double-write). It verifies that:
/// 1. MessageBus writes the sender's message to the shared DM session.
/// 2. The RunTrigger contains the correct session_id and context_id.
/// 3. Looking up the session by the deterministic SessionId finds the
///    message that was written.
/// 4. No duplicate messages exist in the session.
#[tokio::test]
async fn test_full_dm_roundtrip_no_duplicate() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // Step 1: Alice sends a message to Bob via the MessageBus.
    let receipt = bus
        .send(
            "alice",
            alice_id,
            "bob",
            bob_id,
            "Hello Bob, how are you?",
            None,
        )
        .await
        .unwrap();

    let expected_session_id = SessionId::deterministic_dm("alice", "bob");
    assert_eq!(receipt.session_id, expected_session_id);

    // Step 2: Verify the RunTrigger was emitted with correct fields.
    let trigger = rx.try_recv().unwrap();
    assert_eq!(trigger.agent_id, bob_id);
    assert_eq!(trigger.session_id, expected_session_id);
    assert_eq!(trigger.input, "Hello Bob, how are you?");
    assert_eq!(trigger.context_id, dm_context_id("alice", "bob"));

    // Step 3: Verify the shared session has exactly ONE message
    // (written by MessageBus) — no duplicate.
    let history = bus
        .session_manager
        .get_history(expected_session_id)
        .unwrap();
    assert_eq!(
        history.len(),
        1,
        "Session should have exactly 1 message (from MessageBus), not {}",
        history.len()
    );

    // Step 4: Verify metadata is correct (from_agent present).
    let msg = &history[0];
    assert_eq!(msg.role, alms_session::Role::User);
    let meta = msg.metadata.as_ref().expect("metadata should be present");
    assert_eq!(meta["from_agent"], "alice");
    assert_eq!(meta["from_agent_id"], alice_id.0.to_string());
    assert_eq!(meta["message_type"], "dm");

    // Step 5: The shared session should be findable by SessionId directly
    // (this is what run_on_session uses — if this fails, C1 is not fixed).
    let session = bus.session_manager.get(expected_session_id).unwrap();
    assert_eq!(session.id, expected_session_id);

    // Step 6: A second message from Bob should use the SAME session.
    let receipt2 = bus
        .send("bob", bob_id, "alice", alice_id, "I'm fine, thanks!", None)
        .await
        .unwrap();
    assert_eq!(receipt2.session_id, expected_session_id);

    let history2 = bus
        .session_manager
        .get_history(expected_session_id)
        .unwrap();
    assert_eq!(
        history2.len(),
        2,
        "Session should have exactly 2 messages after Bob's reply"
    );
    assert_eq!(
        history2[0].metadata.as_ref().unwrap()["from_agent"],
        "alice"
    );
    assert_eq!(history2[1].metadata.as_ref().unwrap()["from_agent"], "bob");
}

#[tokio::test]
async fn test_expired_entries_cleaned_up() {
    let (bus, _rx) = setup();
    let a = AgentId::new();
    let b = AgentId::new();
    let c = AgentId::new();

    // Create two DM pairs: alice-bob and alice-charlie
    bus.send("alice", a, "bob", b, "hi bob", None)
        .await
        .unwrap();
    bus.send("alice", a, "charlie", c, "hi charlie", None)
        .await
        .unwrap();

    let ab_ctx = dm_context_id("alice", "bob");
    let ac_ctx = dm_context_id("alice", "charlie");

    // Both pairs should have entries in the DashMaps
    assert!(bus.depths.contains_key(&ab_ctx));
    assert!(bus.depths.contains_key(&ac_ctx));
    assert!(bus.last_activity.contains_key(&ab_ctx));
    assert!(bus.last_activity.contains_key(&ac_ctx));

    // Expire alice-bob by stamping its last_activity as already past
    bus.last_activity
        .insert(ab_ctx.clone(), ActivityStamp::already_expired());

    // Sending any message triggers opportunistic cleanup of expired pairs
    bus.send("alice", a, "charlie", c, "still here", None)
        .await
        .unwrap();

    // alice-bob should have been cleaned up (expired)
    assert!(
        !bus.depths.contains_key(&ab_ctx),
        "expired depths entry should be removed"
    );
    assert!(
        !bus.last_activity.contains_key(&ab_ctx),
        "expired last_activity entry should be removed"
    );

    // alice-charlie should still be present (active)
    assert!(bus.depths.contains_key(&ac_ctx));
    assert!(bus.last_activity.contains_key(&ac_ctx));
}

/// B7 (#1154): `send()` must co-create the `depths` and `last_activity`
/// entries for a pair, so a depth entry can ALWAYS be reclaimed by the
/// inactivity sweep (which keys off `last_activity`). Pre-fix, the depth
/// entry was created before `append_message`, and `last_activity` only on
/// the success path — a first-message append failure left a `depths` entry
/// that no sweep could ever remove.
#[tokio::test]
async fn test_send_co_creates_depth_and_last_activity() {
    let (bus, _rx) = setup();
    let a = AgentId::new();
    let b = AgentId::new();

    bus.send("alice", a, "bob", b, "hi", None).await.unwrap();

    let ab_ctx = dm_context_id("alice", "bob");
    assert!(bus.depths.contains_key(&ab_ctx), "depth entry must exist");
    assert!(
        bus.last_activity.contains_key(&ab_ctx),
        "last_activity must be co-created with the depth entry (B7) so the \
         pair is always reclaimable by the inactivity sweep"
    );
}

/// B7 (#1154) regression: directly reproduce the leak the bug produced — a
/// `depths` entry with NO matching `last_activity` — and confirm two things:
/// (1) the opportunistic sweep cannot reclaim such an orphan (it iterates
/// `last_activity` keys only), proving the leak is real; and (2) a `send()`
/// to that pair re-stamps `last_activity` via the B7 floor (BEFORE the
/// append that can fail), restoring reclaimability.
#[tokio::test]
async fn test_orphaned_depth_entry_is_healed_by_send_floor_stamp() {
    let (bus, _rx) = setup();
    let a = AgentId::new();
    let b = AgentId::new();
    let c = AgentId::new();

    let ab_ctx = dm_context_id("alice", "bob");

    // Simulate the pre-fix leak: a depth entry with no `last_activity`
    // (what a failed first-message `send()` used to leave behind).
    bus.depths.insert(ab_ctx.clone(), ("alice".to_string(), 5));

    // Drive the opportunistic sweep via an unrelated pair. The sweep walks
    // `last_activity`, so the orphaned `depths` entry is NOT reclaimed — the
    // leak that B7 closes.
    bus.send("alice", a, "charlie", c, "hi", None)
        .await
        .unwrap();
    assert!(
        bus.depths.contains_key(&ab_ctx),
        "an orphaned depth entry (no last_activity) cannot be swept — this is \
         exactly the leak B7 addresses"
    );
    assert!(
        !bus.last_activity.contains_key(&ab_ctx),
        "the orphan still has no last_activity before the healing send"
    );

    // Now a real `send()` for the leaked pair. The B7 floor stamps
    // `last_activity` the moment the depth entry is (re)established, BEFORE
    // the depth-exceeded check and the append — so the pair is reclaimable
    // again regardless of what happens downstream.
    bus.send("alice", a, "bob", b, "ping", None).await.unwrap();
    assert!(
        bus.last_activity.contains_key(&ab_ctx),
        "send() must (re)stamp last_activity for the pair (B7 floor)"
    );

    // Confirm reclaimability end-to-end: expire it and sweep — the pair is
    // now removed, where the orphan never would have been.
    bus.last_activity
        .insert(ab_ctx.clone(), ActivityStamp::already_expired());
    bus.send("alice", a, "charlie", c, "sweep", None)
        .await
        .unwrap();
    assert!(
        !bus.depths.contains_key(&ab_ctx),
        "the previously-orphaned pair is now reclaimable via the sweep"
    );
}

// -----------------------------------------------------------------------
// end_conversation tests (#386)
// -----------------------------------------------------------------------

#[tokio::test]
async fn test_end_conversation_writes_marker_to_dm_session() {
    let (bus, mut _rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // Start a conversation so the DM session exists.
    bus.send("alice", alice_id, "bob", bob_id, "Hello Bob!", None)
        .await
        .unwrap();

    // Drain the send trigger.
    let _ = _rx.try_recv();

    // End the conversation from alice's side.
    bus.end_conversation(
        "alice",
        alice_id,
        "bob",
        bob_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    // The DM session should now contain 2 messages: the original DM + the marker.
    let session_id = SessionId::deterministic_dm("alice", "bob");
    let history = bus.session_manager.get_history(session_id).unwrap();
    assert_eq!(
        history.len(),
        2,
        "DM session should have 2 messages (dm + dm_ended marker)"
    );

    // Verify the marker message metadata.
    let marker = &history[1];
    let meta = marker
        .metadata
        .as_ref()
        .expect("marker should have metadata");
    assert_eq!(meta["message_type"], "dm_ended");
    assert_eq!(meta["ended_by"], "alice");
    assert_eq!(meta["reason"], "ignored");

    // Marker content should be empty.
    match &marker.content {
        alms_session::Content::Text(t) => {
            assert!(t.is_empty(), "marker content should be empty")
        }
        other => panic!("expected Text content, got {:?}", other),
    }
}

#[tokio::test]
async fn test_end_conversation_resets_depth_counter() {
    let (bus, _rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // Build up some depth with alternating messages.
    bus.send("alice", alice_id, "bob", bob_id, "ping", None)
        .await
        .unwrap();
    bus.send("bob", bob_id, "alice", alice_id, "pong", None)
        .await
        .unwrap();
    bus.send("alice", alice_id, "bob", bob_id, "ping2", None)
        .await
        .unwrap();

    let dm_ctx = dm_context_id("alice", "bob");
    assert!(
        bus.depths.contains_key(&dm_ctx),
        "depth counter should exist after messages"
    );

    // End the conversation.
    bus.end_conversation(
        "alice",
        alice_id,
        "bob",
        bob_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    // Depth counter and last_activity should both be removed.
    assert!(
        !bus.depths.contains_key(&dm_ctx),
        "depth counter should be reset after end_conversation"
    );
    assert!(
        !bus.last_activity.contains_key(&dm_ctx),
        "last_activity should be removed after end_conversation"
    );

    // A new conversation should be possible immediately (fresh depth).
    bus.send("alice", alice_id, "bob", bob_id, "fresh start", None)
        .await
        .unwrap();
    let entry = bus.depths.get(&dm_ctx).unwrap();
    assert_eq!(entry.value().1, 1, "depth should restart at 1");
}

#[tokio::test]
async fn test_end_conversation_emits_run_trigger_with_conversation_ended() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // Start a conversation.
    bus.send("alice", alice_id, "bob", bob_id, "Hello Bob!", None)
        .await
        .unwrap();

    // Drain the send trigger.
    let _ = rx.try_recv().unwrap();

    // End the conversation.
    bus.end_conversation(
        "alice",
        alice_id,
        "bob",
        bob_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    // A RunTrigger should have been emitted for the peer (bob).
    let trigger = rx.try_recv().expect("should have received a RunTrigger");

    // Verify trigger fields.
    assert_eq!(trigger.agent_id, bob_id);
    assert_eq!(
        trigger.context_id, "notifications:bob",
        "notification should target the notifications session"
    );
    assert_eq!(
        trigger.session_id,
        SessionId::deterministic("notifications:bob"),
        "session ID should be deterministic from the notification context"
    );
    assert_eq!(
        trigger.input,
        "[DM conversation ended] Agent alice ended the conversation."
    );

    // Verify source variant.
    match &trigger.source {
        MessageSource::ConversationEnded {
            from_agent,
            from_name,
            reason,
            ..
        } => {
            assert_eq!(*from_agent, alice_id);
            assert_eq!(from_name, "alice");
            assert_eq!(reason, &ConversationEndReason::Ignored);
        }
        other => panic!("expected ConversationEnded, got {:?}", other),
    }
}

#[tokio::test]
async fn test_end_conversation_depth_exceeded_reason() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // Start a conversation.
    bus.send("alice", alice_id, "bob", bob_id, "Hello!", None)
        .await
        .unwrap();
    let _ = rx.try_recv();

    // End with DepthExceeded reason.
    bus.end_conversation(
        "alice",
        alice_id,
        "bob",
        bob_id,
        ConversationEndReason::DepthExceeded,
    )
    .await
    .unwrap();

    // Verify marker has depth_exceeded reason.
    let session_id = SessionId::deterministic_dm("alice", "bob");
    let history = bus.session_manager.get_history(session_id).unwrap();
    let marker = history.last().unwrap();
    let meta = marker.metadata.as_ref().unwrap();
    assert_eq!(meta["reason"], "depth_exceeded");

    // Verify trigger source has the correct reason.
    let trigger = rx.try_recv().unwrap();
    match &trigger.source {
        MessageSource::ConversationEnded { reason, .. } => {
            assert_eq!(reason, &ConversationEndReason::DepthExceeded);
        }
        other => panic!("expected ConversationEnded, got {:?}", other),
    }
}

/// When send_message is called with a source session, the notification
/// run should be routed to that source session instead of `notifications:`.
#[tokio::test]
async fn test_source_session_routes_notification_to_source() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // Alice sends from her web-chat session.
    let alice_session = SessionId::new();
    // Create the session in the manager so get() works during end_conversation.
    bus.session_manager
        .get_or_create_shared(alice_session, "web-chat-alice");
    bus.send(
        "alice",
        alice_id,
        "bob",
        bob_id,
        "Hello Bob!",
        Some(alice_session),
    )
    .await
    .unwrap();
    let _ = rx.try_recv(); // drain send trigger

    // Bob replies from the DM session (no source session -- triggered by DM).
    bus.send("bob", bob_id, "alice", alice_id, "Hi Alice!", None)
        .await
        .unwrap();
    let _ = rx.try_recv(); // drain send trigger

    // Bob ends the conversation.
    bus.end_conversation(
        "bob",
        bob_id,
        "alice",
        alice_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    // The notification should go to Alice's source session (web-chat).
    let trigger = rx.try_recv().expect("should have received notification");
    assert_eq!(trigger.agent_id, alice_id);
    assert_eq!(
        trigger.session_id, alice_session,
        "notification should go to Alice's source session, not notifications:"
    );
    assert_eq!(trigger.context_id, "web-chat-alice");

    match &trigger.source {
        MessageSource::ConversationEnded {
            source_session_id, ..
        } => {
            assert_eq!(
                *source_session_id,
                Some(alice_session),
                "source_session_id should be Alice's web-chat session"
            );
        }
        other => panic!("expected ConversationEnded, got {:?}", other),
    }
}

/// When a DM-triggered agent replies via `send_message`, the sender's
/// session ID is the DM session itself. This should NOT be recorded as
/// a source session, because it would defeat the `notifications:` fallback.
///
/// Scenario: Alice sends from web-chat. Bob is triggered by the DM, so
/// Bob's run executes on the DM session. Bob calls `send_message("alice",
/// "reply")` with `sender_session_id = Some(dm_session_id)`. The DM session
/// should be filtered out, so Bob has no source session. When Alice ends
/// the conversation, Bob's notification falls back to `notifications:bob`.
#[tokio::test]
async fn test_dm_session_not_recorded_as_source_session() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // Alice sends from her web-chat session.
    let alice_session = SessionId::new();
    bus.session_manager
        .get_or_create_shared(alice_session, "web-chat-alice");
    bus.send(
        "alice",
        alice_id,
        "bob",
        bob_id,
        "Hello Bob!",
        Some(alice_session),
    )
    .await
    .unwrap();
    let _ = rx.try_recv(); // drain send trigger

    // Bob replies from within the DM session (DM-triggered agent).
    // In production, SendMessageTool passes the current session_id,
    // which for a DM-triggered run IS the DM session.
    let dm_session_id = SessionId::deterministic_dm("bob", "alice");
    bus.send(
        "bob",
        bob_id,
        "alice",
        alice_id,
        "Hi Alice!",
        Some(dm_session_id),
    )
    .await
    .unwrap();
    let _ = rx.try_recv(); // drain send trigger

    // Verify that the DM session was NOT stored as Bob's source session.
    let bob_key = (dm_context_id("bob", "alice"), "bob".to_string());
    assert!(
        !bus.source_sessions.contains_key(&bob_key),
        "DM session should not be recorded as Bob's source session"
    );

    // Alice's web-chat source session should still be recorded.
    let alice_key = (dm_context_id("alice", "bob"), "alice".to_string());
    assert!(
        bus.source_sessions.contains_key(&alice_key),
        "Alice's web-chat should still be recorded as her source session"
    );

    // Now Alice ends the conversation.
    bus.end_conversation(
        "alice",
        alice_id,
        "bob",
        bob_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    // Bob's notification should fall back to notifications:bob
    // (not the DM session).
    let trigger = rx.try_recv().expect("should have received notification");
    assert_eq!(trigger.agent_id, bob_id);
    assert_eq!(
        trigger.context_id, "notifications:bob",
        "notification should fall back to notifications:bob, not the DM session"
    );
    assert_eq!(
        trigger.session_id,
        SessionId::deterministic("notifications:bob"),
    );

    match &trigger.source {
        MessageSource::ConversationEnded {
            source_session_id, ..
        } => {
            assert!(
                source_session_id.is_none(),
                "source_session_id should be None (DM session was filtered out)"
            );
        }
        other => panic!("expected ConversationEnded, got {:?}", other),
    }
}

/// When no source session is provided, notification falls back to
/// the `notifications:` session (existing behavior).
#[tokio::test]
async fn test_no_source_session_falls_back_to_notifications() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // Both agents send without a source session (e.g. both triggered by DMs).
    bus.send("alice", alice_id, "bob", bob_id, "Hello!", None)
        .await
        .unwrap();
    let _ = rx.try_recv();

    bus.send("bob", bob_id, "alice", alice_id, "Hi!", None)
        .await
        .unwrap();
    let _ = rx.try_recv();

    // Alice ends the conversation.
    bus.end_conversation(
        "alice",
        alice_id,
        "bob",
        bob_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    // The notification should fall back to notifications:bob.
    let trigger = rx.try_recv().expect("should have received notification");
    assert_eq!(trigger.agent_id, bob_id);
    assert_eq!(trigger.context_id, "notifications:bob");
    assert_eq!(
        trigger.session_id,
        SessionId::deterministic("notifications:bob"),
    );

    match &trigger.source {
        MessageSource::ConversationEnded {
            source_session_id, ..
        } => {
            assert!(
                source_session_id.is_none(),
                "source_session_id should be None when no source session was provided"
            );
        }
        other => panic!("expected ConversationEnded, got {:?}", other),
    }
}

/// Source sessions are cleaned up when the conversation ends, so a
/// new conversation gets fresh source tracking.
#[tokio::test]
async fn test_source_sessions_cleaned_up_after_end_conversation() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    let alice_session = SessionId::new();
    bus.session_manager
        .get_or_create_shared(alice_session, "web-chat-alice");

    // First conversation: Alice sends from web-chat.
    bus.send(
        "alice",
        alice_id,
        "bob",
        bob_id,
        "First conv",
        Some(alice_session),
    )
    .await
    .unwrap();
    let _ = rx.try_recv();

    // End conversation.
    bus.end_conversation(
        "alice",
        alice_id,
        "bob",
        bob_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();
    let _ = rx.try_recv(); // drain peer notification trigger
    let _ = rx.try_recv(); // drain sender self-notification trigger (#556)

    // Source session map should be empty now.
    assert!(
        bus.source_sessions.is_empty(),
        "source_sessions should be cleaned up after end_conversation"
    );

    // Second conversation: Alice sends WITHOUT a source session.
    bus.send("alice", alice_id, "bob", bob_id, "Second conv", None)
        .await
        .unwrap();
    let _ = rx.try_recv();

    // End conversation again.
    bus.end_conversation(
        "alice",
        alice_id,
        "bob",
        bob_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    // This time, notification should go to notifications:bob (no source).
    let trigger = rx.try_recv().expect("should have received notification");
    assert_eq!(trigger.context_id, "notifications:bob");
}

/// When both agents have source sessions (each was invoked from a
/// separate web-chat), the notification for each peer should route to
/// the correct source session.
///
/// Scenario: chamunchuk sends from web-chat-A, blumbum sends from
/// web-chat-B (a user is talking to blumbum separately). When the
/// conversation ends, chamunchuk's notification goes to web-chat-A and
/// blumbum's notification goes to web-chat-B.
#[tokio::test]
async fn test_both_agents_have_source_sessions() {
    let (bus, mut rx) = setup();
    let chamunchuk_id = AgentId::new();
    let blumbum_id = AgentId::new();

    // Create the two source sessions in the session manager.
    let webchat_a = SessionId::new();
    bus.session_manager
        .get_or_create_shared(webchat_a, "web-chat-A");
    let webchat_b = SessionId::new();
    bus.session_manager
        .get_or_create_shared(webchat_b, "web-chat-B");

    // Chamunchuk sends from web-chat-A.
    bus.send(
        "chamunchuk",
        chamunchuk_id,
        "blumbum",
        blumbum_id,
        "Hey blumbum!",
        Some(webchat_a),
    )
    .await
    .unwrap();
    let _ = rx.try_recv(); // drain send trigger

    // Blumbum replies from web-chat-B (a user is talking to blumbum
    // separately, so blumbum's tool call passes web-chat-B as source).
    bus.send(
        "blumbum",
        blumbum_id,
        "chamunchuk",
        chamunchuk_id,
        "Hi chamunchuk!",
        Some(webchat_b),
    )
    .await
    .unwrap();
    let _ = rx.try_recv(); // drain send trigger

    // Chamunchuk ends the conversation.
    bus.end_conversation(
        "chamunchuk",
        chamunchuk_id,
        "blumbum",
        blumbum_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    // Blumbum's notification (peer) should route to web-chat-B.
    let trigger = rx
        .try_recv()
        .expect("should have received peer notification");
    assert_eq!(trigger.agent_id, blumbum_id);
    assert_eq!(
        trigger.session_id, webchat_b,
        "blumbum's notification should go to web-chat-B"
    );
    assert_eq!(trigger.context_id, "web-chat-B");

    match &trigger.source {
        MessageSource::ConversationEnded {
            source_session_id, ..
        } => {
            assert_eq!(
                *source_session_id,
                Some(webchat_b),
                "source_session_id should be blumbum's web-chat-B"
            );
        }
        other => panic!("expected ConversationEnded, got {:?}", other),
    }

    // Chamunchuk's self-notification (sender with source session, #556)
    // should route to web-chat-A.
    let sender_trigger = rx
        .try_recv()
        .expect("should have received sender self-notification (#556)");
    assert_eq!(sender_trigger.agent_id, chamunchuk_id);
    assert_eq!(
        sender_trigger.session_id, webchat_a,
        "chamunchuk's self-notification should go to web-chat-A"
    );
    assert_eq!(sender_trigger.context_id, "web-chat-A");

    match &sender_trigger.source {
        MessageSource::ConversationEnded {
            from_name,
            source_session_id,
            ..
        } => {
            assert_eq!(from_name, "blumbum", "from_name should be the peer");
            assert_eq!(
                *source_session_id,
                Some(webchat_a),
                "source_session_id should be chamunchuk's web-chat-A"
            );
        }
        other => panic!("expected ConversationEnded, got {:?}", other),
    }

    // Now test the reverse: start a new conversation and have blumbum
    // end it, so chamunchuk's notification goes to web-chat-A.
    //
    // The source sessions were cleaned up by end_conversation, so we
    // need to establish them again.
    bus.send(
        "chamunchuk",
        chamunchuk_id,
        "blumbum",
        blumbum_id,
        "Round 2!",
        Some(webchat_a),
    )
    .await
    .unwrap();
    let _ = rx.try_recv();

    bus.send(
        "blumbum",
        blumbum_id,
        "chamunchuk",
        chamunchuk_id,
        "Round 2 reply!",
        Some(webchat_b),
    )
    .await
    .unwrap();
    let _ = rx.try_recv();

    // This time, blumbum ends the conversation.
    bus.end_conversation(
        "blumbum",
        blumbum_id,
        "chamunchuk",
        chamunchuk_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    // Chamunchuk's notification (peer) should route to web-chat-A.
    let trigger = rx
        .try_recv()
        .expect("should have received peer notification");
    assert_eq!(trigger.agent_id, chamunchuk_id);
    assert_eq!(
        trigger.session_id, webchat_a,
        "chamunchuk's notification should go to web-chat-A"
    );
    assert_eq!(trigger.context_id, "web-chat-A");

    match &trigger.source {
        MessageSource::ConversationEnded {
            source_session_id, ..
        } => {
            assert_eq!(
                *source_session_id,
                Some(webchat_a),
                "source_session_id should be chamunchuk's web-chat-A"
            );
        }
        other => panic!("expected ConversationEnded, got {:?}", other),
    }

    // Blumbum's self-notification (sender with source session, #556)
    // should route to web-chat-B.
    let sender_trigger = rx
        .try_recv()
        .expect("should have received sender self-notification (#556)");
    assert_eq!(sender_trigger.agent_id, blumbum_id);
    assert_eq!(
        sender_trigger.session_id, webchat_b,
        "blumbum's self-notification should go to web-chat-B"
    );
    assert_eq!(sender_trigger.context_id, "web-chat-B");

    match &sender_trigger.source {
        MessageSource::ConversationEnded {
            from_name,
            source_session_id,
            ..
        } => {
            assert_eq!(from_name, "chamunchuk", "from_name should be the peer");
            assert_eq!(
                *source_session_id,
                Some(webchat_b),
                "source_session_id should be blumbum's web-chat-B"
            );
        }
        other => panic!("expected ConversationEnded, got {:?}", other),
    }
}

/// Regression test for #556: when the initiating agent (the one with a
/// source session) ends the DM conversation, they should receive a
/// self-notification run in their source session so the user watching
/// that session sees the conversation outcome with transcript.
///
/// Before this fix, only the PEER received a notification; the initiator
/// only got a lightweight SSE marker without a full notification run.
#[tokio::test]
async fn test_initiator_gets_self_notification_when_ending_dm() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // Alice sends from her web-chat session (she is the initiator).
    let alice_session = SessionId::new();
    bus.session_manager
        .get_or_create_shared(alice_session, "web-chat-alice");
    bus.send(
        "alice",
        alice_id,
        "bob",
        bob_id,
        "Hello Bob!",
        Some(alice_session),
    )
    .await
    .unwrap();
    let _ = rx.try_recv(); // drain send trigger

    // Bob replies without a source session (pure DM recipient).
    bus.send("bob", bob_id, "alice", alice_id, "Hi Alice!", None)
        .await
        .unwrap();
    let _ = rx.try_recv(); // drain send trigger

    // Alice (the initiator) ends the conversation.
    bus.end_conversation(
        "alice",
        alice_id,
        "bob",
        bob_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    // Trigger 1: Bob's notification (peer) goes to notifications:bob.
    let peer_trigger = rx
        .try_recv()
        .expect("should have received peer notification for bob");
    assert_eq!(peer_trigger.agent_id, bob_id);
    assert_eq!(peer_trigger.context_id, "notifications:bob");

    // Trigger 2 (#556): Alice's self-notification goes to her source session.
    let self_trigger = rx
        .try_recv()
        .expect("should have received sender self-notification for alice (#556)");
    assert_eq!(self_trigger.agent_id, alice_id);
    assert_eq!(
        self_trigger.session_id, alice_session,
        "initiator's self-notification should go to their source session"
    );
    assert_eq!(self_trigger.context_id, "web-chat-alice");

    // The self-notification should appear as if it came FROM the peer.
    match &self_trigger.source {
        MessageSource::ConversationEnded {
            from_name,
            source_session_id,
            self_notification,
            ..
        } => {
            assert!(
                self_notification,
                "the ender's self-notification must set self_notification=true so \
                 the formatter does not blame the peer (#1215)"
            );
            assert_eq!(from_name, "bob", "from_name should be the peer");
            assert_eq!(
                *source_session_id,
                Some(alice_session),
                "source_session_id should be alice's web-chat session"
            );
        }
        other => panic!("expected ConversationEnded, got {:?}", other),
    }

    // No more triggers.
    assert!(rx.try_recv().is_err(), "should not have any more triggers");
}

// -----------------------------------------------------------------------
// #1215: DM-end notifications must reach BOTH agents exactly once,
// regardless of which agent ends the conversation.
//
// Intended flow (Alper): the initiating agent (with a source session) is
// notified in that source session; the receiving agent (no source
// session) is notified in its `notifications:{name}` session. Neither
// side gets a duplicate.
//
// Pre-fix, when the *receiver* ended the DM its self-notification was
// skipped whenever it had no source session, so a receiver that ended the
// conversation got NOTHING ("receiver gets none"). The routing rule these
// tests pin down: when at least one agent has a source session, the ender
// ALWAYS gets a self-notification too -- routed to its source session when
// it has one, else to `notifications:{ender}`.
// -----------------------------------------------------------------------

/// #1215 (receiver ends): a pure recipient (no source session) that ENDS
/// the DM must still be notified in its `notifications:{name}` session,
/// and the initiator (with a source session) must be notified in that
/// source session -- each exactly once. Pre-fix the recipient's
/// self-notification was skipped (no source session) so the receiver that
/// ended the conversation got nothing.
#[tokio::test]
async fn test_recipient_ends_gets_notification_in_notification_session() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // Alice initiates from her web-chat session (she has a source session).
    let alice_session = SessionId::new();
    bus.session_manager
        .get_or_create_shared(alice_session, "web-chat-alice");
    bus.send(
        "alice",
        alice_id,
        "bob",
        bob_id,
        "Hello Bob!",
        Some(alice_session),
    )
    .await
    .unwrap();
    let _ = rx.try_recv(); // drain send trigger

    // Bob replies from within the DM session (pure recipient, no source).
    bus.send("bob", bob_id, "alice", alice_id, "Hi Alice!", None)
        .await
        .unwrap();
    let _ = rx.try_recv(); // drain send trigger

    // Bob (the receiver, no source session) ends the conversation.
    bus.end_conversation(
        "bob",
        bob_id,
        "alice",
        alice_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    // Collect both triggers, keyed by agent.
    let mut alice_trigger = None;
    let mut bob_trigger = None;
    let mut extra = 0;
    while let Ok(t) = rx.try_recv() {
        if t.agent_id == alice_id {
            alice_trigger = Some(t);
        } else if t.agent_id == bob_id {
            bob_trigger = Some(t);
        } else {
            extra += 1;
        }
    }

    // Initiator (alice) -> her source session (peer notification).
    let alice_trigger = alice_trigger.expect("initiator must be notified in her source session");
    assert_eq!(
        alice_trigger.session_id, alice_session,
        "initiator's notification should go to her source session"
    );
    assert_eq!(alice_trigger.context_id, "web-chat-alice");
    // The peer notification (to the non-ender) keeps self_notification=false:
    // its from_name IS the ender, so "Agent {ender} ended" is correct there.
    match &alice_trigger.source {
        MessageSource::ConversationEnded {
            self_notification, ..
        } => assert!(
            !self_notification,
            "the peer notification must NOT be flagged as a self-notification"
        ),
        other => panic!("expected ConversationEnded, got {:?}", other),
    }

    // Receiver (bob) -> his notification session (#1215). Pre-fix this
    // trigger was never emitted -> "receiver gets none".
    let bob_trigger =
        bob_trigger.expect("receiver that ends the DM must still be notified (#1215)");
    assert_eq!(
        bob_trigger.context_id, "notifications:bob",
        "receiver's notification should fall back to notifications:bob"
    );
    assert_eq!(
        bob_trigger.session_id,
        SessionId::deterministic("notifications:bob")
    );
    match &bob_trigger.source {
        MessageSource::ConversationEnded {
            from_name,
            source_session_id,
            self_notification,
            ..
        } => {
            assert!(
                self_notification,
                "the source-less receiver that ENDS the DM must also get a \
                 self-notification flagged self_notification=true (#1215)"
            );
            assert_eq!(from_name, "alice", "notification is about the peer, alice");
            assert!(
                source_session_id.is_none(),
                "receiver has no source session -> None"
            );
        }
        other => panic!("expected ConversationEnded, got {:?}", other),
    }

    assert_eq!(
        extra, 0,
        "exactly one trigger per agent -- neither side gets a duplicate"
    );
}

/// #1215 (initiator ends): guards that fixing the receiver-ends case did
/// not disturb the already-correct initiator-ends direction. The
/// initiator (source session) is notified in that source session and the
/// receiver (no source) in its notification session -- each exactly once.
#[tokio::test]
async fn test_1215_initiator_ends_both_sides_notified_once() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    let alice_session = SessionId::new();
    bus.session_manager
        .get_or_create_shared(alice_session, "web-chat-alice");
    bus.send(
        "alice",
        alice_id,
        "bob",
        bob_id,
        "Hello Bob!",
        Some(alice_session),
    )
    .await
    .unwrap();
    let _ = rx.try_recv();
    bus.send("bob", bob_id, "alice", alice_id, "Hi Alice!", None)
        .await
        .unwrap();
    let _ = rx.try_recv();

    // Alice (the initiator) ends the conversation.
    bus.end_conversation(
        "alice",
        alice_id,
        "bob",
        bob_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    let mut alice_trigger = None;
    let mut bob_trigger = None;
    let mut extra = 0;
    while let Ok(t) = rx.try_recv() {
        if t.agent_id == alice_id {
            alice_trigger = Some(t);
        } else if t.agent_id == bob_id {
            bob_trigger = Some(t);
        } else {
            extra += 1;
        }
    }

    let alice_trigger = alice_trigger.expect("initiator notified in her source session");
    assert_eq!(alice_trigger.session_id, alice_session);
    assert_eq!(alice_trigger.context_id, "web-chat-alice");

    let bob_trigger = bob_trigger.expect("receiver notified in his notification session");
    assert_eq!(bob_trigger.context_id, "notifications:bob");

    assert_eq!(extra, 0, "exactly one trigger per agent -- no duplicates");
}

/// #1215 gate: when NEITHER agent has a source session (both were
/// DM-triggered / internal), the ender gets NO self-notification -- only
/// the peer is notified. This preserves the "exactly one trigger per end"
/// idempotency/atomicity guarantees relied on by the concurrency tests
/// (both agents' notifications would be invisible `notifications:` runs
/// anyway, with no user watching either side).
#[tokio::test]
async fn test_1215_both_source_less_ender_gets_no_self_notification() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // Both send without a source session (both pure DM-triggered).
    bus.send("alice", alice_id, "bob", bob_id, "Hello!", None)
        .await
        .unwrap();
    let _ = rx.try_recv();
    bus.send("bob", bob_id, "alice", alice_id, "Hi!", None)
        .await
        .unwrap();
    let _ = rx.try_recv();

    // Alice ends.
    bus.end_conversation(
        "alice",
        alice_id,
        "bob",
        bob_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    // Exactly one trigger: the peer (bob) -> notifications:bob. Alice (the
    // ender) gets NO self-notification because the peer is also source-less.
    let peer_trigger = rx.try_recv().expect("peer must be notified");
    assert_eq!(peer_trigger.agent_id, bob_id);
    assert_eq!(peer_trigger.context_id, "notifications:bob");
    assert!(
        rx.try_recv().is_err(),
        "a source-less ender must NOT get a self-notification when the peer \
         is also source-less (preserves the exactly-one-trigger invariant)"
    );
}

/// S3: end_conversation should reject sender == peer (self-message guard).
#[tokio::test]
async fn test_end_conversation_self_message_rejected() {
    let (bus, _rx) = setup();
    let agent_id = AgentId::new();

    // Ending a conversation with yourself should fail.
    let err = bus
        .end_conversation(
            "alice",
            agent_id,
            "alice",
            agent_id,
            ConversationEndReason::Ignored,
        )
        .await
        .unwrap_err();

    assert!(matches!(err, SendError::SelfMessage));
}

/// S2: end_conversation should no-op when the DM session doesn't exist
/// (no conversation was ever started).
#[tokio::test]
async fn test_end_conversation_nonexistent_session_is_noop() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // Pre-insert a depth entry so depths.remove() succeeds (simulates
    // a state where depth tracking exists but the session was never
    // properly created -- shouldn't happen in practice, but tests the
    // defensive check).
    let dm_ctx = dm_context_id("alice", "bob");
    bus.depths.insert(dm_ctx.clone(), ("alice".to_string(), 1));

    // end_conversation should succeed (no error) but not emit a trigger.
    bus.end_conversation(
        "alice",
        alice_id,
        "bob",
        bob_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    // No trigger should have been emitted (session didn't exist).
    assert!(
        rx.try_recv().is_err(),
        "no RunTrigger should be emitted when DM session doesn't exist"
    );

    // Depth entry should still have been removed.
    assert!(!bus.depths.contains_key(&dm_ctx));
}

/// S4: Simultaneous end_conversation from both agents should produce
/// exactly one notification trigger (not two). This tests the C1 fix:
/// depths.remove() as the atomicity guard.
///
/// Uses multi-threaded runtime + `tokio::spawn` so the two calls can
/// truly race on separate OS threads.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn test_simultaneous_end_conversation_only_one_trigger() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // Start a conversation so the DM session and depth exist.
    bus.send("alice", alice_id, "bob", bob_id, "Hello Bob!", None)
        .await
        .unwrap();
    // Drain the send trigger.
    let _ = rx.try_recv().unwrap();

    // Both agents call end_conversation simultaneously via tokio::spawn
    // so they execute on separate worker threads for true concurrency.
    let bus_a = bus.clone();
    let bus_b = bus.clone();

    let handle_a = tokio::spawn(async move {
        bus_a
            .end_conversation(
                "alice",
                alice_id,
                "bob",
                bob_id,
                ConversationEndReason::Ignored,
            )
            .await
    });
    let handle_b = tokio::spawn(async move {
        bus_b
            .end_conversation(
                "bob",
                bob_id,
                "alice",
                alice_id,
                ConversationEndReason::Ignored,
            )
            .await
    });

    // Both calls should succeed (no errors).
    handle_a.await.unwrap().unwrap();
    handle_b.await.unwrap().unwrap();

    // Count triggers: exactly one should have been emitted.
    // (The loser of the depths.remove() race returns early without
    // writing a marker or emitting a trigger.)
    let mut trigger_count = 0;
    while rx.try_recv().is_ok() {
        trigger_count += 1;
    }

    assert_eq!(
        trigger_count, 1,
        "simultaneous end_conversation should produce exactly 1 trigger, got {trigger_count}"
    );

    // Depth and last_activity should both be cleaned up.
    let dm_ctx = dm_context_id("alice", "bob");
    assert!(!bus.depths.contains_key(&dm_ctx));
    assert!(!bus.last_activity.contains_key(&dm_ctx));
}

// -----------------------------------------------------------------------
// depth-exceeded auto-end tests (#391)
// -----------------------------------------------------------------------

/// When depth is exceeded, the DM session should contain a dm_ended marker
/// with reason "depth_exceeded".
#[tokio::test]
async fn test_depth_exceeded_writes_dm_ended_marker() {
    let (bus, _rx) = setup();
    let a = AgentId::new();
    let b = AgentId::new();

    exhaust_depth(&bus, a, b).await;

    // The next message should trigger DepthExceeded.
    let (next_sender, next_id, peer_name, peer_id) = overflow_sender(a, b);

    let err = bus
        .send(next_sender, next_id, peer_name, peer_id, "overflow", None)
        .await
        .unwrap_err();
    assert!(matches!(err, SendError::DepthExceeded));

    // The DM session should have a dm_ended marker as the last message.
    let session_id = SessionId::deterministic_dm("alice", "bob");
    let history = bus.session_manager.get_history(session_id).unwrap();
    let marker = history.last().expect("should have messages");
    let meta = marker
        .metadata
        .as_ref()
        .expect("marker should have metadata");
    assert_eq!(meta["message_type"], "dm_ended");
    assert_eq!(meta["ended_by"], next_sender);
    assert_eq!(meta["reason"], "depth_exceeded");
}

/// When depth is exceeded, a ConversationEnded RunTrigger should be emitted
/// for the peer agent.
#[tokio::test]
async fn test_depth_exceeded_emits_notification_trigger() {
    let (bus, mut rx) = setup();
    let a = AgentId::new();
    let b = AgentId::new();

    exhaust_depth(&bus, a, b).await;

    // Drain all send triggers.
    while rx.try_recv().is_ok() {}

    // Trigger DepthExceeded.
    let (next_sender, next_id, peer_name, peer_id) = overflow_sender(a, b);

    let err = bus
        .send(next_sender, next_id, peer_name, peer_id, "overflow", None)
        .await
        .unwrap_err();
    assert!(matches!(err, SendError::DepthExceeded));

    // A ConversationEnded trigger should have been emitted for the peer.
    let trigger = rx
        .try_recv()
        .expect("should have received a notification trigger");
    assert_eq!(trigger.agent_id, peer_id);
    assert_eq!(
        trigger.context_id,
        format!("notifications:{peer_name}"),
        "notification should target the peer's notifications session"
    );

    match &trigger.source {
        MessageSource::ConversationEnded {
            from_agent,
            from_name,
            reason,
            ..
        } => {
            assert_eq!(*from_agent, next_id);
            assert_eq!(from_name, next_sender);
            assert_eq!(reason, &ConversationEndReason::DepthExceeded);
        }
        other => panic!("expected ConversationEnded, got {:?}", other),
    }
}

/// When depth is exceeded, the depth counter should be reset so a new
/// conversation can start immediately.
#[tokio::test]
async fn test_depth_exceeded_resets_depth_counter() {
    let (bus, _rx) = setup();
    let a = AgentId::new();
    let b = AgentId::new();

    exhaust_depth(&bus, a, b).await;

    let dm_ctx = dm_context_id("alice", "bob");
    assert!(
        bus.depths.contains_key(&dm_ctx),
        "depth counter should exist before depth-exceeded"
    );

    // Trigger DepthExceeded.
    let (next_sender, next_id, peer_name, peer_id) = overflow_sender(a, b);

    let _ = bus
        .send(next_sender, next_id, peer_name, peer_id, "overflow", None)
        .await;

    // Depth counter should have been reset.
    assert!(
        !bus.depths.contains_key(&dm_ctx),
        "depth counter should be reset after depth-exceeded"
    );
    assert!(
        !bus.last_activity.contains_key(&dm_ctx),
        "last_activity should be removed after depth-exceeded"
    );

    // A fresh conversation should work immediately.
    bus.send(
        "alice",
        a,
        "bob",
        b,
        "fresh start after depth exceeded",
        None,
    )
    .await
    .unwrap();

    let entry = bus.depths.get(&dm_ctx).unwrap();
    assert_eq!(
        entry.value().1,
        1,
        "depth should restart at 1 after depth-exceeded reset"
    );
}

/// C2: After end_conversation, a concurrent send() should start a fresh
/// conversation (depth=1) rather than appending after the dm_ended marker.
#[tokio::test]
async fn test_send_after_end_starts_fresh_conversation() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // Start and end a conversation.
    bus.send("alice", alice_id, "bob", bob_id, "Hello!", None)
        .await
        .unwrap();
    let _ = rx.try_recv();

    bus.end_conversation(
        "alice",
        alice_id,
        "bob",
        bob_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();
    let _ = rx.try_recv();

    // The depth counter should be gone.
    let dm_ctx = dm_context_id("alice", "bob");
    assert!(!bus.depths.contains_key(&dm_ctx));

    // A new send() should succeed and start at depth=1.
    bus.send("alice", alice_id, "bob", bob_id, "New conversation!", None)
        .await
        .unwrap();

    let entry = bus.depths.get(&dm_ctx).unwrap();
    assert_eq!(
        entry.value().1,
        1,
        "depth should be 1 for a fresh conversation after end"
    );
}

// -----------------------------------------------------------------------
// DM lifecycle integration tests (#393 -- Phase 9 of #384)
// -----------------------------------------------------------------------

/// A closed trigger channel rejects conversation end before marker/depth
/// mutation, so retrying cannot duplicate terminal state.
#[tokio::test]
async fn test_end_conversation_trigger_channel_dropped_has_no_side_effects() {
    let session_manager = Arc::new(alms_session::SessionManager::new(SessionConfig::default()));
    let (tx, rx) = mpsc::channel(16);
    let bus = Arc::new(MessageBus::new(session_manager, tx));

    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // Start a conversation so the session and depth exist.
    bus.send("alice", alice_id, "bob", bob_id, "Hello!", None)
        .await
        .unwrap();

    // Drop the receiver to simulate the gateway shutting down.
    drop(rx);

    let result = bus
        .end_conversation(
            "alice",
            alice_id,
            "bob",
            bob_id,
            ConversationEndReason::Ignored,
        )
        .await;

    assert!(matches!(result, Err(SendError::Internal(_))));

    // The original message remains, but no end marker or depth reset occurs.
    // The caller can retry the whole end operation when capacity recovers.
    let session_id = SessionId::deterministic_dm("alice", "bob");
    let history = bus.session_manager.get_history(session_id).unwrap();
    assert_eq!(history.len(), 1);

    let dm_ctx = dm_context_id("alice", "bob");
    assert!(bus.depths.contains_key(&dm_ctx));
}

#[tokio::test]
async fn full_dm_event_channel_does_not_block_message_delivery() {
    let session_manager = Arc::new(alms_session::SessionManager::new(SessionConfig::default()));
    let (trigger_tx, mut trigger_rx) = mpsc::channel(4);
    let (dm_event_tx, mut dm_event_rx) = mpsc::channel(1);
    let bus = MessageBus::new(session_manager, trigger_tx).with_dm_event_channel(dm_event_tx);
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    bus.send("alice", alice_id, "bob", bob_id, "first", None)
        .await
        .unwrap();
    trigger_rx.try_recv().unwrap();

    tokio::time::timeout(
        std::time::Duration::from_millis(100),
        bus.send("alice", alice_id, "bob", bob_id, "second", None),
    )
    .await
    .expect("a full best-effort DM event channel must not apply back-pressure")
    .unwrap();
    trigger_rx.try_recv().unwrap();

    let event = dm_event_rx
        .try_recv()
        .expect("first event remains buffered");
    assert_eq!(event.message, "first");
    assert!(
        dm_event_rx.try_recv().is_err(),
        "the saturated decoration channel should drop the later event"
    );
}

#[tokio::test]
async fn idle_pair_transaction_entries_are_pruned() {
    let (bus, mut trigger_rx) = setup();
    let alice_id = AgentId::new();

    for index in 0..100 {
        let peer_name = format!("peer-{index}");
        bus.send("alice", alice_id, &peer_name, AgentId::new(), "hello", None)
            .await
            .unwrap();
        trigger_rx.try_recv().unwrap();
        assert_eq!(
            bus.transactions.len(),
            0,
            "an idle pair mutex must be removed promptly"
        );
    }
}

#[tokio::test]
async fn end_boundary_precedes_a_concurrent_new_conversation() {
    let (bus, _rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();
    let source = bus.session_manager.get_or_create(alice_id, "web");

    bus.send(
        "alice",
        alice_id,
        "bob",
        bob_id,
        "old conversation",
        Some(source.id),
    )
    .await
    .unwrap();

    let context = dm_context_id("alice", "bob");
    let transaction = Arc::new(tokio::sync::Mutex::new(()));
    bus.transactions
        .insert(context.clone(), Arc::clone(&transaction));
    let guard = transaction.lock().await;

    let end_bus = Arc::clone(&bus);
    let (end_started_tx, end_started_rx) = tokio::sync::oneshot::channel();
    let end = tokio::spawn(async move {
        let _ = end_started_tx.send(());
        end_bus
            .end_conversation(
                "bob",
                bob_id,
                "alice",
                alice_id,
                ConversationEndReason::Ignored,
            )
            .await
    });
    end_started_rx.await.unwrap();
    tokio::task::yield_now().await;

    let send_bus = Arc::clone(&bus);
    let (send_started_tx, send_started_rx) = tokio::sync::oneshot::channel();
    let new_send = tokio::spawn(async move {
        let _ = send_started_tx.send(());
        send_bus
            .send(
                "alice",
                alice_id,
                "bob",
                bob_id,
                "new conversation",
                Some(source.id),
            )
            .await
    });
    send_started_rx.await.unwrap();
    tokio::task::yield_now().await;
    assert!(!end.is_finished());
    assert!(!new_send.is_finished());

    drop(guard);
    end.await.unwrap().unwrap();
    new_send.await.unwrap().unwrap();

    let session_id = SessionId::deterministic_dm("alice", "bob");
    let history = bus.session_manager.get_history(session_id).unwrap();
    let message_types: Vec<_> = history
        .iter()
        .map(|message| {
            message
                .metadata
                .as_ref()
                .and_then(|metadata| metadata["message_type"].as_str())
                .unwrap_or("")
        })
        .collect();
    assert_eq!(message_types, ["dm", "dm_ended", "dm"]);
    assert_eq!(
        bus.source_sessions
            .get(&(context, "alice".to_string()))
            .map(|entry| *entry.value()),
        Some(source.id),
        "the old end must not delete the new conversation's source route"
    );
}

/// A closed trigger channel rejects a normal send before session/depth state.
#[tokio::test]
async fn test_send_trigger_channel_dropped_has_no_side_effects() {
    let session_manager = Arc::new(alms_session::SessionManager::new(SessionConfig::default()));
    let (tx, rx) = mpsc::channel(16);
    let bus = Arc::new(MessageBus::new(session_manager, tx));

    // Drop the receiver before sending any messages.
    drop(rx);

    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    let result = bus
        .send("alice", alice_id, "bob", bob_id, "Hello!", None)
        .await;

    assert!(
        matches!(result, Err(SendError::Internal(_))),
        "closed trigger channel must be an explicit delivery error: {result:?}"
    );

    // Trigger capacity is reserved before the DM session or depth state is
    // mutated, so the caller can retry without duplicating input.
    let session_id = SessionId::deterministic_dm("alice", "bob");
    assert!(bus.session_manager.get_history(session_id).is_err());
    assert!(!bus.depths.contains_key(&dm_context_id("alice", "bob")));
}

/// Saturation is explicit and side-effect free. This avoids reentrant
/// backpressure while preserving the invariant that no persisted DM lacks a
/// corresponding trigger.
#[tokio::test]
async fn test_bounded_run_trigger_channel_rejects_before_side_effects() {
    let session_manager = Arc::new(alms_session::SessionManager::new(SessionConfig::default()));
    let (tx, mut rx) = mpsc::channel::<RunTrigger>(1);
    let bus = Arc::new(MessageBus::new(session_manager, tx));

    let a = AgentId::new();
    let b = AgentId::new();
    bus.send("alice", a, "bob", b, "first", None)
        .await
        .expect("first trigger fills channel");

    let rejected = bus.send("bob", b, "alice", a, "second", None).await;
    assert!(matches!(rejected, Err(SendError::Internal(_))));

    let session_id = SessionId::deterministic_dm("alice", "bob");
    let history = bus.session_manager.get_history(session_id).unwrap();
    assert_eq!(history.len(), 1);
    assert!(matches!(
        &history[0].content,
        alms_session::Content::Text(text) if text == "first"
    ));
    assert_eq!(bus.depths.get("dm:alice:bob").unwrap().value().1, 1);
    assert!(rx.recv().await.is_some());
}

/// Full round-trip: ignore_message flow (end_conversation with Ignored
/// reason) produces all expected lifecycle effects in one test.
///
/// Verifies the complete sequence:
///   1. Conversation starts (alice -> bob)
///   2. Bob replies (bob -> alice)
///   3. Alice ignores (end_conversation with Ignored)
///   4. dm_ended marker written to DM session
///   5. Depth counter reset (new conversation possible immediately)
///   6. ConversationEnded RunTrigger emitted for bob
///   7. Trigger targets the notifications:bob session
#[tokio::test]
async fn test_ignore_full_roundtrip_lifecycle() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // 1. Alice starts the conversation.
    bus.send(
        "alice",
        alice_id,
        "bob",
        bob_id,
        "Hey Bob, can you help?",
        None,
    )
    .await
    .unwrap();
    let trigger1 = rx.try_recv().unwrap();
    assert_eq!(trigger1.agent_id, bob_id);

    // 2. Bob replies.
    bus.send(
        "bob",
        bob_id,
        "alice",
        alice_id,
        "Sure, what do you need?",
        None,
    )
    .await
    .unwrap();
    let trigger2 = rx.try_recv().unwrap();
    assert_eq!(trigger2.agent_id, alice_id);

    // 3. Alice ignores (end_conversation with Ignored reason).
    bus.end_conversation(
        "alice",
        alice_id,
        "bob",
        bob_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    // 4. dm_ended marker should be in the DM session.
    let session_id = SessionId::deterministic_dm("alice", "bob");
    let history = bus.session_manager.get_history(session_id).unwrap();
    assert_eq!(
        history.len(),
        3,
        "DM session should have 3 messages: alice DM + bob DM + dm_ended marker"
    );
    let marker = &history[2];
    let meta = marker.metadata.as_ref().unwrap();
    assert_eq!(meta["message_type"], "dm_ended");
    assert_eq!(meta["ended_by"], "alice");
    assert_eq!(meta["reason"], "ignored");

    // 5. Depth counter should be reset.
    let dm_ctx = dm_context_id("alice", "bob");
    assert!(
        !bus.depths.contains_key(&dm_ctx),
        "depth counter should be reset after ignore"
    );
    assert!(
        !bus.last_activity.contains_key(&dm_ctx),
        "last_activity should be removed after ignore"
    );

    // 6. ConversationEnded RunTrigger should have been emitted for bob.
    let notification_trigger = rx.try_recv().unwrap();
    assert_eq!(notification_trigger.agent_id, bob_id);

    match &notification_trigger.source {
        MessageSource::ConversationEnded {
            from_agent,
            from_name,
            reason,
            ..
        } => {
            assert_eq!(*from_agent, alice_id);
            assert_eq!(from_name, "alice");
            assert_eq!(reason, &ConversationEndReason::Ignored);
        }
        other => panic!("expected ConversationEnded, got {:?}", other),
    }

    // 7. Trigger should target the notifications:bob session.
    assert_eq!(notification_trigger.context_id, "notifications:bob");
    assert_eq!(
        notification_trigger.session_id,
        SessionId::deterministic("notifications:bob")
    );

    // Bonus: a new conversation should be possible immediately.
    bus.send(
        "alice",
        alice_id,
        "bob",
        bob_id,
        "Fresh conversation!",
        None,
    )
    .await
    .unwrap();
    let entry = bus.depths.get(&dm_ctx).unwrap();
    assert_eq!(
        entry.value().1,
        1,
        "fresh conversation should start at depth 1"
    );
}

/// Full round-trip: depth-exceeded flow produces all expected lifecycle
/// effects in one test.
///
/// Verifies the complete sequence:
///   1. Exhaust the depth counter to MAX_DM_DEPTH
///   2. Next send returns DepthExceeded
///   3. dm_ended marker written with reason "depth_exceeded"
///   4. Depth counter reset (new conversation possible immediately)
///   5. ConversationEnded RunTrigger emitted for the peer
///   6. Trigger targets the notifications:{peer} session
#[tokio::test]
async fn test_depth_exceeded_full_roundtrip_lifecycle() {
    let (bus, mut rx) = setup();
    let a = AgentId::new();
    let b = AgentId::new();

    // 1. Exhaust the depth counter.
    exhaust_depth(&bus, a, b).await;

    // Drain all send triggers from the exchange.
    while rx.try_recv().is_ok() {}

    // 2. Next alternating send returns DepthExceeded.
    let (next_sender, next_id, peer_name, peer_id) = overflow_sender(a, b);

    let err = bus
        .send(next_sender, next_id, peer_name, peer_id, "overflow", None)
        .await
        .unwrap_err();
    assert!(matches!(err, SendError::DepthExceeded));

    // 3. dm_ended marker should be written with depth_exceeded reason.
    let session_id = SessionId::deterministic_dm("alice", "bob");
    let history = bus.session_manager.get_history(session_id).unwrap();
    let marker = history.last().unwrap();
    let meta = marker.metadata.as_ref().unwrap();
    assert_eq!(meta["message_type"], "dm_ended");
    assert_eq!(meta["ended_by"], next_sender);
    assert_eq!(meta["reason"], "depth_exceeded");

    // 4. Depth counter should be reset.
    let dm_ctx = dm_context_id("alice", "bob");
    assert!(
        !bus.depths.contains_key(&dm_ctx),
        "depth counter should be reset after depth exceeded"
    );
    assert!(
        !bus.last_activity.contains_key(&dm_ctx),
        "last_activity should be removed after depth exceeded"
    );

    // 5. ConversationEnded RunTrigger should have been emitted for the peer.
    let notification = rx
        .try_recv()
        .expect("should have received a notification trigger");
    assert_eq!(notification.agent_id, peer_id);

    match &notification.source {
        MessageSource::ConversationEnded {
            from_agent,
            from_name,
            reason,
            ..
        } => {
            assert_eq!(*from_agent, next_id);
            assert_eq!(from_name, next_sender);
            assert_eq!(reason, &ConversationEndReason::DepthExceeded);
        }
        other => panic!("expected ConversationEnded, got {:?}", other),
    }

    // 6. Trigger should target the notifications:{peer} session.
    assert_eq!(
        notification.context_id,
        format!("notifications:{peer_name}")
    );
    assert_eq!(
        notification.session_id,
        SessionId::deterministic(&format!("notifications:{peer_name}"))
    );

    // Bonus: a new conversation should be possible immediately.
    bus.send("alice", a, "bob", b, "fresh start", None)
        .await
        .unwrap();
    let entry = bus.depths.get(&dm_ctx).unwrap();
    assert_eq!(entry.value().1, 1, "depth should restart at 1");
}

/// S1 resilience: When end_conversation fails during depth-exceeded
/// handling, send() should still return DepthExceeded (not an internal
/// error). This tests the TODO from PR #403.
///
/// We simulate failure by dropping the trigger channel AND having no
/// DM session (so the session write in end_conversation would succeed
/// but there's nothing to write to — the depths.remove() happens first,
/// then the session check returns early). The key assertion is that
/// send() returns DepthExceeded regardless.
#[tokio::test]
async fn test_full_trigger_channel_does_not_advance_depth() {
    let session_manager = Arc::new(alms_session::SessionManager::new(SessionConfig::default()));
    let (tx, _rx) = mpsc::channel(MAX_DM_DEPTH as usize);
    let bus = Arc::new(MessageBus::new(session_manager, tx));

    let a = AgentId::new();
    let b = AgentId::new();
    exhaust_depth(&bus, a, b).await;
    let (next_sender, next_id, peer_name, peer_id) = overflow_sender(a, b);

    let err = bus
        .send(next_sender, next_id, peer_name, peer_id, "overflow", None)
        .await
        .unwrap_err();

    assert!(matches!(err, SendError::Internal(_)));

    let dm_ctx = dm_context_id("alice", "bob");
    assert_eq!(bus.depths.get(&dm_ctx).unwrap().value().1, MAX_DM_DEPTH);
}

#[tokio::test]
async fn depth_overflow_reuses_single_free_slot_for_terminal_trigger() {
    let session_manager = Arc::new(alms_session::SessionManager::new(SessionConfig::default()));
    let (tx, mut rx) = mpsc::channel(MAX_DM_DEPTH as usize + 1);
    let bus = Arc::new(MessageBus::new(session_manager, tx));
    let a = AgentId::new();
    let b = AgentId::new();
    exhaust_depth(&bus, a, b).await;

    let (next_sender, next_id, peer_name, peer_id) = overflow_sender(a, b);
    let err = bus
        .send(next_sender, next_id, peer_name, peer_id, "overflow", None)
        .await
        .unwrap_err();
    assert!(matches!(err, SendError::DepthExceeded));
    assert!(!bus.depths.contains_key(&dm_context_id("alice", "bob")));

    let mut triggers = 0;
    while rx.try_recv().is_ok() {
        triggers += 1;
    }
    assert_eq!(triggers, MAX_DM_DEPTH as usize + 1);
}

/// S1 resilience (variant): simultaneous depth-exceeded from both sides.
///
/// If two agents both try to send at MAX_DM_DEPTH+1 simultaneously,
/// both should get DepthExceeded, and only one notification trigger should
/// fire (the depths.remove() atomicity guard prevents doubles).
///
/// Uses multi-threaded runtime + `tokio::spawn` so the two calls can
/// truly race on separate OS threads.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn test_simultaneous_depth_exceeded_both_get_error() {
    let (bus, mut rx) = setup();
    let a = AgentId::new();
    let b = AgentId::new();

    exhaust_depth(&bus, a, b).await;

    // Drain all send triggers from the initial exchange.
    while rx.try_recv().is_ok() {}

    // Both agents try to send one more message simultaneously via
    // tokio::spawn so they execute on separate worker threads for
    // true concurrency.
    let bus_a = bus.clone();
    let bus_b = bus.clone();

    let handle_a =
        tokio::spawn(async move { bus_a.send("alice", a, "bob", b, "overflow-a", None).await });
    let handle_b =
        tokio::spawn(async move { bus_b.send("bob", b, "alice", a, "overflow-b", None).await });

    let result_a = handle_a.await.unwrap();
    let result_b = handle_b.await.unwrap();

    // Count how many got DepthExceeded.
    let a_exceeded = matches!(result_a, Err(SendError::DepthExceeded));
    let b_exceeded = matches!(result_b, Err(SendError::DepthExceeded));

    // At least one must be DepthExceeded (the one that sees the depth
    // above the limit). It's possible one succeeds if it races in after
    // the other's end_conversation resets the depth, but then the depth
    // counter would restart at 1 — which is fine.
    assert!(
        a_exceeded || b_exceeded,
        "At least one sender must get DepthExceeded; a={:?}, b={:?}",
        result_a,
        result_b
    );

    // Count notification triggers (ConversationEnded).
    let mut notification_count = 0;
    while let Ok(trigger) = rx.try_recv() {
        if matches!(trigger.source, MessageSource::ConversationEnded { .. }) {
            notification_count += 1;
        }
    }

    // At most one ConversationEnded notification should have fired
    // (from the first end_conversation call; the second sees
    // depths.remove() returning None and skips). Zero is possible
    // if neither hit depth exceeded (race where one resets depth
    // before the other checks), but that would mean both succeeded.
    assert!(
        notification_count <= 1,
        "At most 1 ConversationEnded notification should fire, got {notification_count}"
    );
}

/// Verify end_conversation is idempotent: calling it twice for the same
/// DM pair should not produce duplicate markers or triggers.
#[tokio::test]
async fn test_end_conversation_idempotent() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // Start a conversation.
    bus.send("alice", alice_id, "bob", bob_id, "Hello!", None)
        .await
        .unwrap();
    let _ = rx.try_recv();

    // End conversation first time.
    bus.end_conversation(
        "alice",
        alice_id,
        "bob",
        bob_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    // End conversation second time (same direction).
    bus.end_conversation(
        "alice",
        alice_id,
        "bob",
        bob_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    // Count triggers: should be exactly 1 (from the first call).
    let mut trigger_count = 0;
    while rx.try_recv().is_ok() {
        trigger_count += 1;
    }
    assert_eq!(
        trigger_count, 1,
        "idempotent end_conversation should produce exactly 1 trigger, got {trigger_count}"
    );

    // DM session should have exactly 2 messages: the DM + ONE marker.
    let session_id = SessionId::deterministic_dm("alice", "bob");
    let history = bus.session_manager.get_history(session_id).unwrap();
    assert_eq!(
        history.len(),
        2,
        "session should have 2 messages (dm + 1 marker), got {}",
        history.len()
    );
}

/// Notification session ID is deterministic and distinct from the DM
/// session ID — ensures conversation-end notifications don't pollute
/// the DM session.
#[tokio::test]
async fn test_notification_session_id_is_distinct_from_dm_session() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // Start and end a conversation.
    bus.send("alice", alice_id, "bob", bob_id, "Hello!", None)
        .await
        .unwrap();
    let _ = rx.try_recv();

    bus.end_conversation(
        "alice",
        alice_id,
        "bob",
        bob_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    let notification_trigger = rx.try_recv().unwrap();

    // The notification session ID should NOT be the DM session ID.
    let dm_session_id = SessionId::deterministic_dm("alice", "bob");
    assert_ne!(
        notification_trigger.session_id, dm_session_id,
        "notification session should be distinct from the DM session"
    );

    // It should be the deterministic ID for "notifications:bob".
    let expected_notification_id = SessionId::deterministic("notifications:bob");
    assert_eq!(notification_trigger.session_id, expected_notification_id);
}

/// After end_conversation + depth reset, verify that the full depth
/// budget is available again (not just one message, but the full
/// MAX_DM_DEPTH messages).
#[tokio::test]
async fn test_depth_fully_replenished_after_end_conversation() {
    let (bus, mut rx) = setup();
    let a = AgentId::new();
    let b = AgentId::new();

    // Exhaust depth.
    exhaust_depth(&bus, a, b).await;
    while rx.try_recv().is_ok() {}

    // Trigger DepthExceeded and reset.
    let (next_sender, next_id, peer_name, peer_id) = overflow_sender(a, b);
    let _ = bus
        .send(next_sender, next_id, peer_name, peer_id, "overflow", None)
        .await;
    while rx.try_recv().is_ok() {}

    // Now exhaust depth again — should be able to send MAX_DM_DEPTH
    // more messages without hitting the limit.
    exhaust_depth(&bus, a, b).await;

    // The next message should trigger DepthExceeded again (confirming
    // the full budget was restored, not just 1 message).
    let err = bus
        .send(
            next_sender,
            next_id,
            peer_name,
            peer_id,
            "overflow again",
            None,
        )
        .await
        .unwrap_err();
    assert!(
        matches!(err, SendError::DepthExceeded),
        "should hit DepthExceeded again after full replenishment"
    );
}

/// Send `alice -> charlie` from inside the Alice<->Bob DM, after the
/// Alice<->Bob DM was started by `outer_sender` from `outer_session` (the
/// shape a nested DM has in a run: Alice's run on `dm:alice:bob` calls
/// `send_message` to charlie).
async fn send_nested_dm(
    bus: &MessageBus,
    rx: &mut mpsc::Receiver<RunTrigger>,
    ids: (AgentId, AgentId, AgentId),
    outer_sender: &str,
    outer_session: SessionId,
) {
    let (alice_id, bob_id, charlie_id) = ids;
    let (from, from_id, to, to_id) = if outer_sender == "alice" {
        ("alice", alice_id, "bob", bob_id)
    } else {
        ("bob", bob_id, "alice", alice_id)
    };
    let outer = bus
        .send(from, from_id, to, to_id, "outer", Some(outer_session))
        .await
        .unwrap();
    bus.send(
        "alice",
        alice_id,
        "charlie",
        charlie_id,
        "nested",
        Some(outer.session_id),
    )
    .await
    .unwrap();
    while rx.try_recv().is_ok() {}
}

/// The user-facing origin contexts a nested DM inherits: a web chat and a
/// Telegram chat.
const INHERITED_ORIGIN_CONTEXTS: [&str; 2] = ["web-chat-alice", "telegram_12345"];

/// A nested DM inherits the origin of the DM it was sent from: Alice
/// messages Bob from her web chat (or Telegram chat), then from inside the
/// Alice<->Bob DM messages Charlie. The Alice<->Charlie DM's source for
/// Alice is that chat, not the `dm:alice:bob` session -- a run cannot start
/// on a shared DM session for one agent, and its input would land in the
/// transcript Bob reads. Alice ending Alice<->Charlie routes her
/// self-notification to the chat, even after the outer DM has ended and
/// dropped its own entry.
///
/// Replaces `test_cross_dm_source_session_recorded` (#680), which pinned the
/// DM session itself as the source.
#[tokio::test]
async fn nested_dm_inherits_origin_session() {
    for origin_context in INHERITED_ORIGIN_CONTEXTS {
        let (bus, mut rx) = setup();
        let ids = (AgentId::new(), AgentId::new(), AgentId::new());
        let (alice_id, bob_id, charlie_id) = ids;

        let origin = SessionId::new();
        bus.session_manager
            .get_or_create_shared(origin, origin_context);
        send_nested_dm(&bus, &mut rx, ids, "alice", origin).await;

        let key = (dm_context_id("alice", "charlie"), "alice".to_string());
        assert_eq!(
            bus.source_sessions.get(&key).map(|entry| *entry.value()),
            Some(origin),
            "the nested DM's source for alice must be her {origin_context} session"
        );

        // The outer DM ends first: its own source entry goes, the nested one
        // must not go with it.
        bus.end_conversation(
            "alice",
            alice_id,
            "bob",
            bob_id,
            ConversationEndReason::Ignored,
        )
        .await
        .unwrap();
        while rx.try_recv().is_ok() {}

        bus.end_conversation(
            "alice",
            alice_id,
            "charlie",
            charlie_id,
            ConversationEndReason::Ignored,
        )
        .await
        .unwrap();

        let charlie_trigger = rx.try_recv().expect("charlie's end notification");
        assert_eq!(charlie_trigger.agent_id, charlie_id);
        assert!(
            charlie_trigger.context_id.starts_with("notifications:"),
            "charlie has no origin; got {}",
            charlie_trigger.context_id
        );

        let alice_trigger = rx.try_recv().expect("alice's self-notification");
        assert_eq!(alice_trigger.agent_id, alice_id);
        assert_eq!(
            alice_trigger.session_id, origin,
            "alice's self-notification must route to the {origin_context} session \
             the chain started from"
        );
        assert_eq!(alice_trigger.context_id, origin_context);
        assert!(
            matches!(
                alice_trigger.source,
                MessageSource::ConversationEnded {
                    source_session_id: Some(sid),
                    self_notification: true,
                    ..
                } if sid == origin
            ),
            "the trigger must carry the {origin_context} session as its source; got {:?}",
            alice_trigger.source
        );
        assert!(rx.try_recv().is_err(), "exactly two end triggers");
    }
}

/// The other end of the same chain: Charlie (the nested DM's recipient)
/// ends it. Alice's peer notification looks up HER source for the nested
/// pair, which is the inherited web chat, so it lands there with
/// `self_notification: false`.
#[tokio::test]
async fn nested_dm_peer_end_reaches_origin_session() {
    let (bus, mut rx) = setup();
    let ids = (AgentId::new(), AgentId::new(), AgentId::new());
    let (alice_id, _, charlie_id) = ids;

    let alice_webchat = SessionId::new();
    bus.session_manager
        .get_or_create_shared(alice_webchat, "web-chat-alice");
    send_nested_dm(&bus, &mut rx, ids, "alice", alice_webchat).await;

    bus.end_conversation(
        "charlie",
        charlie_id,
        "alice",
        alice_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    let mut triggers = Vec::new();
    while let Ok(trigger) = rx.try_recv() {
        triggers.push(trigger);
    }
    let alice_trigger = triggers
        .iter()
        .find(|t| t.agent_id == alice_id)
        .expect("alice is notified that charlie ended the conversation");
    assert_eq!(
        alice_trigger.session_id, alice_webchat,
        "alice's peer notification must route to the web chat the chain started from"
    );
    assert_eq!(alice_trigger.context_id, "web-chat-alice");
    assert!(
        matches!(
            alice_trigger.source,
            MessageSource::ConversationEnded {
                source_session_id: Some(sid),
                self_notification: false,
                ..
            } if sid == alice_webchat
        ),
        "a peer notification carrying the web chat as its source; got {:?}",
        alice_trigger.source
    );
    for trigger in &triggers {
        assert!(
            !trigger.context_id.starts_with("dm:"),
            "no end notification may target a dm: session; got {trigger:?}"
        );
    }
}

/// When the outer DM has no recorded origin for the sender -- Bob started
/// it, so Alice is a pure recipient there -- a send from inside it records
/// nothing. Alice ending the nested DM then produces exactly one trigger:
/// Charlie's, on `notifications:charlie`. Neither side has a source, so
/// Alice gets no self-notification.
#[tokio::test]
async fn nested_dm_without_origin_records_no_source() {
    let (bus, mut rx) = setup();
    let ids = (AgentId::new(), AgentId::new(), AgentId::new());
    let (alice_id, _, charlie_id) = ids;

    let bob_webchat = SessionId::new();
    bus.session_manager
        .get_or_create_shared(bob_webchat, "web-chat-bob");
    send_nested_dm(&bus, &mut rx, ids, "bob", bob_webchat).await;

    let key = (dm_context_id("alice", "charlie"), "alice".to_string());
    assert!(
        !bus.source_sessions.contains_key(&key),
        "alice has no origin in the outer DM, so the nested DM records none"
    );

    bus.end_conversation(
        "alice",
        alice_id,
        "charlie",
        charlie_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    let mut triggers = Vec::new();
    while let Ok(trigger) = rx.try_recv() {
        triggers.push(trigger);
    }
    assert_eq!(
        triggers.len(),
        1,
        "only charlie is notified; got {triggers:?}"
    );
    assert_eq!(triggers[0].agent_id, charlie_id);
    assert_eq!(triggers[0].context_id, "notifications:charlie");
    assert_eq!(
        triggers[0].session_id,
        SessionId::deterministic("notifications:charlie")
    );
}

/// A job origin is not carried into a nested DM: the nested DM is not one of
/// the job episode's pending DMs, so routing its end to the job session
/// would resolve nothing. The nested DM records no source.
#[tokio::test]
async fn nested_dm_from_job_origin_records_no_source() {
    let (bus, mut rx) = setup();
    let ids = (AgentId::new(), AgentId::new(), AgentId::new());

    let job_session = SessionId::new();
    bus.session_manager
        .get_or_create_shared(job_session, "job_550e8400-e29b-41d4-a716-446655440000");
    send_nested_dm(&bus, &mut rx, ids, "alice", job_session).await;

    assert_eq!(
        bus.source_sessions
            .get(&(dm_context_id("alice", "bob"), "alice".to_string()))
            .map(|entry| *entry.value()),
        Some(job_session),
        "the outer DM still records the job session (#1198)"
    );
    assert!(
        !bus.source_sessions
            .contains_key(&(dm_context_id("alice", "charlie"), "alice".to_string())),
        "a job origin is not carried into a nested DM"
    );
}

/// Internal session types (notification, subagent, episodic) must NOT
/// be recorded as source sessions, even after #680 relaxed the whitelist
/// to a denylist. Job sessions were removed from this list in #1198 —
/// they are now legitimate DM sources (see the companion tests below).
#[tokio::test]
async fn test_internal_session_types_not_recorded_as_source() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    let internal_contexts = ["notifications:alice", "subagent_research", "episodic:main"];

    for ctx in &internal_contexts {
        let internal_session = SessionId::new();
        bus.session_manager
            .get_or_create_shared(internal_session, *ctx);
        bus.send(
            "alice",
            alice_id,
            "bob",
            bob_id,
            "hello from internal",
            Some(internal_session),
        )
        .await
        .unwrap();
        let _ = rx.try_recv(); // drain trigger

        let key = (dm_context_id("alice", "bob"), "alice".to_string());
        assert!(
            !bus.source_sessions.contains_key(&key),
            "Internal session type '{ctx}' should not be recorded as source session"
        );

        // Clean up for next iteration: remove depth/activity entries.
        bus.depths.remove(&dm_context_id("alice", "bob"));
        bus.last_activity.remove(&dm_context_id("alice", "bob"));
    }
}

/// #1198 (D3): a `job_*` session IS a valid DM source. When the job agent
/// sends from its job session and the PEER ends the conversation, the job
/// agent's `ConversationEnded` trigger must route back to the job session
/// (not fall back to the invisible `notifications:{agent}` session).
#[tokio::test]
async fn test_job_session_recorded_as_source_and_routes_peer_end() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // Alice (the job agent) sends from her job session.
    let job_session = SessionId::new();
    let job_context = "job_550e8400-e29b-41d4-a716-446655440000";
    bus.session_manager
        .get_or_create_shared(job_session, job_context);
    bus.send(
        "alice",
        alice_id,
        "bob",
        bob_id,
        "Please review X",
        Some(job_session),
    )
    .await
    .unwrap();
    let _ = rx.try_recv(); // drain send trigger

    // The job session must be recorded as alice's source for this pair.
    let key = (dm_context_id("alice", "bob"), "alice".to_string());
    assert_eq!(
        bus.source_sessions.get(&key).map(|e| *e.value()),
        Some(job_session),
        "job session must be recorded as a DM source (#1198 D3)"
    );

    // Bob ends the conversation — alice's notification must route to the
    // job session with the job context.
    bus.end_conversation(
        "bob",
        bob_id,
        "alice",
        alice_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    let trigger = rx.try_recv().expect("alice should get a notification");
    assert_eq!(trigger.agent_id, alice_id);
    assert_eq!(
        trigger.session_id, job_session,
        "ConversationEnded for the job agent must route to the job session"
    );
    assert_eq!(trigger.context_id, job_context);
    match &trigger.source {
        MessageSource::ConversationEnded {
            source_session_id, ..
        } => assert_eq!(*source_session_id, Some(job_session)),
        other => panic!("expected ConversationEnded, got {:?}", other),
    }
}

/// #1198 (D3): when the JOB AGENT ends the conversation itself
/// (`ignore_message` during a DM turn), the sender self-notification —
/// which only fires when a source session is recorded — must now fire and
/// route to the job session. Pre-#1198 the job session was rejected as a
/// source, so the job agent got NO resume turn at all on this path.
#[tokio::test]
async fn test_job_agent_self_end_gets_self_notification_on_job_session() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    let job_session = SessionId::new();
    let job_context = "job_650e8400-e29b-41d4-a716-446655440001";
    bus.session_manager
        .get_or_create_shared(job_session, job_context);
    bus.send(
        "alice",
        alice_id,
        "bob",
        bob_id,
        "Please review Y",
        Some(job_session),
    )
    .await
    .unwrap();
    let _ = rx.try_recv(); // drain send trigger

    // Alice (the job agent) ends the conversation herself.
    bus.end_conversation(
        "alice",
        alice_id,
        "bob",
        bob_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    // Two triggers: the peer's (bob, falls back to notifications:) and
    // alice's self-notification routed to the job session.
    let mut alice_trigger = None;
    while let Ok(trigger) = rx.try_recv() {
        if trigger.agent_id == alice_id {
            alice_trigger = Some(trigger);
        }
    }
    let alice_trigger = alice_trigger
        .expect("job agent must receive a self-notification when it ends its own DM (#1198)");
    assert_eq!(
        alice_trigger.session_id, job_session,
        "self-notification must route to the job session"
    );
    assert_eq!(alice_trigger.context_id, job_context);
}

/// **MANDATORY safety test (issue #685)**:
///
/// Persisted reasoning messages (`message_type: "reasoning"`) in a DM
/// session must NOT leak to the peer agent via `MessageBus::send()`.
///
/// The MessageBus writes its OWN `SessionMessage` with `message_type: "dm"`
/// and does NOT read back or forward existing session content.  This test
/// verifies that invariant: after manually writing a reasoning message to
/// the shared DM session, a subsequent `send()` from the peer does NOT
/// include the reasoning text -- only the new DM message appears.
#[tokio::test]
async fn test_reasoning_messages_not_forwarded_by_message_bus() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    // Step 1: Alice sends a DM to Bob (creates the shared session).
    let receipt = bus
        .send("alice", alice_id, "bob", bob_id, "Hello Bob!", None)
        .await
        .unwrap();
    let dm_session_id = receipt.session_id;
    // Drain the RunTrigger.
    let _ = rx.try_recv().unwrap();

    // Step 2: Manually persist a reasoning message to the DM session,
    // simulating what the runtime does when it lifts the !is_dm guard.
    let reasoning_msg = alms_session::Message {
        id: uuid::Uuid::new_v4().to_string(),
        role: alms_session::Role::User,
        content: alms_session::Content::Text(
            "Let me think about how to respond to Alice...".to_string(),
        ),
        timestamp: alms_core::Timestamp::now(),
        metadata: Some(serde_json::json!({
            "message_type": "reasoning",
            "from_agent": "bob",
            "from_agent_id": bob_id.0.to_string(),
            "run_id": "00000000-0000-0000-0000-000000000099",
        })),
    };
    bus.session_manager
        .append_message(dm_session_id, reasoning_msg)
        .unwrap();

    // Also persist a reasoning tool call entry.
    let reasoning_tool = alms_session::Message {
        id: uuid::Uuid::new_v4().to_string(),
        role: alms_session::Role::User,
        content: alms_session::Content::ToolCall {
            name: "read_session".to_string(),
            params: serde_json::json!({"session_id": "test"}),
        },
        timestamp: alms_core::Timestamp::now(),
        metadata: Some(serde_json::json!({
            "message_type": "reasoning",
            "from_agent": "bob",
            "from_agent_id": bob_id.0.to_string(),
            "run_id": "00000000-0000-0000-0000-000000000099",
            "tool_call_id": "tc_test",
            "tool_invocation_id": "inv_test",
        })),
    };
    bus.session_manager
        .append_message(dm_session_id, reasoning_tool)
        .unwrap();

    // Step 3: Bob sends a reply via MessageBus.
    let receipt2 = bus
        .send("bob", bob_id, "alice", alice_id, "Hi Alice!", None)
        .await
        .unwrap();
    assert_eq!(receipt2.session_id, dm_session_id);

    // Step 4: Verify the RunTrigger only contains Bob's reply text,
    // NOT any reasoning content from the session.
    let trigger = rx.try_recv().unwrap();
    assert_eq!(trigger.input, "Hi Alice!");
    assert_eq!(trigger.agent_id, alice_id);

    // Step 5: Verify the session history contains the reasoning
    // messages (they are persisted) but they have the "reasoning"
    // message_type marker that dm_filter will catch.
    let history = bus.session_manager.get_history(dm_session_id).unwrap();

    // Should have: alice's DM, bob's reasoning text, bob's reasoning
    // tool call, bob's DM reply = 4 messages.
    assert_eq!(history.len(), 4, "Expected 4 messages in DM session");

    // Verify reasoning messages are present with correct metadata.
    let reasoning_msgs: Vec<_> = history
        .iter()
        .filter(|m| {
            m.metadata
                .as_ref()
                .and_then(|meta| meta.get("message_type"))
                .and_then(|v| v.as_str())
                == Some("reasoning")
        })
        .collect();
    assert_eq!(
        reasoning_msgs.len(),
        2,
        "Expected 2 reasoning messages in session"
    );

    // Verify that dm_filter correctly identifies reasoning messages
    // as synthetic markers (the load-bearing invariant).
    for msg in &reasoning_msgs {
        assert!(
            alms_tools::dm_filter::is_synthetic_marker(msg),
            "Reasoning message must be filtered by dm_filter::is_synthetic_marker"
        );
    }

    // Verify that DM messages are NOT filtered.
    let dm_msgs: Vec<_> = history
        .iter()
        .filter(|m| {
            m.metadata
                .as_ref()
                .and_then(|meta| meta.get("message_type"))
                .and_then(|v| v.as_str())
                == Some("dm")
        })
        .collect();
    assert_eq!(dm_msgs.len(), 2, "Expected 2 DM messages in session");
    for msg in &dm_msgs {
        assert!(
            !alms_tools::dm_filter::is_synthetic_marker(msg),
            "Real DM messages must NOT be filtered by dm_filter"
        );
    }
}

// -----------------------------------------------------------------------
// Expiry-sweep tombstone tests (#1154 / B5)
// -----------------------------------------------------------------------

/// B5 regression: when the inactivity sweep removed the depth entry for a
/// DM pair, a late `end_conversation` (e.g. the agent's `ignore_message`
/// landing after a long quiet period) must STILL write the `dm_ended`
/// marker and notify the peer — pre-fix it returned `Ok(())` silently,
/// conflating "expiry swept it" with "peer already ended it".
#[tokio::test]
async fn test_end_conversation_after_expiry_sweep_still_ends() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();
    let charlie_id = AgentId::new();

    // Open the alice-bob conversation.
    bus.send("alice", alice_id, "bob", bob_id, "ping", None)
        .await
        .unwrap();
    let _ = rx.try_recv();

    let ab_ctx = dm_context_id("alice", "bob");
    let ab_session = SessionId::deterministic_dm("alice", "bob");

    // Expire alice-bob activity, then trigger the opportunistic sweep
    // via an unrelated send (same mechanism as
    // `test_expired_entries_cleaned_up`).
    bus.last_activity
        .insert(ab_ctx.clone(), ActivityStamp::already_expired());
    bus.send("alice", alice_id, "charlie", charlie_id, "hi", None)
        .await
        .unwrap();
    let _ = rx.try_recv();
    assert!(
        !bus.depths.contains_key(&ab_ctx),
        "precondition: alice-bob depth entry must be swept"
    );
    assert!(
        bus.expired_pairs.contains_key(&ab_ctx),
        "sweep must leave a tombstone for the alice-bob pair"
    );

    // Late end (bob ignores alice's message long after the sweep).
    bus.end_conversation(
        "bob",
        bob_id,
        "alice",
        alice_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    // The dm_ended marker must be written despite the swept depth entry.
    let history = bus.session_manager.get_history(ab_session).unwrap();
    assert!(
        history.iter().any(|m| {
            m.metadata
                .as_ref()
                .and_then(|meta| meta.get("message_type"))
                .and_then(|v| v.as_str())
                == Some("dm_ended")
        }),
        "dm_ended marker must be persisted even when the depth entry was \
         already removed by the expiry sweep"
    );

    // The peer must receive the ConversationEnded trigger.
    let trigger = rx.try_recv().expect("expected ConversationEnded trigger");
    assert!(
        matches!(trigger.source, MessageSource::ConversationEnded { .. }),
        "peer must be notified of the end after an expiry sweep"
    );
    assert_eq!(trigger.agent_id, alice_id);

    // The tombstone is consumed.
    assert!(
        !bus.expired_pairs.contains_key(&ab_ctx),
        "tombstone must be consumed by the end"
    );
}

/// After a swept-pair end was emitted once, a duplicate `end_conversation`
/// must take the skip path (the tombstone was consumed) — no second marker
/// or trigger.
#[tokio::test]
async fn test_end_conversation_after_sweep_is_idempotent() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    bus.send("alice", alice_id, "bob", bob_id, "ping", None)
        .await
        .unwrap();
    let _ = rx.try_recv();

    let ab_ctx = dm_context_id("alice", "bob");
    let ab_session = SessionId::deterministic_dm("alice", "bob");

    // Simulate the sweep directly: remove the depth entry, leave a tombstone.
    bus.depths.remove(&ab_ctx);
    bus.last_activity.remove(&ab_ctx);
    bus.expired_pairs
        .insert(ab_ctx.clone(), ActivityStamp::now());

    // First end consumes the tombstone and emits the full end.
    bus.end_conversation(
        "bob",
        bob_id,
        "alice",
        alice_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    // Second end must be a no-op.
    bus.end_conversation(
        "alice",
        alice_id,
        "bob",
        bob_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    let mut trigger_count = 0;
    while rx.try_recv().is_ok() {
        trigger_count += 1;
    }
    assert_eq!(
        trigger_count, 1,
        "post-sweep end must remain idempotent: exactly 1 trigger expected"
    );

    let history = bus.session_manager.get_history(ab_session).unwrap();
    let marker_count = history
        .iter()
        .filter(|m| {
            m.metadata
                .as_ref()
                .and_then(|meta| meta.get("message_type"))
                .and_then(|v| v.as_str())
                == Some("dm_ended")
        })
        .count();
    assert_eq!(marker_count, 1, "exactly one dm_ended marker expected");
}

/// A stale tombstone must not survive the pair becoming active again: if
/// the pair was swept, then a new send restarts the conversation, then the
/// peer properly ends it, a later duplicate end must take the skip path
/// (no duplicate marker/trigger from the stale tombstone).
#[tokio::test]
async fn test_new_send_clears_sweep_tombstone() {
    let (bus, mut rx) = setup();
    let alice_id = AgentId::new();
    let bob_id = AgentId::new();

    let ab_ctx = dm_context_id("alice", "bob");

    // Simulate a swept pair.
    bus.expired_pairs
        .insert(ab_ctx.clone(), ActivityStamp::now());

    // New send restarts the conversation — tombstone must be dropped.
    bus.send("alice", alice_id, "bob", bob_id, "fresh start", None)
        .await
        .unwrap();
    let _ = rx.try_recv();
    assert!(
        !bus.expired_pairs.contains_key(&ab_ctx),
        "a live conversation must clear the sweep tombstone"
    );

    // Proper end, then duplicate end: exactly one trigger overall.
    bus.end_conversation(
        "bob",
        bob_id,
        "alice",
        alice_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();
    bus.end_conversation(
        "alice",
        alice_id,
        "bob",
        bob_id,
        ConversationEndReason::Ignored,
    )
    .await
    .unwrap();

    let mut trigger_count = 0;
    while rx.try_recv().is_ok() {
        trigger_count += 1;
    }
    assert_eq!(
        trigger_count, 1,
        "duplicate end after restart must not re-fire via a stale tombstone"
    );
}

// ---------------------------------------------------------------------------
// DM-chain PR-D: an end reports the recipient's other open DMs from the same
// source session, and the `dm_ended` marker it wrote.
// ---------------------------------------------------------------------------

/// A chat session for `context` the bus can resolve.
fn chat_session(bus: &MessageBus, context: &str) -> SessionId {
    let id = SessionId::new();
    bus.session_manager.get_or_create_shared(id, context);
    id
}

/// The `open_sibling_dms` of an end trigger.
fn open_siblings(trigger: &RunTrigger) -> Vec<String> {
    match &trigger.source {
        MessageSource::ConversationEnded {
            open_sibling_dms, ..
        } => open_sibling_dms.clone(),
        other => panic!("not an end trigger: {other:?}"),
    }
}

/// Every pending trigger addressed to `agent`, dropping the rest.
fn triggers_for(rx: &mut mpsc::Receiver<RunTrigger>, agent: AgentId) -> Vec<RunTrigger> {
    let mut out = Vec::new();
    while let Ok(trigger) = rx.try_recv() {
        if trigger.agent_id == agent {
            out.push(trigger);
        }
    }
    out
}

async fn end(bus: &MessageBus, (a, a_id): (&str, AgentId), (b, b_id): (&str, AgentId)) {
    bus.end_conversation(a, a_id, b, b_id, ConversationEndReason::Ignored)
        .await
        .unwrap();
}

#[tokio::test]
async fn end_reports_open_sibling_dms() {
    let (bus, mut rx) = setup();
    let [alice, bob, charlie, dave, eve] =
        ["alice", "bob", "charlie", "dave", "eve"].map(|name| (name, AgentId::new()));
    let web = chat_session(&bus, "web-chat-alice");
    let other_web = chat_session(&bus, "web-chat-alice-2");
    for (peer, source) in [(bob, web), (charlie, web), (dave, web), (eve, other_web)] {
        bus.send(alice.0, alice.1, peer.0, peer.1, "work", Some(source))
            .await
            .unwrap();
    }
    while rx.try_recv().is_ok() {}

    end(&bus, alice, bob).await;
    let bob_trigger = rx.try_recv().expect("bob's notification");
    assert_eq!(bob_trigger.agent_id, bob.1);
    assert!(
        open_siblings(&bob_trigger).is_empty(),
        "bob has no source: no siblings"
    );
    let alice_trigger = rx.try_recv().expect("alice's self-notification");
    assert_eq!(
        open_siblings(&alice_trigger),
        ["charlie", "dave"],
        "DMs from another chat are not siblings"
    );
    // Both triggers carry the marker the end wrote.
    let MessageSource::ConversationEnded {
        ended_marker: Some(marker),
        ..
    } = &alice_trigger.source
    else {
        panic!("the end carries its marker: {:?}", alice_trigger.source);
    };
    let history = bus
        .session_manager
        .get_history(SessionId::deterministic_dm("alice", "bob"))
        .unwrap();
    let written = history.last().unwrap();
    assert_eq!(written.id, marker.message_id);
    assert_eq!(written.timestamp.0, marker.at);
    assert_eq!(
        written.metadata.as_ref().unwrap()["message_type"],
        "dm_ended"
    );
    assert!(matches!(
        &bob_trigger.source,
        MessageSource::ConversationEnded { ended_marker: Some(m), .. } if m == marker
    ));

    end(&bus, alice, charlie).await;
    let alice_triggers = triggers_for(&mut rx, alice.1);
    assert_eq!(open_siblings(&alice_triggers[0]), ["dave"]);

    // The last one: dave ends it, alice's peer notification sees none left.
    end(&bus, dave, alice).await;
    let alice_triggers = triggers_for(&mut rx, alice.1);
    assert_eq!(alice_triggers.len(), 1);
    assert!(open_siblings(&alice_triggers[0]).is_empty());
}

#[tokio::test]
async fn expired_sibling_is_not_open() {
    let (bus, mut rx) = setup();
    let [alice, bob, charlie] = ["alice", "bob", "charlie"].map(|name| (name, AgentId::new()));
    let web = chat_session(&bus, "web-chat-alice");
    for peer in [bob, charlie] {
        bus.send(alice.0, alice.1, peer.0, peer.1, "work", Some(web))
            .await
            .unwrap();
    }
    while rx.try_recv().is_ok() {}
    // The Alice<->Charlie pair has been idle past its expiry: no end will
    // come for it, so nothing may wait for it.
    bus.last_activity.insert(
        dm_context_id("alice", "charlie"),
        ActivityStamp::already_expired(),
    );

    end(&bus, alice, bob).await;
    let alice_triggers = triggers_for(&mut rx, alice.1);
    assert_eq!(alice_triggers.len(), 1);
    assert!(
        open_siblings(&alice_triggers[0]).is_empty(),
        "an expired pair is not an open sibling"
    );
}

/// Each recipient's siblings are computed from its OWN source session: the
/// peer's for the peer notification, the ender's for its self-notification.
#[tokio::test]
async fn peer_trigger_siblings_use_peer_origin() {
    let [alice, bob, charlie, dave] =
        ["alice", "bob", "charlie", "dave"].map(|name| (name, AgentId::new()));

    // Bob starts DMs with Alice and Charlie from his chat; Alice replies
    // from no source and has her own DM with Dave from her chat.
    let (bus, mut rx) = setup();
    let alice_web = chat_session(&bus, "web-chat-alice");
    let bob_web = chat_session(&bus, "web-chat-bob");
    bus.send(bob.0, bob.1, alice.0, alice.1, "hi", Some(bob_web))
        .await
        .unwrap();
    bus.send(bob.0, bob.1, charlie.0, charlie.1, "hi", Some(bob_web))
        .await
        .unwrap();
    bus.send(alice.0, alice.1, bob.0, bob.1, "hello", None)
        .await
        .unwrap();
    bus.send(alice.0, alice.1, dave.0, dave.1, "hi", Some(alice_web))
        .await
        .unwrap();
    while rx.try_recv().is_ok() {}

    // Alice ends the DM Bob started.
    end(&bus, alice, bob).await;
    let mut bob_triggers = Vec::new();
    let mut alice_triggers = Vec::new();
    while let Ok(trigger) = rx.try_recv() {
        if trigger.agent_id == bob.1 {
            bob_triggers.push(trigger);
        } else if trigger.agent_id == alice.1 {
            alice_triggers.push(trigger);
        }
    }
    assert_eq!(bob_triggers.len(), 1);
    assert_eq!(bob_triggers[0].session_id, bob_web);
    assert_eq!(
        open_siblings(&bob_triggers[0]),
        ["charlie"],
        "bob's DMs from his chat, not alice's"
    );
    // Alice had no source in that pair, so her self-notification reports
    // no siblings although she has Dave open from her chat.
    assert_eq!(alice_triggers.len(), 1);
    assert!(alice_triggers[0].context_id.starts_with("notifications:"));
    assert!(open_siblings(&alice_triggers[0]).is_empty());
}

/// Two sibling DMs ending at the same time: at most one of the ends sees the
/// other open, and when one does, its trigger is emitted before the other's
/// -- so the gateway always holds before it releases, and never holds an end
/// whose release already went by.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_last_ends_never_both_see_siblings() {
    for _ in 0..200 {
        let (bus, mut rx) = setup();
        let [alice, bob, charlie] = ["alice", "bob", "charlie"].map(|name| (name, AgentId::new()));
        let web = chat_session(&bus, "web-chat-alice");
        for peer in [bob, charlie] {
            bus.send(alice.0, alice.1, peer.0, peer.1, "work", Some(web))
                .await
                .unwrap();
        }
        while rx.try_recv().is_ok() {}

        let barrier = Arc::new(tokio::sync::Barrier::new(2));
        let spawn_end = |peer: (&'static str, AgentId)| {
            let (bus, barrier) = (Arc::clone(&bus), Arc::clone(&barrier));
            tokio::spawn(async move {
                barrier.wait().await;
                end(&bus, alice, peer).await;
            })
        };
        let (first, second) = (spawn_end(bob), spawn_end(charlie));
        first.await.unwrap();
        second.await.unwrap();

        let alice_triggers = triggers_for(&mut rx, alice.1);
        assert_eq!(alice_triggers.len(), 2);
        let siblings: Vec<Vec<String>> = alice_triggers.iter().map(open_siblings).collect();
        assert!(
            siblings[1].is_empty(),
            "the later trigger never sees the earlier end open: {siblings:?}"
        );
    }
}

/// Deterministic form of the ordering `end_report_lock` guarantees. End A
/// (alice-bob) is stopped inside the end-report section after computing its
/// siblings (it sees charlie open) and before emitting. End B
/// (alice-charlie) is then started. With the lock, B cannot enter its own
/// section, so nothing of B's is emitted until A is let go, and A's trigger
/// -- the one that reports a sibling, which the gateway holds -- reaches
/// the channel first. Without the lock, B would compute no siblings (A's
/// entries are gone) and emit its releasing trigger while A is stopped,
/// ahead of the end it should release.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn end_report_lock_orders_a_held_end_before_its_release() {
    let (bus, mut rx) = setup();
    let [alice, bob, charlie] = ["alice", "bob", "charlie"].map(|name| (name, AgentId::new()));
    let web = chat_session(&bus, "web-chat-alice");
    for peer in [bob, charlie] {
        bus.send(alice.0, alice.1, peer.0, peer.1, "work", Some(web))
            .await
            .unwrap();
    }
    while rx.try_recv().is_ok() {}

    // The first end to reach the hook reports that it is inside, then
    // waits to be let go. Later calls pass straight through.
    let (entered_tx, entered_rx) = std::sync::mpsc::channel::<()>();
    let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
    let first = Arc::new(parking_lot::Mutex::new(Some((entered_tx, release_rx))));
    bus.end_report_hook.set(move || {
        let taken = first.lock().take();
        if let Some((entered, release)) = taken {
            entered.send(()).unwrap();
            release.recv().unwrap();
        }
    });

    let end_a = {
        let bus = Arc::clone(&bus);
        tokio::spawn(async move { end(&bus, alice, bob).await })
    };
    tokio::task::spawn_blocking(move || {
        entered_rx
            .recv_timeout(std::time::Duration::from_secs(5))
            .expect("end A reaches the end-report section")
    })
    .await
    .unwrap();

    let end_b = {
        let bus = Arc::clone(&bus);
        tokio::spawn(async move { end(&bus, alice, charlie).await })
    };
    // Give B every chance to run as far as it can.
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    assert!(
        rx.try_recv().is_err(),
        "no trigger may be emitted while end A is inside the section"
    );

    release_tx.send(()).unwrap();
    end_a.await.unwrap();
    end_b.await.unwrap();

    let alice_triggers = triggers_for(&mut rx, alice.1);
    let siblings: Vec<Vec<String>> = alice_triggers.iter().map(open_siblings).collect();
    assert_eq!(
        siblings,
        [vec!["charlie".to_string()], Vec::new()],
        "the held end first, then the end that releases it"
    );
}
