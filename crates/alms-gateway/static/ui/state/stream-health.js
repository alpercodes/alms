/**
 * Global health signal for the SSE streams that power the live UI
 * (#907).
 *
 * Both `use-session-stream.js` and `use-agent-events.js` run a manual
 * reconnect loop: after a failed connection attempt they reopen with
 * exponential backoff (2, 4, 8, 16, then 30 s) and never give up. This
 * module is where they report that the loop has been failing for long
 * enough that the operator should be told, and where the banner's
 * "retry now" click is fanned back out to them.
 *
 * A stream can be down in two ways:
 *
 *   - `'retrying'`: `STREAM_BANNER_AFTER_FAILURES` consecutive
 *     connection attempts have failed (about 15 s). The hook is still
 *     reopening in the background and the banner goes away by itself
 *     when one of those attempts opens. Reported with
 *     `markStreamReconnecting(source)`.
 *
 *   - `'stopped'`: the stream delivered something the console could
 *     not recover from (a frame that broke the contract and carried no
 *     event id to resume after, or a failed reconciliation). The hook
 *     has closed the stream and is NOT retrying; only a manual
 *     reconnect brings it back. Reported with `markStreamDead(source)`.
 *
 * Design:
 *
 *   - `downSources` maps a stream name (`'session'`,
 *     `'agent-events'`) to one of the two states above. A hook calls
 *     `clearStreamDead(source)` when its `EventSource` actually opens.
 *
 *   - `streamDead` mirrors `downSources.size > 0` as a Preact signal:
 *     it is "the banner is up". `streamStopped` is true when at least
 *     one of the down streams has stopped for good, and picks the
 *     banner's wording.
 *
 *   - `reconnectAllStreams()` is the click handler the banner
 *     binds to. The hooks register their "reset backoff + reopen now"
 *     callbacks via `registerSessionReconnect()` and
 *     `registerAgentEventsReconnect()` at module load, mirroring
 *     the `setRunBoot` pattern in `state/loading.js` to dodge
 *     import cycles (hooks already import this module; if this
 *     module imported the hooks back we'd build a cycle).
 *
 *   - `triggerOnlineReconnect()` is the `window.addEventListener
 *     ('online', ...)` callback. It does the same work as
 *     `reconnectAllStreams()` but is exposed under a separate name
 *     so test code can disambiguate the two re-arm paths if it
 *     ever needs to. Today they're identical.
 *
 * Pure-function contract (covered by `stream-health.test.mjs`):
 *
 *   - `markStreamDead(source)` / `markStreamReconnecting(source)`
 *     record `source` as down and flip `streamDead` to `true` if it
 *     wasn't already. The latest report for a source wins.
 *   - `clearStreamDead(source)` removes `source`; flips
 *     `streamDead` to `false` only when nothing is down any more.
 *   - Repeating a report for the same source is a no-op.
 *   - `reconnectAllStreams()` invokes every registered reconnect
 *     callback exactly once per call.
 *   - Re-registering replaces the previous callback (last
 *     registration wins). This matters because hooks register on
 *     module load; HMR / test re-imports must not stack handlers.
 *
 * Signal writes are conditional on a real change, so subscribers
 * (the banner, the status line) only re-render on actual transitions,
 * not on every redundant mark/clear from the hooks.
 */

import { signal } from '../deps.js';

/**
 * How many consecutive failed connection attempts a stream makes
 * before it reports itself down and the banner goes up. Shared by
 * both hooks. With reopen delays of 2, 4 and 8 s the failures land at
 * 0, 2, 6 and 14 s, so 4 means "down for about 15 seconds": long
 * enough to ride out a gateway restart without a flash of amber,
 * short enough that the operator is not left reading a stale screen.
 */
export const STREAM_BANNER_AFTER_FAILURES = 4;

/**
 * Boolean signal: `true` whenever at least one SSE stream is down,
 * whether it is still retrying or has stopped. Drives the
 * `StreamDeadBanner` visibility and the amber status line.
 */
export const streamDead = signal(false);

/**
 * Boolean signal: `true` when at least one down stream has stopped
 * for good and is not retrying. While it is `false` and `streamDead`
 * is `true`, every down stream is still reconnecting in the
 * background, and the banner and status line say so.
 */
export const streamStopped = signal(false);

/**
 * Down streams, by source, each `'retrying'` or `'stopped'`.
 * Module-private so callers go through the helpers below, which keep
 * the signal writes conditional on a real transition.
 */
const downSources = new Map();

/** Bring the two signals in line with `downSources`. */
function publish() {
    let stopped = false;
    for (const state of downSources.values()) {
        if (state === 'stopped') stopped = true;
    }
    const dead = downSources.size > 0;
    if (streamStopped.value !== stopped) streamStopped.value = stopped;
    if (streamDead.value !== dead) streamDead.value = dead;
}

function setDown(source, state) {
    if (!source) return;
    if (downSources.get(source) === state) return;
    downSources.set(source, state);
    publish();
}

/**
 * Reconnect callbacks registered by each hook. The hooks call the
 * `register*` setters at module load time, the banner click and
 * the `online` event call `reconnectAllStreams()` which fans out
 * to whatever is currently registered.
 *
 * Defaults are no-ops so calling `reconnectAllStreams()` before
 * any hook has registered (test-side, or during early boot) does
 * not throw.
 */
let sessionReconnect = () => {};
let agentEventsReconnect = () => {};

/**
 * Report that `source` has stopped and is not retrying by itself.
 * Idempotent.
 *
 * @param {string} source - stable label for the stream (e.g.
 *   `'session'` or `'agent-events'`).
 */
export function markStreamDead(source) {
    setDown(source, 'stopped');
}

/**
 * Report that `source` has been failing to connect for
 * `STREAM_BANNER_AFTER_FAILURES` attempts and is still retrying in
 * the background. Idempotent, so a hook may call it on every failure
 * past the threshold.
 *
 * @param {string} source
 */
export function markStreamReconnecting(source) {
    setDown(source, 'retrying');
}

/**
 * Clear `source` from the down set. Flips `streamDead` to `false`
 * only when the set becomes empty (i.e. every previously-down
 * stream has reported back as healthy). Idempotent.
 *
 * @param {string} source
 */
export function clearStreamDead(source) {
    if (!source) return;
    if (!downSources.delete(source)) return;
    publish();
}

/**
 * Test/diagnostic helper: snapshot the names of the down sources as
 * an array. Not part of the public API — used only by
 * `stream-health.test.mjs` to assert the underlying state.
 */
export function _deadSourcesSnapshot() {
    return Array.from(downSources.keys());
}

/**
 * Register the session-stream reconnect callback. The callback
 * should reset the hook's local failure count and call
 * `openSessionStream(currentSessionId)` (or equivalent) so the
 * stream comes back online immediately.
 *
 * Last registration wins; this matches the
 * `setRunBoot`-in-`loading.js` shape and lets the hook re-register
 * cleanly across HMR / test reloads.
 *
 * @param {() => void} fn
 */
export function registerSessionReconnect(fn) {
    sessionReconnect = typeof fn === 'function' ? fn : () => {};
}

/**
 * Register the agent-events reconnect callback. Same contract as
 * `registerSessionReconnect`.
 *
 * @param {() => void} fn
 */
export function registerAgentEventsReconnect(fn) {
    agentEventsReconnect = typeof fn === 'function' ? fn : () => {};
}

/**
 * Retry both streams now. Bound to the banner's click handler and to
 * the `window.addEventListener('online', ...)` callback. Each
 * registered reconnect callback is responsible for resetting its
 * own backoff and calling its hook's open function — this
 * function only invokes them.
 *
 * A stream that had stopped is retrying from this point on (the
 * callback reopens it, and a reopen that fails goes into the hook's
 * backoff loop), so it is recorded as such before the callbacks run.
 * The banner stays up either way until a stream actually opens.
 *
 * Errors thrown by either callback are caught and logged so a
 * failure in one stream's reconnect path does not block the
 * other.
 */
export function reconnectAllStreams() {
    for (const source of Array.from(downSources.keys())) {
        downSources.set(source, 'retrying');
    }
    publish();
    try {
        sessionReconnect();
    } catch (err) {
        console.error('[stream-health] session reconnect failed:', err);
    }
    try {
        agentEventsReconnect();
    } catch (err) {
        console.error('[stream-health] agent-events reconnect failed:', err);
    }
}

/**
 * `window.addEventListener('online', ...)` handler. Today this is
 * identical to `reconnectAllStreams()`, but the indirection lets
 * future code differentiate "user clicked the banner" from
 * "browser observed network came back" without breaking the
 * banner click handler signature.
 */
export function triggerOnlineReconnect() {
    reconnectAllStreams();
}

/**
 * Wire `triggerOnlineReconnect` to `window.online`. Called once
 * from `app.js` at boot. Returns a teardown function for tests /
 * HMR that need to detach the listener.
 *
 * The handler is deliberately attached unconditionally — even if
 * neither stream is currently dead, an `online` event after a
 * brief offline blip is a useful signal to proactively retry
 * (the streams may be in mid-backoff and retrying now cuts the
 * wait short).
 *
 * @returns {() => void}
 */
export function installOnlineReconnectListener() {
    if (typeof window === 'undefined') return () => {};
    const handler = () => triggerOnlineReconnect();
    window.addEventListener('online', handler);
    return () => window.removeEventListener('online', handler);
}
