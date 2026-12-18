/**
 * Which transcript rows to draw while approvals are pending.
 *
 * A run that is stopped for a decision still carries its "Thinking" row,
 * and next to the approval card that row says the opposite of the truth.
 * So the stopped run's own indicator is left out until the operator has
 * answered.
 *
 * Only that row. Other runs keep theirs: a message queued behind the
 * stopped run ("Queued, position N"), a reply to a peer, a scheduled job.
 * Those are still true, and hiding them would hide work the operator is
 * waiting on. Rows are matched to the stopped run by `runId`, which both
 * approval rows and thinking rows carry. A thinking row with no `runId`
 * cannot be told apart from the stopped run's, so it is treated as its own.
 *
 * Kept out of `app.js` so a test can import it: `app.js` mounts the
 * console on import.
 */
export function visibleTranscriptRows(messages) {
    const stopped = new Set(
        messages.filter(m => m.type === 'approval').map(m => m.runId),
    );
    if (stopped.size === 0) return messages;
    return messages.filter(m => !(
        m.type === 'thinking'
        && !m.pending
        && !(m.queuedBehind > 0)
        && (!m.runId || stopped.has(m.runId))
    ));
}
