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
// We focus the regression test on `use-agent-events.js` because it has
// the smallest dependency surface (only `state/queue.js` and
// `state/stream-health.js`). The same fix shape is applied to
// `use-session-stream.js` but that hook pulls in 50+ collaborator
// modules and is not worth standing up a parallel harness for — the
// 15-case `stream-health.test.mjs` already pins the pub/sub contract
// the session-stream hook depends on, and the timer-cancel behaviour
// is byte-for-byte the same shape (`backoffTimer = setTimeout(...)` /
// `clearTimeout(backoffTimer)` at the same call sites).
//
// The retry-budget cases at the end of this file do have a session-stream
// twin: it lives in `dm-stream-rendering.test.mjs`, which already carries
// a harness that can load that hook under Node.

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
        'export const listSessions = async () => ({ sessions: [] });\n',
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
// Retry budget — round-3 review of PR #225
// ---------------------------------------------------------------------
//
// The stream-dead banner could not be raised by a connection failure:
//
//   a. `openAgentEventsStream` reset `retryCount` on every open, and so
//      did the `closeAgentEventsStream` it calls first. The backoff
//      reopen therefore started each attempt at zero, the count never
//      passed 1, the delay never grew past 2 s, and MAX_RETRIES was
//      unreachable.
//   b. `onerror` acted only on readyState CLOSED. A refused connection
//      reports CONNECTING while the browser retries it natively every
//      few seconds, so the hook never counted it at all.
//
// The budget is MAX_RETRIES (10) consecutive failures, with reopen delays
// of 2, 4, 8, 16 s and then 30 s. These tests drive the real hook.

const MAX_RETRIES = 10;
const DELAYS = [2000, 4000, 8000, 16000, 30000, 30000, 30000, 30000, 30000];

/**
 * Fail the newest EventSource `count` times in a row with the given
 * readyState, advancing the clock through each backoff. Returns nothing;
 * callers assert on `created` and `health.streamDead`.
 */
function failRepeatedly(harness, count, readyState) {
    for (let i = 0; i < count; i++) {
        const es = harness.created[harness.created.length - 1];
        es._fireError(readyState);
        if (i < DELAYS.length) mock.timers.tick(DELAYS[i]);
    }
}

for (const [shape, readyState] of [['CLOSED', 2], ['CONNECTING', 0]]) {
    test(`${MAX_RETRIES} consecutive ${shape} failures mark the stream dead`, async () => {
        mock.timers.enable({ apis: ['setTimeout'] });
        active = await loadHook();
        active.mod.openAgentEventsStream('agent-1');

        failRepeatedly(active, MAX_RETRIES - 1, readyState);
        assert.equal(active.health.streamDead.value, false,
            'one failure short of the budget is not dead yet');
        assert.equal(active.created.length, MAX_RETRIES,
            'each failure before the last schedules exactly one reopen');

        active.created[active.created.length - 1]._fireError(readyState);
        assert.equal(active.health.streamDead.value, true,
            `failure ${MAX_RETRIES} must mark the stream dead — if this is `
            + 'false the retry count is being reset between attempts');

        mock.timers.tick(600000);
        assert.equal(active.created.length, MAX_RETRIES,
            'a dead stream stops retrying until someone reconnects it');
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

test('a refused connection is closed so the browser stops retrying it natively', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    active = await loadHook();
    active.mod.openAgentEventsStream('agent-1');

    const es = active.created[0];
    es._fireError(0);
    assert.equal(es.readyState, 2,
        'the hook must close() a source that failed before opening; left '
        + 'CONNECTING, the browser retries it for ever outside the budget');
});

test('an open between failures restarts the budget', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    active = await loadHook();
    active.mod.openAgentEventsStream('agent-1');

    failRepeatedly(active, MAX_RETRIES - 1, 2);
    assert.equal(active.health.streamDead.value, false);

    // The gateway comes back: this attempt connects.
    active.created[active.created.length - 1]._fireOpen();

    // It then goes away again. The earlier nine failures must not count.
    failRepeatedly(active, MAX_RETRIES - 1, 2);
    assert.equal(active.health.streamDead.value, false,
        'nine failures after a successful open are still within the budget');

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

test('a manual reconnect after the stream died starts a fresh budget', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    active = await loadHook();
    active.mod.openAgentEventsStream('agent-1');

    failRepeatedly(active, MAX_RETRIES, 2);
    assert.equal(active.health.streamDead.value, true);

    // Banner click / browser `online` event.
    active.health.reconnectAllStreams();
    const reopened = active.created.length;
    assert.equal(reopened, MAX_RETRIES + 1, 'reconnect opens a new source');

    // Still down: it takes the whole budget again to die, not one failure.
    active.created[reopened - 1]._fireError(2);
    assert.equal(active.health.streamDead.value, false,
        'one failure after a manual reconnect must not re-raise the banner');
    mock.timers.tick(2000);
    assert.equal(active.created.length, reopened + 1,
        'and the first retry after it comes at the first backoff delay');

    // And a successful open clears the dead state for good.
    active.created[active.created.length - 1]._fireOpen();
    assert.equal(active.health.streamDead.value, false);
});

test('a fresh open after the stream died starts a fresh budget', async () => {
    // Navigation, not a backoff reopen: the operator switches agent while
    // the banner is up. The new stream gets the whole budget. Every other
    // case here reaches a zero count through an `open` event or the manual
    // reconnect, both of which reset it themselves; this is the only one
    // that depends on `openAgentEventsStream` resetting it for a non-retry
    // open.
    mock.timers.enable({ apis: ['setTimeout'] });
    active = await loadHook();
    active.mod.openAgentEventsStream('agent-1');

    failRepeatedly(active, MAX_RETRIES, 2);
    assert.equal(active.health.streamDead.value, true);

    active.mod.openAgentEventsStream('agent-2');
    active.created[active.created.length - 1]._fireError(2);
    assert.equal(active.health.streamDead.value, false,
        'one failure on a freshly opened stream must not mark it dead — if '
        + 'it does, the count from the previous stream was carried over');
    const before = active.created.length;
    mock.timers.tick(2000);
    assert.equal(active.created.length, before + 1,
        'and its first retry comes at the first backoff delay');
});
