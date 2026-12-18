import { html } from '../../deps.js';
import { chatMessages } from '../../state/chat.js';
import { approvalCardId } from './approval-card.js';

/**
 * Bring the oldest pending approval into view and move focus onto it, so
 * the next Tab lands on its Approve button.
 */
function reviewFirst(approvalId) {
    const card = document.getElementById(approvalCardId(approvalId));
    if (!card) return;
    const reduce = typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    card.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    card.focus({ preventScroll: true });
}

/**
 * A line above the composer that stays put while approvals are pending.
 *
 * An approval card sits in the transcript where the tool call happened,
 * which is the right place to read it and the wrong place to notice it:
 * scroll up to check something and a stopped run looks the same as a busy
 * one. This strip is always on screen, says how many decisions are
 * waiting, and takes the operator to the first.
 *
 * Approval rows exist in `chatMessages` only while pending (the stream
 * removes them on `approval_resolved`), so their count is the count of
 * open decisions for this session.
 */
export function DecisionStrip() {
    const pending = chatMessages.value.filter(m => m.type === 'approval');
    if (pending.length === 0) return null;
    const first = pending[0];
    const tools = [...new Set(pending.map(p => p.tool).filter(Boolean))];

    return html`
        <div class="decision-strip" role="status">
            <span class="lamp lamp--hold" aria-hidden="true"></span>
            <span class="decision-strip-text">
                ${pending.length === 1
                    ? 'This run is waiting for your decision on '
                    : `This run is waiting for ${pending.length} decisions: `}
                ${tools.map((t, i) => html`${i > 0 ? ', ' : ''}<code>${t}</code>`)}
            </span>
            <button class="btn btn-quiet decision-strip-btn" type="button"
                    onClick=${() => reviewFirst(first.approvalId)}>
                Review
            </button>
        </div>
    `;
}
