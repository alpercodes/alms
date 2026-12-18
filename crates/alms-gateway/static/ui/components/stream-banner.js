/**
 * Thin amber banner rendered at the top of the layout while at least
 * one SSE stream is down (#907).
 *
 * Visibility is driven by the `streamDead` signal in
 * `state/stream-health.js`. A stream reports itself down after
 * `STREAM_BANNER_AFTER_FAILURES` failed connection attempts (about
 * 15 s) and keeps reconnecting in the background; when an attempt
 * opens, the hook calls `clearStreamDead(source)` and the banner
 * unmounts by itself. The click handler calls `reconnectAllStreams()`,
 * which is "retry now": an immediate reopen that also resets the
 * backoff.
 *
 * `streamStopped` picks the wording. Normally the console is still
 * retrying, and the banner says so. If a stream has stopped for good
 * (a frame the console could not recover from), nothing is retrying
 * and the banner asks for the click instead.
 *
 * The banner's sentence is the one live announcement of this state
 * (`role="alert"`); the status lines that repeat it drop their
 * `role="status"` while it is up. The alert is the text only. The
 * button beside it is a plain `<button>`, outside the alert, so
 * assistive tech finds it as a control: `role="alert"` on the button
 * itself replaced its button role.
 */

import { html } from '../deps.js';
import {
    streamDead,
    streamStopped,
    reconnectAllStreams,
} from '../state/stream-health.js';

/**
 * Render the banner while a stream is down. Returns `null` (no DOM)
 * on the happy path so the banner has zero footprint when streams are
 * healthy.
 */
export function StreamDeadBanner() {
    if (!streamDead.value) return null;
    const stopped = streamStopped.value;
    return html`
        <div class="stream-dead-banner">
            <span class="lamp lamp--hold stream-dead-banner-icon" aria-hidden="true"></span>
            <div class="stream-dead-banner-text" role="alert" aria-live="polite">
                ${stopped
                    ? 'Live updates stopped. What you see may be out of date.'
                    : 'Live updates lost. Reconnecting… What you see may be out of date.'}
            </div>
            <button
                type="button"
                class="stream-dead-banner-action"
                onClick=${reconnectAllStreams}
                title=${stopped ? 'Reconnect live updates' : 'Try to reconnect now'}
            >${stopped ? 'Reconnect' : 'Retry now'}</button>
        </div>
    `;
}
