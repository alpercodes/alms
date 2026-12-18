// Pinned regression for the timer-cancel-on-manual-reconnect contract in
// `static/ui/hooks/use-agent-events.js` (#907 follow-up — Tim's
// Suggestion 1 on PR #1001).
//
// The bug shape:
//   1. EventSource hits `onerror`, retryCount increments, a backoff
//      `setTimeout(reopen, delay)` is scheduled.
//   2. Before it fires, the user (or the `online` event) triggers a
//      manual reconnect — `openAgentEventsStream(...)` is called with
//      a fresh EventSource.
//   3. The pending setTimeout still fires later and calls
//      `openAgentEventsStream` *again*, redundantly closing and
//      re-opening the freshly-healthy stream.
//
// The fix stores the timer id at module scope and clears it at the top
// of `openAgentEventsStream` and `closeAgentEventsStream`. This test
// pins the cancel contract end-to-end against the real hook code.
//
// The three timer-cancel cases are written against `use-agent-events.js`
// only: it has the smallest dependency surface (`state/queue.js` and
// `state/stream-health.js`), and they were written before a harness for
// the session hook existed.
//
// Everything after them (failure count, banner threshold, endless retry,
// close, the contract path, "retry now") has a session-stream twin in
// `dm-stream-rendering.test.mjs`, whose harness loads
// `use-session-stream.js` under Node. That twin also covers the session
// hook's timer cancel, in "Reconnect retries immediately and resets the
// backoff".

import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import url from 'node:url';
import fs from 'node:fs/promises';
import os from 'node:os';

const __filename = url.fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UI_ROOT = path.resolve(__dirname, '../../static/ui');

/**
 * Build a tiny in-memory signal stub mirroring the @preact/signals
 * API surface that the modules under test actually use (`.value`
 * read/write). Same shape as `stream-health.test.mjs`.
 */
function makeSignalStub() {
    function signal(initial) {
        let v = initial;
        return {
            get value() { return v; },
            set value(next) { v = next; },
        };
    }
    return { signal };
}

/**
 * Materialise a temp directory mirroring the `static/ui/` layout the
 * hook imports from:
 *
 *   <tmp>/deps.js                             (signal stub)
 *   <tmp>/state/queue.js                      (real)
 *   <tmp>/state/stream-health.js              (real)
 *   <tmp>/hooks/use-agent-events.js           (real)
 *
 * Returns the path to the hook so the test can dynamic-import it.
 */
async function installAgentEventsHarness(stub) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alms-agent-events-timer-'));
    await fs.writeFile(
        path.join(dir, 'package.json'),
        JSON.stringify({ type: 'module' }),
        'utf8',
    );

    // deps.js shim — only the stream-health module reads `signal`,
    // queue.js does too, but neither hook touches the other named
    // exports. Stub the rest as no-ops so a future helper landing in
    // either module doesn't break the harness.
    const depsShim = `
const _stub = globalThis.__agentEventsTimerSignalStub__;
export const signal = _stub.signal;
export const html = () => null;
export const h = () => null;
export const computed = () => ({ value: null });
export const effect = () => () => {};
export const batch = (fn) => fn();
export const useSignal = (v) => ({ value: v });
`;
    await fs.writeFile(path.join(dir, 'deps.js'), depsShim, 'utf8');

    // Copy real source files preserving relative-import structure.
    const stateDir = path.join(dir, 'state');
    const hooksDir = path.join(dir, 'hooks');
    const apiDir = path.join(dir, 'api');
    await fs.mkdir(stateDir, { recursive: true });
    await fs.mkdir(hooksDir, { recursive: true });
    await fs.mkdir(apiDir, { recursive: true });
    await fs.writeFile(
        path.join(apiDir, 'sessions.js'),
        // A test can swap the snapshot fetch through this global, e.g. to
        // make reconciliation fail.
        'export const listSessions = async (...args) => (globalThis.__agentEventsListSessions\n'
        + '    ? globalThis.__agentEventsListSessions(...args)\n'
        + '    : { sessions: [] });\n',
        'utf8',
    );
    await fs.copyFile(
        path.join(UI_ROOT, 'state', 'queue.js'),
        path.join(stateDir, 'queue.js'),
    );
    await fs.copyFile(
        path.join(UI_ROOT, 'state', 'entity-state.js'),
        path.join(stateDir, 'entity-state.js'),
    );
    await fs.copyFile(
        path.join(UI_ROOT, 'state', 'stream-health.js'),
        path.join(stateDir, 'stream-health.js'),
    );
    await fs.copyFile(
        path.join(UI_ROOT, 'hooks', 'use-agent-events.js'),
        path.join(hooksDir, 'use-agent-events.js'),
    );

    globalThis.__agentEventsTimerSignalStub__ = stub;
    globalThis.__almsState = {
        version: 1,
        backgroundRuns: stub.signal({}),
        replaceActivitySnapshot() {},
        applyActivityEvent() {},
        beginActivityReconciliation() { return 1; },
        commitActivityReconciliation() { return true; },
        abortActivityReconciliation() {},
    };
    return { dir, hookPath: path.join(hooksDir, 'use-agent-events.js') };
}

/**
 * Stub EventSource — captures the most recently constructed instance so
 * the test can simulate the `onerror` -> CLOSED transition without a
 * real network. Each construction increments `constructed` so the test
 * can pin "no second EventSource was constructed" to detect a redundant
 * reopen.
 */
function installEventSourceStub() {
    const created = [];
    class StubEventSource {
        constructor(url) {
            this.url = url;
            this.readyState = 0; // CONNECTING
            this._listeners = {};
            this.onerror = null;
            created.push(this);
        }
        addEventListener(type, fn) {
            (this._listeners[type] = this._listeners[type] || []).push(fn);
        }
        removeEventListener(type, fn) {
            const arr = this._listeners[type] || [];
            this._listeners[type] = arr.filter(f => f !== fn);
        }
        close() {
            this.readyState = 2; // CLOSED
        }
        _fireError(readyState = 2) {
            // Real EventSource sets readyState to CLOSED before
            // firing onerror when the server abandons the stream or
            // answers with a non-200. A refused connection, or a healthy
            // stream that dropped, fires onerror with CONNECTING (0)
            // while the browser retries by itself.
            this.readyState = readyState;
            if (this.onerror) this.onerror({});
        }
        _fireOpen() {
            this.readyState = 1;
            for (const fn of this._listeners.open || []) fn({});
        }
        /** Deliver an SSE frame. An empty `lastEventId` is a frame with no id. */
        _emit(type, data, lastEventId = '') {
            const evt = { data: JSON.stringify(data), lastEventId };
            for (const fn of this._listeners[type] || []) fn(evt);
        }
    }
    StubEventSource.CLOSED = 2;
    StubEventSource.CONNECTING = 0;
    StubEventSource.OPEN = 1;
    globalThis.EventSource = StubEventSource;
    return created;
}

/**
 * Local-storage stub — the hook reads `alms_auth_token`. Returns null
 * by default; tests that care about the URL can preseed the map.
 */
function installLocalStorageStub() {
    const map = new Map();
    globalThis.localStorage = {
        getItem(key) { return map.has(key) ? map.get(key) : null; },
        setItem(key, val) { map.set(key, String(val)); },
        removeItem(key) { map.delete(key); },
        clear() { map.clear(); },
    };
    return map;
}

let active;

beforeEach(() => {
    active = null;
});

afterEach(async () => {
    if (active && active.tempDir) {
        await fs.rm(active.tempDir, { recursive: true, force: true });
    }
    delete globalThis.__agentEventsTimerSignalStub__;
    delete globalThis.__almsState;
    delete globalThis.__almsContracts;
    delete globalThis.__agentEventsListSessions;
    delete globalThis.EventSource;
    delete globalThis.localStorage;
    if (mock.timers && mock.timers.reset) {
        mock.timers.reset();
    }
});

async function loadHook() {
    const stub = makeSignalStub();
    const created = installEventSourceStub();
    installLocalStorageStub();
    const { dir, hookPath } = await installAgentEventsHarness(stub);
    const fileUrl = url.pathToFileURL(hookPath).href
        + '?cb=' + Date.now() + '-' + Math.random();
    const mod = await import(fileUrl);
    // Same module instance the hook imported (no cache-busting query), so
    // `streamDead` here is the signal the hook writes.
    const health = await import(
        url.pathToFileURL(path.join(dir, 'state', 'stream-health.js')).href
    );
    return { mod, created, health, tempDir: dir };
}

// ---------------------------------------------------------------------
// Timer-cancel contract — Suggestion 1 on PR #1001
// ---------------------------------------------------------------------

test('manual reconnect mid-backoff cancels the pending reopen timer', async () => {
    // Reproduces the wifi-blip race Tim called out: stream errors,
    // backoff timer fires `reopen` 5 s later — but a fresh
    // openAgentEventsStream() call (banner click / online event) hits
    // first. The pending timer must be cancelled so it does not
    // double-open the now-healthy stream.
    mock.timers.enable({ apis: ['setTimeout'] });
    active = await loadHook();
    const { openAgentEventsStream } = active.mod;

    // Initial open + simulate server abandoning the stream.
    openAgentEventsStream('agent-1');
    assert.equal(active.created.length, 1, 'first EventSource constructed');
    active.created[0]._fireError();
    // The hook scheduled a backoff setTimeout. Without intervention,
    // ticking forward >2 s would call openAgentEventsStream again.
    // First, manually reconnect by calling open again — this should
    // cancel the pending timer.
    openAgentEventsStream('agent-1');
    assert.equal(active.created.length, 2,
        'manual reconnect constructs a fresh EventSource');

    // Fast-forward past the original backoff window. If the cancel
    // worked, no third EventSource is constructed. If it didn't, the
    // pending setTimeout fires and we'd see a third construction.
    mock.timers.tick(60000);
    assert.equal(active.created.length, 2,
        'pending backoff timer must be cancelled on manual reconnect '
        + '— a third EventSource construction here means the cancel '
        + 'did not run');
});

test('closeAgentEventsStream cancels the pending backoff timer', async () => {
    // The teardown path must also cancel — otherwise switching agents
    // mid-backoff would queue a reopen against the stale agentId.
    // The stale-agent guard inside the timer callback already prevents
    // a wrong-agent reopen, but the timer should not fire at all
    // after explicit teardown.
    mock.timers.enable({ apis: ['setTimeout'] });
    active = await loadHook();
    const { openAgentEventsStream, closeAgentEventsStream } = active.mod;

    openAgentEventsStream('agent-1');
    assert.equal(active.created.length, 1);
    active.created[0]._fireError();

    closeAgentEventsStream();

    // Tick the clock — if the cancel worked, no reopen happens.
    // (We can't directly observe whether the setTimeout callback ran,
    // because the activeAgentId guard inside it would short-circuit
    // anyway. But we can pin the public side-effect: no new
    // EventSource is constructed.)
    mock.timers.tick(60000);
    assert.equal(active.created.length, 1,
        'no new EventSource constructed after explicit close + tick — '
        + 'pending backoff timer must be cancelled');
});

test('a timer that fires before any reconnect does still trigger a reopen', async () => {
    // Negative control — proves the cancel test above is meaningful by
    // showing the timer *does* normally fire and reopen when nothing
    // cancels it. Without this, a broken cancel implementation that
    // null'd the timer slot but never scheduled it could pass the
    // first test by accident.
    mock.timers.enable({ apis: ['setTimeout'] });
    active = await loadHook();
    const { openAgentEventsStream } = active.mod;

    openAgentEventsStream('agent-1');
    assert.equal(active.created.length, 1);
    active.created[0]._fireError();

    // First retry uses delay = 2000 * 2^0 = 2000 ms. Tick just past it.
    mock.timers.tick(2500);
    assert.equal(active.created.length, 2,
        'backoff timer must fire and reopen when nothing cancelled it');
});

// ---------------------------------------------------------------------
// Failure count, banner threshold and endless retry
// ---------------------------------------------------------------------
//
// History (round-3 review of PR #225): the banner could not be raised by a
// connection failure at all:
//
//   a. `openAgentEventsStream` reset `retryCount` on every open, and so
//      did the `closeAgentEventsStream` it calls first. The backoff
//      reopen therefore started each attempt at zero, the count never
//      passed 1 and the delay never grew past 2 s.
//   b. `onerror` acted only on readyState CLOSED. A refused connection
//      reports CONNECTING while the browser retries it natively every
//      few seconds, so the hook never counted it at all.
//
// The behaviour now: reopen delays of 2, 4, 8, 16 s and then 30 s for
// ever. The banner goes up at the 4th consecutive failure (0, 2, 6, 14 s:
// "down for about 15 seconds"), the stream keeps retrying behind it, and
// the first attempt that opens takes the banner down with no click. The
// banner's button is "retry now". These tests drive the real hook.

// The spec's number, written out here on purpose: the test must fail if the
// constant in `state/stream-health.js` drifts from it.
const BANNER_AFTER_FAILURES = 4;
const DELAYS = [2000, 4000, 8000, 16000, 30000, 30000, 30000, 30000, 30000];
const MAX_DELAY = 30000;

/**
 * Fail the newest EventSource `count` times in a row with the given
 * readyState, advancing the clock through each backoff. Returns nothing;
 * callers assert on `created` and `health.streamDead`.
 */
function failRepeatedly(harness, count, readyState) {
    for (let i = 0; i < count; i++) {
        const es = harness.created[harness.created.length - 1];
        es._fireError(readyState);
        mock.timers.tick(i < DELAYS.length ? DELAYS[i] : MAX_DELAY);
    }
}

test('both hooks share one banner threshold', async () => {
    active = await loadHook();
    assert.equal(active.health.STREAM_BANNER_AFTER_FAILURES, BANNER_AFTER_FAILURES);
});

for (const [shape, readyState] of [['CLOSED', 2], ['CONNECTING', 0]]) {
    test(`the banner goes up at the 4th consecutive ${shape} failure, not before`, async () => {
        mock.timers.enable({ apis: ['setTimeout'] });
        active = await loadHook();
        active.mod.openAgentEventsStream('agent-1');

        // Failures 1 to 3, at 0, 2 and 6 s.
        for (let n = 1; n < BANNER_AFTER_FAILURES; n++) {
            active.created[active.created.length - 1]._fireError(readyState);
            assert.equal(active.health.streamDead.value, false,
                `failure ${n} is too early for the banner`);
            mock.timers.tick(DELAYS[n - 1]);
        }
        assert.equal(active.created.length, BANNER_AFTER_FAILURES,
            'each failure schedules exactly one reopen');

        // Failure 4, at 14 s.
        active.created[active.created.length - 1]._fireError(readyState);
        assert.equal(active.health.streamDead.value, true,
            'failure 4 must raise the banner — if this is false the count is '
            + 'being reset between attempts, or the threshold is still 10');
        assert.equal(active.health.streamStopped.value, false,
            'and it is reported as still retrying, not as stopped');
    });

    test(`${shape} failures keep retrying past 10, every 30 s`, async () => {
        mock.timers.enable({ apis: ['setTimeout'] });
        active = await loadHook();
        active.mod.openAgentEventsStream('agent-1');

        failRepeatedly(active, 10, readyState);
        assert.equal(active.created.length, 11,
            'the 10th failure schedules a reopen like every one before it');

        // And so on: failures 11 to 25 each reopen after exactly 30 s.
        for (let n = 11; n <= 25; n++) {
            const before = active.created.length;
            active.created[before - 1]._fireError(readyState);
            mock.timers.tick(MAX_DELAY - 1);
            assert.equal(active.created.length, before,
                `failure ${n}: no reopen before 30 s`);
            mock.timers.tick(1);
            assert.equal(active.created.length, before + 1,
                `failure ${n}: reopen at 30 s`);
            assert.equal(active.health.streamDead.value, true,
                `failure ${n}: the reopen itself must not take the banner down`);
            mock.timers.tick(600000);
            assert.equal(active.created.length, before + 1,
                `failure ${n}: and only one, however long the wait`);
        }
    });

    test(`${shape} failures back off 2, 4, 8, 16, then 30 s`, async () => {
        // The delays are the observable proof that the count survives a
        // reopen: with the count stuck at 1 every reopen came after 2 s.
        mock.timers.enable({ apis: ['setTimeout'] });
        active = await loadHook();
        active.mod.openAgentEventsStream('agent-1');

        for (let i = 0; i < DELAYS.length; i++) {
            const before = active.created.length;
            active.created[before - 1]._fireError(readyState);
            mock.timers.tick(DELAYS[i] - 1);
            assert.equal(active.created.length, before,
                `attempt ${i + 1}: no reopen before ${DELAYS[i]} ms`);
            mock.timers.tick(1);
            assert.equal(active.created.length, before + 1,
                `attempt ${i + 1}: reopen at ${DELAYS[i]} ms`);
        }
    });
}

test('a background retry that opens takes the banner down with no click', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    active = await loadHook();
    active.mod.openAgentEventsStream('agent-1');

    // Down for a long time: well past the old limit of 10.
    failRepeatedly(active, 14, 2);
    assert.equal(active.health.streamDead.value, true);
    const sources = active.created.length;
    assert.equal(sources, 15, 'every one of the 14 failures was followed by a reopen');

    // The gateway comes back; the reopen that was already scheduled and
    // made by the last tick connects. Nobody called reconnectAllStreams.
    active.created[sources - 1]._fireOpen();
    assert.equal(active.health.streamDead.value, false,
        'an open on a background retry must clear the banner by itself');

    mock.timers.tick(600000);
    assert.equal(active.created.length, sources,
        'and a connected stream schedules nothing further');
});

test('a refused connection is closed so the browser stops retrying it natively', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    active = await loadHook();
    active.mod.openAgentEventsStream('agent-1');

    const es = active.created[0];
    es._fireError(0);
    assert.equal(es.readyState, 2,
        'the hook must close() a source that failed before opening; left '
        + 'CONNECTING, the browser retries it for ever outside the count');
});

test('an open between failures restarts the count', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    active = await loadHook();
    active.mod.openAgentEventsStream('agent-1');

    failRepeatedly(active, BANNER_AFTER_FAILURES - 1, 2);
    assert.equal(active.health.streamDead.value, false);

    // The gateway comes back: this attempt connects.
    active.created[active.created.length - 1]._fireOpen();

    // It then goes away again. The earlier three failures must not count.
    failRepeatedly(active, BANNER_AFTER_FAILURES - 1, 2);
    assert.equal(active.health.streamDead.value, false,
        'three failures after a successful open are still under the threshold');

    active.created[active.created.length - 1]._fireError(2);
    assert.equal(active.health.streamDead.value, true);
});

test('a healthy stream that drops is left to the browser, then counted if that fails', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    active = await loadHook();
    active.mod.openAgentEventsStream('agent-1');

    const es = active.created[0];
    es._fireOpen();
    // Server-side end of a healthy stream: the browser is already
    // reconnecting (CONNECTING) and will replay via Last-Event-ID.
    es._fireError(0);
    assert.equal(es.readyState, 0, 'the hook must not close a stream the browser is reconnecting');
    mock.timers.tick(60000);
    assert.equal(active.created.length, 1, 'and must not open a second one beside it');

    // The browser's reconnect succeeds: still one source, still healthy.
    es._fireOpen();
    assert.equal(active.health.streamDead.value, false);

    // It drops again and this time the browser's reconnect fails too.
    es._fireError(0);
    es._fireError(0);
    assert.equal(es.readyState, 2, 'a failed native reconnect is taken over by the hook');
    mock.timers.tick(2000);
    assert.equal(active.created.length, 2, 'which reopens after the first backoff delay');
});

test('Reconnect retries immediately and resets the backoff', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    active = await loadHook();
    active.mod.openAgentEventsStream('agent-1');

    // Seven failures: the banner is up and the next reopen is 30 s away.
    for (let i = 0; i < 7; i++) {
        active.created[active.created.length - 1]._fireError(2);
        if (i < 6) mock.timers.tick(DELAYS[i]);
    }
    assert.equal(active.health.streamDead.value, true);
    const waiting = active.created.length;
    mock.timers.tick(1000);
    assert.equal(active.created.length, waiting, 'mid-backoff: nothing has reopened yet');

    // Banner click / browser `online` event.
    active.health.reconnectAllStreams();
    assert.equal(active.created.length, waiting + 1,
        'Reconnect opens a new source at once, without waiting out the 30 s');
    assert.equal(active.health.streamDead.value, true,
        'the banner stays up until that source actually opens');

    // The reopen the click superseded must not fire as well.
    mock.timers.tick(MAX_DELAY);
    assert.equal(active.created.length, waiting + 1,
        'one timer at a time: the superseded backoff reopen was cancelled');

    // Still down: the backoff starts again from 2 s, not from 30 s.
    active.created[waiting]._fireError(2);
    mock.timers.tick(1999);
    assert.equal(active.created.length, waiting + 1);
    mock.timers.tick(1);
    assert.equal(active.created.length, waiting + 2,
        'the first retry after Reconnect comes at the first backoff delay');
    assert.equal(active.health.streamDead.value, true,
        'and the banner never flickered off in between');

    // And a successful open clears it.
    active.created[active.created.length - 1]._fireOpen();
    assert.equal(active.health.streamDead.value, false);
});

test('a fresh open after the banner went up starts a fresh count', async () => {
    // Navigation, not a backoff reopen: the operator switches agent while
    // the banner is up. The new stream starts from zero. Every other case
    // here reaches a zero count through an `open` event or the manual
    // reconnect, both of which reset it themselves; this is the only one
    // that depends on `openAgentEventsStream` resetting it for a non-retry
    // open.
    mock.timers.enable({ apis: ['setTimeout'] });
    active = await loadHook();
    active.mod.openAgentEventsStream('agent-1');

    failRepeatedly(active, 6, 2);
    assert.equal(active.health.streamDead.value, true);

    active.mod.openAgentEventsStream('agent-2');
    assert.equal(active.health.streamDead.value, false,
        'a different stream, freshly loaded: it starts with no banner');
    const before = active.created.length;
    active.created[before - 1]._fireError(2);
    assert.equal(active.health.streamDead.value, false,
        'one failure on a freshly opened stream must not raise the banner — '
        + 'if it does, the count from the previous stream was carried over');
    mock.timers.tick(1999);
    assert.equal(active.created.length, before,
        'the first retry of a freshly opened stream waits the first backoff '
        + 'delay — sooner or later than 2 s means the count was carried over');
    mock.timers.tick(1);
    assert.equal(active.created.length, before + 1);
});

// ---------------------------------------------------------------------
// Close, the contract path, and "retry now" on a healthy stream
// (review of PR #227)
// ---------------------------------------------------------------------

test('closeAgentEventsStream takes the banner down and ends the retry loop', async () => {
    // An explicit close (agent switch) means no stream is wanted. Since
    // open no longer goes through the exported close, this is the only
    // place that clears the banner for a stream nobody will reopen: without
    // it the banner would say "Reconnecting…" for ever with nothing
    // retrying.
    mock.timers.enable({ apis: ['setTimeout'] });
    active = await loadHook();
    active.mod.openAgentEventsStream('agent-1');

    for (let n = 1; n <= BANNER_AFTER_FAILURES; n++) {
        active.created[active.created.length - 1]._fireError(2);
        if (n < BANNER_AFTER_FAILURES) mock.timers.tick(DELAYS[n - 1]);
    }
    assert.equal(active.health.streamDead.value, true);
    const sources = active.created.length;

    active.mod.closeAgentEventsStream();
    assert.equal(active.health.streamDead.value, false,
        'closing must clear the banner: nothing is retrying any more');

    mock.timers.tick(600000);
    assert.equal(active.created.length, sources,
        'and the pending reopen was cancelled with it');
    assert.equal(active.health.streamDead.value, false);
});

/** A contract bridge that rejects every frame, as a malformed one would be. */
function rejectEveryFrame() {
    globalThis.__almsContracts = {
        parseSseJsonPayload() { throw new Error('malformed frame'); },
    };
}

test('a malformed frame with no event id stops the stream: stopped, not retrying', async () => {
    // No id means no cursor to resume after, so the hook cannot skip the
    // frame. It closes the stream for good. The banner must say "stopped"
    // and must not promise a reconnect that is not coming.
    mock.timers.enable({ apis: ['setTimeout'] });
    active = await loadHook();
    rejectEveryFrame();
    active.mod.openAgentEventsStream('agent-1');
    const es = active.created[0];
    es._fireOpen();

    es._emit('session_activity_started', {});
    assert.equal(es.readyState, 2, 'the stream is closed');
    assert.equal(active.health.streamDead.value, true);
    assert.equal(active.health.streamStopped.value, true,
        'reported as stopped — if this is false the hook said "reconnecting" '
        + 'about a stream it is not going to reopen');

    mock.timers.tick(600000);
    assert.equal(active.created.length, 1, 'and nothing reopens it');
});

test('a failed reconciliation after a malformed frame stops the stream: stopped, not retrying', async () => {
    // With an id the hook can skip the frame, but only after replacing
    // local state with a fresh snapshot. If that fetch fails it stops.
    mock.timers.enable({ apis: ['setTimeout'] });
    active = await loadHook();
    rejectEveryFrame();
    globalThis.__agentEventsListSessions = async () => { throw new Error('snapshot failed'); };
    active.mod.openAgentEventsStream('agent-1');
    const es = active.created[0];
    es._fireOpen();

    es._emit('session_activity_started', {}, '7');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(es.readyState, 2, 'the stream is closed');
    assert.equal(active.health.streamDead.value, true);
    assert.equal(active.health.streamStopped.value, true,
        'reported as stopped, not as retrying');

    mock.timers.tick(600000);
    assert.equal(active.created.length, 1, 'and nothing reopens it');

    // Reconnect is the way back, and it does reopen a stream the hook closed.
    active.health.reconnectAllStreams();
    assert.equal(active.created.length, 2);
    assert.equal(active.health.streamStopped.value, false);
});

test('"retry now" leaves a connected stream alone', async () => {
    // The button retries both streams. One that is connected has nothing
    // to retry, and reopening it would cost a reconciliation for nothing.
    mock.timers.enable({ apis: ['setTimeout'] });
    active = await loadHook();
    active.mod.openAgentEventsStream('agent-1');
    active.created[0]._fireOpen();

    active.health.reconnectAllStreams();
    assert.equal(active.created.length, 1, 'no second source');
    assert.equal(active.created[0].readyState, 1, 'and the first is still open');

    // Once it drops, the button does act: the browser is reconnecting it
    // (CONNECTING), and "retry now" cuts that short.
    active.created[0]._fireError(0);
    active.health.reconnectAllStreams();
    assert.equal(active.created.length, 2);
});
