import { html, useSignal } from '../../deps.js';
import { post } from '../../api/client.js';
import { renderParams } from './tool-row.js';

async function resolveApproval(approvalId, decision) {
    try {
        await post(`/approvals/${approvalId}`, { decision });
    } catch (err) {
        console.error('[resolveApproval] failed:', err);
        throw err;
    }
}

/** DOM id of an approval card, so the decision strip can scroll to it. */
export function approvalCardId(approvalId) {
    return 'approval-' + approvalId;
}

/**
 * A tool call that is stopped until the operator answers.
 *
 * The request is shown the way the finished call will be shown in the
 * transcript (command, path, recipient) so the thing being approved is
 * readable at a glance; the exact JSON the gateway holds is one disclosure
 * away. Approve and Deny are plain buttons in source order, so Tab reaches
 * Approve first, then Deny.
 *
 * The card is removed by the stream's `approval_resolved` event, not by
 * the click, so a decision that failed to send leaves it in place with
 * the reason.
 */
export function ApprovalCard({ approvalId, tool, params }) {
    const submitting = useSignal(null);
    const failed = useSignal(false);

    const decide = async (decision) => {
        if (submitting.value) return;
        submitting.value = decision;
        failed.value = false;
        try {
            await resolveApproval(approvalId, decision);
        } catch (_) {
            submitting.value = null;
            failed.value = true;
        }
    };

    const busy = submitting.value !== null;
    const structured = renderParams(tool, params);
    const raw = JSON.stringify(params, null, 2);
    const headingId = approvalCardId(approvalId) + '-title';

    return html`
        <section class="approval-card" id=${approvalCardId(approvalId)} tabindex="-1"
                 aria-labelledby=${headingId}>
            <h3 id=${headingId}>
                <span class="approval-card-kicker">Approval needed</span>
                <code class="approval-card-tool">${tool}</code>
            </h3>
            <p class="approval-card-note">The run is stopped here until you decide.</p>
            <div class="approval-card-request">
                ${structured || html`<pre>${raw}</pre>`}
            </div>
            ${structured && html`
                <details class="approval-card-raw">
                    <summary>Exact request</summary>
                    <pre>${raw}</pre>
                </details>
            `}
            <div class="approval-btns">
                <button class="btn btn-approve" type="button" onClick=${() => decide('approve')} disabled=${busy}>
                    ${submitting.value === 'approve' ? 'Approving\u2026' : 'Approve'}
                </button>
                <button class="btn btn-deny" type="button" onClick=${() => decide('deny')} disabled=${busy}>
                    ${submitting.value === 'deny' ? 'Denying\u2026' : 'Deny'}
                </button>
                ${failed.value && html`
                    <span class="approval-card-error" role="alert">
                        The decision did not reach the gateway. Check the connection and try again.
                    </span>
                `}
            </div>
        </section>
    `;
}
