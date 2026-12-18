// Node-side tests for the DM-rendering fixes in `static/ui/hooks/use-session-stream.js`
// (issue #1154, frontend slice B8 / B9-live / B10).
//
// `use-session-stream.js` is a browser ES module with 16 imports (deps.js,
// many state signal modules) plus runtime reliance on `EventSource`,
// `localStorage`, and `requestAnimationFrame`. None of that is reachable from
// Node. Mirroring the loader pattern used by `history.test.mjs`, this test
// reads the module source as text, rewrites its top-level imports with a
// single self-contained stub block (a tiny signal implementation + minimal
// function stubs), installs fake browser globals, and then loads the rewritten
// module via dynamic import(). We then drive the real exported
// `openSessionStream` through a fake EventSource so the actual event handlers
// run against our stub signals.
//
// Pinned regression targets (all #1154):
//   B8  — DM thinking/reasoning deltas must bucket by the event's own
//         `run_id`, not the mutable `activeRunId`, so two overlapping DM runs
//         can't cross-contaminate each other's collapsible.
//   B9  — the live `tool_start` DM gate must not depend on `activeSession`
//         resolution timing: a tool whose run already owns a `dm_reasoning`
//         block must group into it even when activeSession hasn't resolved.
//   B10 — duplicate `dm_conversation_ended` events must render ONE banner.
//
// This file has since become the home of every test that needs the real
// `use-session-stream.js` loaded under Node, because the harness below is the
// only one that can do it. Besides the DM-rendering cases it also holds the
// `summary_status` cases, the contract-reconciliation cases, the #1166
// reasoning-label cases, and the session stream's failure-count cases. The
// last are at the end of the file, under "Failure count of the session
// stream"; their agent-events twins are in `agent-events-timer.test.mjs`.

import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import url from 'node:url';

const __filename = url.fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const STREAM_JS_PATH = path.resolve(
    __dirname,
    '../../static/ui/hooks/use-session-stream.js'
);

// The banner threshold the hook imports from `state/stream-health.js`. The
// stub block below replaces that import, so the real value is read out of
// the real file: a stub with its own copy of the number would let the hook
// and the module drift apart unnoticed.
const STREAM_BANNER_AFTER_FAILURES = Number(
    /^export const STREAM_BANNER_AFTER_FAILURES = (\d+);$/m.exec(
        fs.readFileSync(path.resolve(__dirname, '../../static/ui/state/stream-health.js'), 'utf8'),
    )?.[1],
);

// ---------------------------------------------------------------------------
// Stub block injected in place of the module's 16 top-level imports.
// A minimal synchronous signal (no batching needed — `batch(fn)` just runs
// `fn()`), the chat-action writers, and inert stubs for everything the
// handlers touch but we don't assert on.
// ---------------------------------------------------------------------------
const STUB_PRELUDE = `
function signal(initial) {
    return { value: initial };
}
function batch(fn) { return fn(); }

// chat state
const chatMessages = signal([]);
let __msgSeq = 0;
function nextMsgId() { return 'msg-' + (++__msgSeq); }

// chat-action writers (mirror state/chat-actions.js exactly)
function appendMessage(...msgs) {
    chatMessages.value = [...chatMessages.value, ...msgs];
}
function updateMessage(predicate, updater) {
    const msgs = chatMessages.value;
    const idx = msgs.findLastIndex(predicate);
    if (idx < 0) return false;
    const copy = [...msgs];
    copy[idx] = updater(copy[idx]);
    chatMessages.value = copy;
    return true;
}
function filterMessages(predicate) {
    const msgs = chatMessages.value;
    const filtered = msgs.filter(predicate);
    if (filtered.length !== msgs.length) chatMessages.value = filtered;
}
function transformMessages(fn) { chatMessages.value = fn(chatMessages.value); }

// runs state
const activeRunId = signal(null);
function bumpRunListGeneration() {}
const runEntities = new Map();
function syncActiveRun() {
    const newestFirst = [...runEntities.values()].reverse();
    activeRunId.value = newestFirst.find(run => run.status === 'running')?.run_id
        || newestFirst.find(run => run.status === 'queued')?.run_id
        || null;
}
function upsertRun(run) {
    runEntities.set(run.run_id, { ...(runEntities.get(run.run_id) || {}), ...run });
    syncActiveRun();
}
function setRunStatus(runId, status) {
    upsertRun({ run_id: runId, status });
}
function resetRunState() {
    runEntities.clear();
    activeRunId.value = null;
}

// subagents (inert)
function trackSubagentStart() {}
function trackSubagentEnd() {}
function trackSubagentActivity() {}
function findSubagentByToolInvocationId() { return null; }
function findSubagentBySessionId() { return null; }
function setSubagentSessionId() {}
const activeSubagents = signal({});

// agent-status (inert beyond what handlers call)
const agentPhase = signal({ phase: null, detail: null });
function setAgentPhase() {}
// Observable so tests can assert the phase-clear runs even when the live
// dm_ended banner is suppressed (#1215/#1218).
const clearAgentPhaseCalls = signal(0);
function clearAgentPhase() { clearAgentPhaseCalls.value++; }
function setDmContext() {}
function revertPhase() {}
const dmPeer = signal(null);

// queue
const messageQueue = signal([]);

// sessions — the signals B8/B9/B10 read
const activeSessionId = signal(null);
const activeSession = signal(null);
const dmParticipants = signal([]);

// agents
const activeAgent = signal(null);

// misc inert helpers
function normalizeApproval(d) { return { approvalId: d.approval_id, tool: d.tool, params: d.params, runId: d.run_id }; }
let selectGeneration = 0;
function confirmOptimisticMessage() {}
function rollbackOptimisticMessage() {}
function saveQueue() {}
const DM_END_REASON_LABELS = { ignored: 'no further replies', depth_exceeded: 'message limit reached', user_cancelled: 'cancelled by user', errored: 'run failed' };
// stream-health: record the calls so the failure-count tests at the end of
// this file can see when the hook raises and clears the banner, and which
// of the two reports it used: "stopped" is markStreamDead (not retrying),
// the other is markStreamReconnecting (retrying in the background).
const STREAM_BANNER_AFTER_FAILURES = ${STREAM_BANNER_AFTER_FAILURES};
const streamHealth = { dead: false, stopped: false, reconnect: null };
function markStreamDead() { streamHealth.dead = true; streamHealth.stopped = true; }
function markStreamReconnecting() { streamHealth.dead = true; streamHealth.stopped = false; }
function clearStreamDead() { streamHealth.dead = false; streamHealth.stopped = false; }
function registerSessionReconnect(fn) { streamHealth.reconnect = fn; }
const __sealedSets = new Map();
function setSealedReasoningRunIds(id, set) { __sealedSets.set(id, set); }
function getSealedReasoningRunIds(id) { return __sealedSets.get(id) || null; }
function clearSealedReasoningRunIds(id) { __sealedSets.delete(id); }

// summary-status (mirrors state/summary-status.js's two writers the hook calls)
const summaryFailure = signal(null);
function applySummaryStatus(d) {
    summaryFailure.value = d.failure ? { sessionId: d.session_id, ...d.failure } : null;
}
function clearSummaryFailure() { summaryFailure.value = null; }

// Test hooks — exported so the harness can reach the live signals.
export const __test = { signal, chatMessages, activeRunId, activeSession, activeSessionId, dmParticipants, activeAgent, dmPeer, clearAgentPhaseCalls, resetRunState, runEntities, summaryFailure, streamHealth };
`;

/**
 * Load `use-session-stream.js` under Node with all 16 imports replaced by the
 * stub prelude above. Returns the live module namespace plus the `__test`
 * handle exposing the stub signals.
 */
async function loadStreamModule() {
    let src = fs.readFileSync(STREAM_JS_PATH, 'utf8');

    // Strip every top-level import (single-line and multi-line block forms).
    // Multi-line: `import {\n ... \n} from '...';`
    src = src.replace(/^import\s+\{[\s\S]*?\}\s+from\s+['"][^'"]+['"];?\s*$/gm, '');
    // Single-line default/namespace imports (none expected, but be safe).
    src = src.replace(/^import\s+[^{][^;]*?from\s+['"][^'"]+['"];?\s*$/gm, '');

    // Sanity: the import surface must be gone, or the handlers would throw on
    // an undefined reference and the test would mislead. Fail loudly instead.
    if (/^\s*import\s/m.test(src)) {
        throw new Error(
            'use-session-stream.js: a top-level import survived the rewrite — '
            + 'update dm-stream-rendering.test.mjs if the import shape changed.'
        );
    }

    const stubbed = STUB_PRELUDE + '\n' + src;

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alms-stream-test-'));
    const tmpFile = path.join(tmpDir, 'stream.mjs');
    fs.writeFileSync(tmpFile, stubbed, 'utf8');
    return await import(url.pathToFileURL(tmpFile).href);
}

// ---------------------------------------------------------------------------
// Fake browser globals.
// ---------------------------------------------------------------------------

/** Minimal EventSource that records listeners and lets tests fire events. */
class FakeEventSource {
    constructor(url) {
        this.url = url;
        this.readyState = 1;
        this._listeners = new Map();
        this.onerror = null;
        FakeEventSource.last = this;
        FakeEventSource.count = (FakeEventSource.count || 0) + 1;
    }
    /** Fire `onerror` the way a browser does, with the given readyState. */
    fail(readyState = 2) {
        this.readyState = readyState;
        if (this.onerror) this.onerror({});
    }
    /** Fire the `open` event: the connection is established. */
    open() {
        this.readyState = 1;
        for (const fn of this._listeners.get('open') || []) fn({});
    }
    addEventListener(type, fn) {
        if (!this._listeners.has(type)) this._listeners.set(type, []);
        this._listeners.get(type).push(fn);
    }
    close() { this.readyState = 2; }
    /** Dispatch an SSE event to all registered handlers. */
    emit(type, data, lastEventId) {
        const evt = {
            data: typeof data === 'string' ? data : JSON.stringify(data),
            lastEventId: lastEventId != null ? String(lastEventId) : 'ephemeral-1',
        };
        for (const fn of this._listeners.get(type) || []) fn(evt);
    }
}
FakeEventSource.CLOSED = 2;
FakeEventSource.OPEN = 1;

globalThis.EventSource = FakeEventSource;
globalThis.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
globalThis.__almsContracts = {
    parseSseJsonPayload(_type, raw) {
        return JSON.parse(raw);
    },
};
globalThis.requestAnimationFrame = (fn) => { fn(); return 1; };
globalThis.cancelAnimationFrame = () => {};

const mod = await loadStreamModule();
const T = mod.__test;

/** Open a stream and return the FakeEventSource it created. */
function openStream(sessionId) {
    mod.openSessionStream(sessionId);
    return FakeEventSource.last;
}

/**
 * Simulate a same-session EventSource reconnect: `openSessionStream` is called
 * again for the SAME session id WITHOUT a fresh `sealedReasoningRunIds` set —
 * exactly what the auto-backoff `onerror` reopen and the manual
 * `reconnectSessionStream` paths do (`{ lastEventId }` only). The module's
 * internal `closeSessionStream()` clears the per-run buffers; the reconnect
 * carry-over must preserve any not-yet-promoted pending DM reply text. Returns
 * the new FakeEventSource so the caller drives post-reconnect events on it.
 *
 * NOTE: `chatMessages` / `activeSession` are NOT reset here — they survive a
 * reconnect in production (history stays rendered, session metadata stays
 * resolved), so leaving the stub signals intact mirrors the real reconnect.
 */
function reconnectStream(sessionId) {
    mod.openSessionStream(sessionId);
    return FakeEventSource.last;
}

/** Reset all stub signals between tests. */
function reset() {
    globalThis.__almsContracts = {
        parseSseJsonPayload(_type, raw) {
            return JSON.parse(raw);
        },
    };
    T.chatMessages.value = [];
    T.resetRunState();
    T.activeSession.value = null;
    T.dmParticipants.value = [];
    T.activeAgent.value = null;
    T.dmPeer.value = null;
    T.clearAgentPhaseCalls.value = 0;
    mod.dmThinkingBuffers.value = new Map();
    // Fully tear down any open stream so module-private per-run state does not
    // leak between tests. `closeSessionStream` clears `dmPendingReplyBuffers`
    // AND nulls the module-scope `activeStreamSessionId`. The latter matters
    // since the #1157 reconnect carry-over recovers `dmPendingReplyBuffers`
    // BEFORE the internal close whenever the next open is for the SAME session
    // id — without this teardown, a test that left pending text under a session
    // id reused by the next test would have that stale text carried into the
    // next test (the carry-over firing on what looks like a same-session
    // reconnect). Nulling `activeStreamSessionId` here makes every subsequent
    // `openStream(...)` look like a session SWITCH (no carry), modelling the
    // fresh-page-load isolation each test assumes.
    mod.closeSessionStream();
}

// ---------------------------------------------------------------------------
// B8: thinking/reasoning deltas bucket by the event's own run_id.
//
// #1157/#1162 changed the contract for visible `token_delta`: in a DM it is
// the implicit reply (delivered as the `dm_message` bubble), NOT collapsible
// reasoning, so it no longer lands in `dmThinkingBuffers`. `reasoning_delta`
// (genuine extended thinking) keeps its B8 run_id bucketing — that is the
// canonical collapsible content and what the reload path persists. The
// token_delta B8 invariant is preserved structurally: reply text from two
// overlapping runs can no longer cross-contaminate a collapsible because it
// never enters one (see the #1157 block below for the observable assertion).
// ---------------------------------------------------------------------------

test('#1154 B8: reasoning_delta buckets by event run_id', () => {
    reset();
    T.activeSession.value = { session_type: 'dm' };
    const es = openStream('sess-1');

    T.activeRunId.value = 'run-2';
    es.emit('reasoning_delta', { run_id: 'run-1', text: 'reasoning A' });
    es.emit('reasoning_delta', { run_id: 'run-2', text: 'reasoning B' });

    const buffers = mod.dmThinkingBuffers.value;
    assert.equal(buffers.get('run-1'), 'reasoning A');
    assert.equal(buffers.get('run-2'), 'reasoning B');
});

// ---------------------------------------------------------------------------
// B9 (live): tool_start groups into a dm_reasoning block even when
// activeSession has NOT resolved yet, as long as the run already owns a block.
// ---------------------------------------------------------------------------

test('#1154 B9: tool_start groups into the run block when activeSession is unresolved', () => {
    reset();
    // Simulate the attach/reconnect race: activeSession is still null...
    T.activeSession.value = null;
    // ...but a dm_reasoning block for run-X already exists (created earlier
    // by run_created/run_started before the reconnect, or replayed first).
    T.chatMessages.value = [{
        id: 'b1', type: 'dm_reasoning', runId: 'run-X',
        agentName: 'iris', thinkingText: '', tools: [], status: 'running', isLive: true,
    }];
    const es = openStream('sess-1');

    es.emit('tool_start', { run_id: 'run-X', tool: 'fs_read', params: { path: 'a' }, tool_invocation_id: 'inv-1' });

    const msgs = T.chatMessages.value;
    // No standalone tool row should have been appended.
    const standalone = msgs.filter(m => m.type === 'tool');
    assert.equal(standalone.length, 0, 'tool must NOT leak out as a standalone row during the race');
    const block = msgs.find(m => m.type === 'dm_reasoning' && m.runId === 'run-X');
    assert.ok(block, 'block still present');
    assert.equal(block.tools.length, 1, 'tool grouped into the run block');
    assert.equal(block.tools[0].tool, 'fs_read');
});

test('#1154 B9: non-DM tool_start with no matching block still renders standalone', () => {
    reset();
    // Genuine non-DM session, no dm_reasoning blocks anywhere.
    T.activeSession.value = { session_type: 'chat' };
    const es = openStream('sess-1');

    es.emit('tool_start', { run_id: 'run-Y', tool: 'shell', params: { command: 'ls' }, tool_invocation_id: 'inv-2' });

    const msgs = T.chatMessages.value;
    const standalone = msgs.filter(m => m.type === 'tool');
    assert.equal(standalone.length, 1, 'non-DM tool renders as a standalone row (unchanged)');
    assert.equal(msgs.some(m => m.type === 'dm_reasoning'), false, 'no DM block fabricated on a chat session');
});

test('#1154 B9: tool_end flips the grouped tool to done when activeSession is unresolved (S5)', () => {
    reset();
    // Same attach/reconnect race as the tool_start case: activeSession null,
    // but a dm_reasoning block for run-X already exists.
    T.activeSession.value = null;
    T.chatMessages.value = [{
        id: 'b1', type: 'dm_reasoning', runId: 'run-X',
        agentName: 'iris', thinkingText: '', tools: [], status: 'running', isLive: true,
    }];
    const es = openStream('sess-1');

    es.emit('tool_start', { run_id: 'run-X', tool: 'fs_read', params: { path: 'a' }, tool_invocation_id: 'inv-1' });
    es.emit('tool_end', { run_id: 'run-X', ok: true, result: { ok: true }, tool_invocation_id: 'inv-1' });

    const msgs = T.chatMessages.value;
    // No standalone tool row may have leaked out on either tool_start OR tool_end.
    const standalone = msgs.filter(m => m.type === 'tool');
    assert.equal(standalone.length, 0,
        'tool_end must NOT spawn a standalone row when the tool lives inside the DM block');
    const block = msgs.find(m => m.type === 'dm_reasoning' && m.runId === 'run-X');
    assert.ok(block, 'block still present');
    assert.equal(block.tools.length, 1, 'tool stays grouped in the run block');
    assert.equal(block.tools[0].status, 'done',
        'tool_end must flip the grouped tool to done via the run_id-aware DM gate');
});

// ---------------------------------------------------------------------------
// B10: duplicate dm_conversation_ended events render ONE banner.
// ---------------------------------------------------------------------------

test('#1154 B10: duplicate dm_conversation_ended (same context_id) yields one banner', () => {
    reset();
    T.activeSession.value = { session_type: 'dm' };
    const es = openStream('sess-1');

    const payload = { peer: 'bob', reason: 'depth_exceeded', context_id: 'dm:alice:bob' };
    es.emit('dm_conversation_ended', payload);
    es.emit('dm_conversation_ended', payload); // intentional backend duplicate

    const banners = T.chatMessages.value.filter(m => m.type === 'dm_ended');
    assert.equal(banners.length, 1, 'a single conversation-end must render exactly one banner');
    assert.equal(banners[0].peer, 'bob');
    assert.equal(banners[0].contextId, 'dm:alice:bob');
});

test('#1154 B10: dedupes on peer+reason when context_id is absent (legacy backend)', () => {
    reset();
    T.activeSession.value = { session_type: 'dm' };
    const es = openStream('sess-1');

    es.emit('dm_conversation_ended', { peer: 'bob', reason: 'ignored' });
    es.emit('dm_conversation_ended', { peer: 'bob', reason: 'ignored' });

    const banners = T.chatMessages.value.filter(m => m.type === 'dm_ended');
    assert.equal(banners.length, 1, 'legacy events without context_id still dedupe on peer+reason');
});

test('#1154 B10: a second conversation with IDENTICAL context_id/peer/reason still renders its own banner (positional dedupe)', () => {
    reset();
    T.activeSession.value = { session_type: 'dm' };
    const es = openStream('sess-1');

    // `context_id` is PAIR-stable ("dm:<a>:<b>"), NOT per-conversation: a
    // persistent DM session holds many lifecycles, all carrying the same
    // context_id, peer, and (from a tiny label set) reason. The dedupe is
    // positional — it must only suppress a banner that is the TRAILING state
    // with no DM activity between it and the prior end. Here a brand-new DM
    // run (`run_created` inserts a live `dm_reasoning` block — exactly what
    // begins a new conversation on the wire) sits between the two ends, so
    // the second end is legitimate and MUST render.
    const payload = { peer: 'bob', reason: 'depth_exceeded', context_id: 'dm:alice:bob' };
    es.emit('dm_conversation_ended', payload);           // first conversation ends
    es.emit('run_created', { run_id: 'run-2', source: 'peer:bob' }); // NEW conversation begins
    es.emit('dm_conversation_ended', payload);           // second, genuinely separate end

    const msgs = T.chatMessages.value;
    assert.ok(
        msgs.some(m => m.type === 'dm_reasoning' && m.runId === 'run-2'),
        'the intervening run_created must have inserted a dm_reasoning block',
    );
    const banners = msgs.filter(m => m.type === 'dm_ended');
    assert.equal(banners.length, 2,
        'a real second end after intervening DM activity must render its own banner '
        + 'even though context_id/peer/reason are identical to the first');
});

test('#1154 B10: a genuinely different conversation (different peer) still renders its own banner', () => {
    reset();
    T.activeSession.value = { session_type: 'dm' };
    const es = openStream('sess-1');

    es.emit('dm_conversation_ended', { peer: 'bob', reason: 'depth_exceeded', context_id: 'dm:alice:bob' });
    es.emit('dm_conversation_ended', { peer: 'carol', reason: 'ignored', context_id: 'dm:alice:carol' });

    const banners = T.chatMessages.value.filter(m => m.type === 'dm_ended');
    assert.equal(banners.length, 2, 'distinct conversations must each render a banner');
});

// ---------------------------------------------------------------------------
// #1258: an interrupted DM end starts no notification run, so the banner is
// the only live surface that can say WHY the conversation stopped. The
// backend sends that text as `detail`; the handler must carry it onto the
// banner entry, and must not invent one when the end has no failure text.
// ---------------------------------------------------------------------------

test('#1258: an errored end carries its failure text onto the banner', () => {
    reset();
    T.activeSession.value = { session_type: 'dm' };
    const es = openStream('sess-1');

    es.emit('dm_conversation_ended', {
        peer: 'scout',
        reason: 'errored',
        context_id: 'dm:bimbam:scout',
        detail: 'LLM rate limit exceeded',
    });

    const banners = T.chatMessages.value.filter(m => m.type === 'dm_ended');
    assert.equal(banners.length, 1);
    assert.equal(banners[0].detail, 'LLM rate limit exceeded',
        'without a notification run to narrate it, the banner is where the operator reads why');
});

test('#1258: an end with no failure text leaves detail unset', () => {
    reset();
    T.activeSession.value = { session_type: 'dm' };
    const es = openStream('sess-1');

    es.emit('dm_conversation_ended', { peer: 'scout', reason: 'ignored', context_id: 'dm:bimbam:scout' });

    const banners = T.chatMessages.value.filter(m => m.type === 'dm_ended');
    assert.equal(banners.length, 1);
    assert.equal(banners[0].detail, null,
        'a concluded end has no failure text — the banner must stay as it was');
});

// ---------------------------------------------------------------------------
// #1215/#1218: suppress_banner decouples the live banner from the phase-clear.
// The web-chat forward sets it when the DM-end notification RUN is itself the
// visible notification in that chat; the frontend must then clear the phase
// but render NO banner (the live half of "initiator gets both"). DM-session
// emissions never set the flag, so their banner still renders.
// ---------------------------------------------------------------------------

test('#1215/#1218: suppress_banner=true clears the phase but renders NO live banner', () => {
    reset();
    T.activeSession.value = { session_type: 'web' };
    const es = openStream('sess-1');

    es.emit('dm_conversation_ended', {
        peer: 'bob', reason: 'ignored', context_id: 'dm:alice:bob', suppress_banner: true,
    });

    const banners = T.chatMessages.value.filter(m => m.type === 'dm_ended');
    assert.equal(banners.length, 0,
        'suppress_banner=true must NOT append a live dm_ended banner (the run is the notification)');
    assert.ok(T.clearAgentPhaseCalls.value >= 1,
        'the phase must STILL clear when the banner is suppressed');
});

test('#1215/#1218: a DM-session emission (no suppress_banner) still renders the banner and clears', () => {
    reset();
    T.activeSession.value = { session_type: 'dm' };
    const es = openStream('sess-1');

    es.emit('dm_conversation_ended', {
        peer: 'bob', reason: 'ignored', context_id: 'dm:alice:bob',
    });

    const banners = T.chatMessages.value.filter(m => m.type === 'dm_ended');
    assert.equal(banners.length, 1,
        'without suppress_banner the DM-session-view banner must still render');
    assert.ok(T.clearAgentPhaseCalls.value >= 1, 'phase clears as before');
});

// ---------------------------------------------------------------------------
// C1 (Tim re-review of #1155): the positional dedupe activity-break must stop
// on EVERY real chatMessages entry type, not just `dm_reasoning`. A delivered
// peer DM message is stored as `type: 'agent'` (both the live `dm_message`
// handler and the history.js reload mapper), and a queued response run inserts
// only a `type: 'thinking'` indicator (the live `dm_reasoning` block is
// deferred to `run_started`). Breaking only on `dm_reasoning` left those
// entries invisible to the scan, so a legitimate second end after them was
// wrongly suppressed by the pair-stable context_id arm.
//
// Pre-fix (HEAD 49edbb5) this asserts ONE banner and FAILS; post-fix it
// asserts TWO and passes.
// ---------------------------------------------------------------------------

test('#1155 C1: legitimate second end is NOT suppressed by an intervening dm_message + queued-run thinking indicator', () => {
    reset();
    T.activeSession.value = { session_type: 'dm' };
    const es = openStream('sess-1');

    const payload = { peer: 'bob', reason: 'depth_exceeded', context_id: 'dm:alice:bob' };

    // 1. First conversation ends → banner #1.
    es.emit('dm_conversation_ended', payload);

    // 2. The peer sends a NEW message → stored as type 'agent' (NOT
    //    'dm_message'). The old break check ignored this entirely.
    es.emit('dm_message', { message: 'hey again', from_agent: 'bob', from_agent_id: 'agent-bob' });

    // 3. The response run is QUEUED behind another run, so run_created appends
    //    only a `type: 'thinking'` indicator — the real dm_reasoning block is
    //    deferred to run_started. The old break check ignored this too.
    es.emit('run_created', { run_id: 'run-2', source: 'peer:bob', queued_behind: 1 });

    // 4. The operator clicks Stop → a legitimate user_cancelled end fires.
    es.emit('dm_conversation_ended', { peer: 'bob', reason: 'user_cancelled', context_id: 'dm:alice:bob' });

    const msgs = T.chatMessages.value;
    // Confirm the intervening activity is the kind the OLD break check missed:
    // an 'agent' DM message and a 'thinking' queued indicator, with NO
    // dm_reasoning block between the two ends.
    assert.ok(
        msgs.some(m => m.type === 'agent' && m.fromAgent === 'bob'),
        'the peer dm_message must be stored as a type "agent" entry',
    );
    assert.ok(
        msgs.some(m => m.type === 'thinking' && m.runId === 'run-2'),
        'the queued response run must insert a type "thinking" indicator (no dm_reasoning block)',
    );
    assert.equal(
        msgs.some(m => m.type === 'dm_reasoning'), false,
        'a queued run must NOT have inserted a dm_reasoning block — that arm is deferred to run_started',
    );

    const banners = msgs.filter(m => m.type === 'dm_ended');
    assert.equal(banners.length, 2,
        'the second, legitimate end after a peer message + queued-run thinking indicator '
        + 'must render its own banner and NOT be suppressed by the pair-stable context_id');
    assert.equal(banners[1].reason, 'cancelled by user',
        'the second banner carries the distinct user_cancelled reason label');
});

// ---------------------------------------------------------------------------
// #1157 / #1162: the implicit-reply live-render path.
//
// Under implicit DM replies (#1156) the agent's final assistant text IS the
// reply: it streams as visible `token_delta` and is delivered to the peer as
// the `dm_message` bubble. The runtime does NOT persist that text as a
// reasoning row (`finish_run` persists only the distinct extended-thinking
// trace), so on reload the collapsible holds reasoning only and the reply is
// the bubble. The live path used to also paint every DM `token_delta` into the
// reasoning collapsible (`dmThinkingBuffers`), so the reply rendered twice
// live — surfacing as a double (#1157), a wrong-agent attribution before
// participants resolved (#1162 sym-1), and a partial-then-full mid-stream
// (#1162 sym-2). The fix routes visible reply text through a separate pending
// buffer that the collapsible never reads; a tool boundary promotes pre-tool
// "thinking out loud" into the collapsible (matching the reload persistence),
// and run end discards the trailing reply text.
//
// These tests drive the real handlers through the live SSE sequence and assert
// the OBSERVABLE outcome (the sealed `dm_reasoning` block + the `dm_message`
// bubble) rather than the private pending buffer.
// ---------------------------------------------------------------------------

/** All `dm_message`/agent bubbles carrying the given text, in order. */
function bubblesWithText(text) {
    return T.chatMessages.value.filter(
        m => m.type === 'agent' && (m.text || '') === text,
    );
}

/** The single live-or-sealed dm_reasoning block for a run (or undefined). */
function reasoningBlock(runId) {
    return T.chatMessages.value.find(
        m => m.type === 'dm_reasoning' && m.runId === runId,
    );
}

test('#1157: an implicit DM reply renders ONCE (bubble) — never in the collapsible', () => {
    reset();
    T.activeSession.value = { session_type: 'dm', participants: ['alice', 'bob'] };
    T.dmParticipants.value = ['alice', 'bob'];
    T.activeAgent.value = { name: 'alice' };
    const es = openStream('dm-sess');

    // Alice's outgoing message, then Bob's peer-triggered run.
    es.emit('dm_message', { message: 'hi bob', from_agent: 'alice', from_agent_id: 'a' });
    es.emit('run_created', { run_id: 'R', source: 'peer:alice' });
    // Bob's reply streams as visible token_delta (implicit reply, no send_message).
    es.emit('token_delta', { run_id: 'R', delta: 'Hello ' });
    es.emit('token_delta', { run_id: 'R', delta: 'Alice!' });
    es.emit('run_finished', { run_id: 'R' });
    // The completion gate delivers the same text as the bubble.
    es.emit('dm_message', { message: 'Hello Alice!', from_agent: 'bob', from_agent_id: 'b' });

    // The reply text appears exactly once, as Bob's bubble.
    const replies = bubblesWithText('Hello Alice!');
    assert.equal(replies.length, 1, 'the reply must render exactly once');
    assert.equal(replies[0].fromAgent, 'bob', 'the single copy is attributed to Bob');

    // The sealed reasoning block must NOT contain the reply text.
    const block = reasoningBlock('R');
    assert.ok(block, 'a dm_reasoning block exists for the run');
    assert.equal(block.thinkingText, '',
        'the collapsible must hold no reply text (it was the bubble, not reasoning)');
    assert.equal(block.isLive, false, 'the block is sealed on run end');
});

test('#1157: while the reply is still streaming, the collapsible stays empty (no partial leak)', () => {
    reset();
    T.activeSession.value = { session_type: 'dm', participants: ['alice', 'bob'] };
    T.dmParticipants.value = ['alice', 'bob'];
    T.activeAgent.value = { name: 'alice' };
    const es = openStream('dm-sess');

    es.emit('run_created', { run_id: 'R', source: 'peer:alice' });
    es.emit('token_delta', { run_id: 'R', delta: 'Partial repl' });

    // #1162 sym-2: the live collapsible must not show the partial reply.
    const block = reasoningBlock('R');
    assert.ok(block && block.isLive, 'a live reasoning block exists mid-stream');
    const liveThinking = mod.dmThinkingBuffers.value.get('R') || '';
    assert.equal(liveThinking, '',
        'mid-stream the reasoning buffer must be empty — the reply is not reasoning');
});

test('#1162 sym-1: a peer-triggered run is never attributed to the sender when participants are unresolved', () => {
    reset();
    // The SSE stream delivers run_created BEFORE loadSession populates the
    // session participants (the documented attach race).
    T.activeSession.value = { session_type: 'dm', participants: ['alice', 'bob'] };
    T.dmParticipants.value = []; // unresolved
    T.activeAgent.value = { name: 'alice' }; // UI dropdown on the sender
    const es = openStream('dm-sess');

    es.emit('run_created', { run_id: 'R', source: 'peer:alice' });

    const block = reasoningBlock('R');
    assert.ok(block, 'a reasoning block exists for the run');
    // Pre-fix this was 'alice' (the sender) via the activeAgent fallback.
    assert.notEqual(block.agentName, 'alice',
        'the block must NOT be attributed to the sender (alice)');
    assert.equal(block.agentName, null,
        'with participants unresolved the block uses the neutral label, not a wrong name');
});

test('#1162 sym-1: once participants are resolved, a peer-triggered run is attributed to the replier', () => {
    reset();
    T.activeSession.value = { session_type: 'dm', participants: ['alice', 'bob'] };
    T.dmParticipants.value = ['alice', 'bob']; // resolved
    T.activeAgent.value = { name: 'alice' };
    const es = openStream('dm-sess');

    es.emit('run_created', { run_id: 'R', source: 'peer:alice' });

    const block = reasoningBlock('R');
    assert.ok(block, 'a reasoning block exists for the run');
    assert.equal(block.agentName, 'bob',
        'peer:alice means alice sent the message, so bob is the one replying/reasoning');
});

test('#1157/#1162: intermediate visible text before a tool is committed to the collapsible; the trailing reply is not', () => {
    reset();
    T.activeSession.value = { session_type: 'dm', participants: ['alice', 'bob'] };
    T.dmParticipants.value = ['alice', 'bob'];
    T.activeAgent.value = { name: 'alice' };
    const es = openStream('dm-sess');

    es.emit('dm_message', { message: 'compute 2+2', from_agent: 'alice', from_agent_id: 'a' });
    es.emit('run_created', { run_id: 'R', source: 'peer:alice' });
    // Bob thinks out loud (visible text) THEN calls a tool — the runtime
    // persists this pre-tool text as reasoning, so it belongs in the collapsible.
    es.emit('token_delta', { run_id: 'R', delta: 'Let me calculate. ' });
    es.emit('tool_start', { run_id: 'R', tool: 'math', params: { expr: '2+2' }, tool_invocation_id: 'inv-1' });
    es.emit('tool_end', { run_id: 'R', ok: true, result: { value: 4 }, tool_invocation_id: 'inv-1' });
    // Bob's final reply streams after the tool boundary — this is the implicit reply.
    es.emit('token_delta', { run_id: 'R', delta: 'The answer is 4!' });
    es.emit('run_finished', { run_id: 'R' });
    es.emit('dm_message', { message: 'The answer is 4!', from_agent: 'bob', from_agent_id: 'b' });

    const block = reasoningBlock('R');
    assert.ok(block, 'a sealed reasoning block exists');
    assert.equal(block.thinkingText, 'Let me calculate. ',
        'pre-tool "thinking out loud" is committed into the collapsible at the tool boundary');
    assert.equal(block.tools.length, 1, 'the math tool is grouped into the block');
    assert.equal(block.tools[0].status, 'done', 'the tool is flipped to done by tool_end');

    // The final reply is the bubble only — never in the collapsible.
    assert.ok(!block.thinkingText.includes('The answer is 4!'),
        'the trailing implicit reply must NOT be sealed into the collapsible');
    const replies = bubblesWithText('The answer is 4!');
    assert.equal(replies.length, 1, 'the reply renders exactly once as the bubble');
    assert.equal(replies[0].fromAgent, 'bob');
});

test('#1157: genuine reasoning_delta is preserved in the collapsible (implicit-reply run)', () => {
    reset();
    T.activeSession.value = { session_type: 'dm', participants: ['alice', 'bob'] };
    T.dmParticipants.value = ['alice', 'bob'];
    T.activeAgent.value = { name: 'alice' };
    const es = openStream('dm-sess');

    es.emit('run_created', { run_id: 'R', source: 'peer:alice' });
    // Extended-thinking trace (reasoning_delta) — this IS collapsible content.
    es.emit('reasoning_delta', { run_id: 'R', text: 'Pondering the greeting…' });
    // Visible reply text (token_delta) — this is the bubble, not the collapsible.
    es.emit('token_delta', { run_id: 'R', delta: 'Hi there!' });
    es.emit('run_finished', { run_id: 'R' });
    es.emit('dm_message', { message: 'Hi there!', from_agent: 'bob', from_agent_id: 'b' });

    const block = reasoningBlock('R');
    assert.ok(block, 'a sealed reasoning block exists');
    assert.equal(block.thinkingText, 'Pondering the greeting…',
        'reasoning_delta text is kept in the collapsible');
    assert.ok(!block.thinkingText.includes('Hi there!'),
        'the visible reply text is NOT mixed into the reasoning');
    assert.equal(bubblesWithText('Hi there!').length, 1, 'the reply renders once as the bubble');
});

test('#1157/#1162: two overlapping implicit-reply runs keep their replies out of each other\'s collapsible', () => {
    reset();
    T.activeSession.value = { session_type: 'dm', participants: ['alice', 'bob'] };
    T.dmParticipants.value = ['alice', 'bob'];
    T.activeAgent.value = { name: 'alice' };
    const es = openStream('dm-sess');

    // Two DM runs overlap. activeRunId points at run-2 while run-1's reply
    // is still streaming — the pre-#1154 cross-contamination scenario.
    es.emit('run_created', { run_id: 'run-1', source: 'peer:alice' });
    es.emit('run_created', { run_id: 'run-2', source: 'peer:bob' });
    T.activeRunId.value = 'run-2';
    es.emit('token_delta', { run_id: 'run-1', delta: 'reply for run-1' });
    es.emit('token_delta', { run_id: 'run-2', delta: 'reply for run-2' });
    es.emit('run_finished', { run_id: 'run-1' });
    es.emit('run_finished', { run_id: 'run-2' });

    // Neither sealed collapsible may contain ANY reply text — both replies are
    // bubbles, so cross-contamination is structurally impossible.
    const b1 = reasoningBlock('run-1');
    const b2 = reasoningBlock('run-2');
    assert.ok(b1 && b2, 'both runs have reasoning blocks');
    assert.equal(b1.thinkingText, '', 'run-1 collapsible holds no reply text');
    assert.equal(b2.thinkingText, '', 'run-2 collapsible holds no reply text');
});

// ---------------------------------------------------------------------------
// #1162 sym-2 (reopened): the cut-off-then-full duplicate that survived #1164.
//
// Root cause is BACKEND, not the #1164 frontend token-routing: a DM agent on
// minimax-m3 via OpenRouter (the #1163 provider) streams a PARTIAL of its reply,
// then its stream faults and the runtime falls back to a buffered `complete()`
// that returns the FULL response. The abandoned partial was already painted
// live (token_delta / reasoning_delta), and the buffered full text is delivered
// separately — for a DM run as the `dm_message` bubble — so the partial lingered
// as the cut-off copy in front of the full copy.
//
// The fix: when the faulted stream emitted ≥1 delta, the runtime emits a
// `stream_reset` SSE (this run), then re-emits the buffered content/reasoning as
// fresh deltas. The UI's `stream_reset` handler drops the run's partial so the
// re-emit rebuilds a single clean render that matches reload (live === reload).
//
// These drive the REAL handlers through the minimax-shaped sequence and assert
// the observable single render. They FAIL on pre-fix `develop`, where there is
// no `stream_reset` handler: the partial is never retracted, so the reply
// renders twice (partial + bubble).
// ---------------------------------------------------------------------------

/** Total visible reply text painted across all unsealed+sealed agent bubbles. */
function allAgentBubbleText() {
    return T.chatMessages.value
        .filter(m => m.type === 'agent')
        .map(m => m.text || '');
}

test('#1162 sym-2: stream_reset discards the streamed partial; the buffered reply renders ONCE (reasoning-as-reply, steady-state DM)', () => {
    reset();
    T.activeSession.value = { session_type: 'dm', participants: ['alice', 'bob'] };
    T.dmParticipants.value = ['alice', 'bob'];
    T.activeAgent.value = { name: 'alice' };
    const es = openStream('dm-sess');

    es.emit('dm_message', { message: 'hi bob', from_agent: 'alice', from_agent_id: 'a' });
    es.emit('run_created', { run_id: 'R', source: 'peer:alice' });

    // minimax-m3 streams a PARTIAL — here via reasoning_delta (its reasoning
    // channel carries the answer) — then its stream faults mid-flight.
    es.emit('reasoning_delta', { run_id: 'R', text: 'Hello ' });
    es.emit('reasoning_delta', { run_id: 'R', text: 'Ali' });
    // Pre-fix the partial 'Hello Ali' now sits in the live collapsible buffer.

    // Runtime falls back to buffered `complete()`: retract the partial, then
    // re-emit the FULL buffered response. Buffered minimax returns distinct
    // content + a (shorter) reasoning trace, so a dm_message IS delivered.
    es.emit('stream_reset', { run_id: 'R' });
    es.emit('reasoning_delta', { run_id: 'R', text: 'Greeting the user.' });
    es.emit('token_delta', { run_id: 'R', delta: 'Hello Alice!' });
    es.emit('run_finished', { run_id: 'R' });
    es.emit('dm_message', { message: 'Hello Alice!', from_agent: 'bob', from_agent_id: 'b' });

    // The reply renders exactly once — as Bob's bubble.
    const replies = bubblesWithText('Hello Alice!');
    assert.equal(replies.length, 1, 'the reply renders exactly once (no cut-off-then-full)');
    assert.equal(replies[0].fromAgent, 'bob');

    // The abandoned partial 'Hello Ali' is gone from EVERY surface: no agent
    // bubble carries it, and the sealed collapsible holds only the re-emitted
    // reasoning (never the reply text).
    assert.ok(
        !allAgentBubbleText().some(t => t.includes('Hello Ali') && t !== 'Hello Alice!'),
        'the streamed partial must not survive as a bubble',
    );
    const block = reasoningBlock('R');
    assert.ok(block, 'a sealed reasoning block exists for the run');
    assert.equal(block.thinkingText, 'Greeting the user.',
        'the collapsible holds only the re-emitted reasoning, not the abandoned partial or the reply');
    assert.ok(!block.thinkingText.includes('Hello Ali'),
        'the abandoned partial reasoning was cleared on stream_reset');
});

test('#1162 sym-2: stream_reset clears the non-DM fallthrough partial bubble (unresolved-session attach race)', () => {
    reset();
    // The attach race: run_created/deltas arrive BEFORE activeSession resolves
    // as 'dm', so isDmEvent is false and the partial falls through to a VISIBLE
    // growing agent bubble — the worst-case cut-off partial. minimax then
    // faults and falls back to buffered.
    const es = openStream('dm-sess');

    es.emit('run_created', { run_id: 'R', source: 'peer:alice' });
    es.emit('reasoning_delta', { run_id: 'R', text: 'thinking ' });
    es.emit('token_delta', { run_id: 'R', delta: 'Hello ' });
    es.emit('token_delta', { run_id: 'R', delta: 'Ali' });
    // Pre-fix: a visible unsealed bubble now reads 'Hello Ali' (the cut-off).

    es.emit('stream_reset', { run_id: 'R' });
    // The partial bubble must be gone after the reset.
    assert.equal(
        allAgentBubbleText().filter(t => t.length > 0).length, 0,
        'stream_reset removes the abandoned non-DM partial bubble',
    );

    // Buffered full response re-streams, then the dm_message bubble lands.
    es.emit('token_delta', { run_id: 'R', delta: 'Hello Alice!' });
    es.emit('run_finished', { run_id: 'R' });
    es.emit('dm_message', { message: 'Hello Alice!', from_agent: 'bob', from_agent_id: 'b' });

    const replies = bubblesWithText('Hello Alice!');
    assert.equal(replies.length, 1, 'the reply renders exactly once after the reset + re-emit');
    assert.ok(
        !allAgentBubbleText().some(t => t.includes('Hello Ali') && t !== 'Hello Alice!'),
        'no cut-off partial bubble survives',
    );
});

test('#1162 sym-2: a clean stream (no stream_reset) is unaffected — the fix is inert when there is no fallback', () => {
    reset();
    T.activeSession.value = { session_type: 'dm', participants: ['alice', 'bob'] };
    T.dmParticipants.value = ['alice', 'bob'];
    T.activeAgent.value = { name: 'alice' };
    const es = openStream('dm-sess');

    // The common path: the stream succeeds, no fallback, no stream_reset. The
    // #1164 behaviour must be preserved exactly (reply once as the bubble,
    // genuine reasoning in the collapsible).
    es.emit('run_created', { run_id: 'R', source: 'peer:alice' });
    es.emit('reasoning_delta', { run_id: 'R', text: 'Pondering.' });
    es.emit('token_delta', { run_id: 'R', delta: 'Hi there!' });
    es.emit('run_finished', { run_id: 'R' });
    es.emit('dm_message', { message: 'Hi there!', from_agent: 'bob', from_agent_id: 'b' });

    assert.equal(bubblesWithText('Hi there!').length, 1, 'reply once (no regression to #1164)');
    const block = reasoningBlock('R');
    assert.equal(block.thinkingText, 'Pondering.', 'genuine reasoning still in the collapsible');
});

// ---------------------------------------------------------------------------
// #1162 (Codex P2 attach-race follow-up): a peer DM `run_created` arriving
// BEFORE `activeSession` resolves must still create a `dm_reasoning` block.
//
// A peer DM `run_created` is ALWAYS `is_notification: true` AND carries
// `source: "peer:<name>"` (notifications.rs `enqueue_triggered_run` for
// `MessageSource::Agent`). In the documented attach race `activeSession` has not
// resolved to a DM yet, so the bare `isDm` read in `run_created` was false and
// the run fell to the `is_notification` arm — appending a bare `thinking`
// (queuedBehind:0) row instead of a `dm_reasoning` block. Live `reasoning_delta`
// (correctly bucketed by `isDmEvent` via the `peerRunIds` set) then had no block
// to render into, and `run_finished` (which only SEALS an existing block) had
// nothing to seal — so the run's reasoning was DROPPED live and only reappeared
// on reload (history rebuilds the block from the persisted reasoning row). A
// subagent/job notification run (also `is_notification: true`, but a NON-`peer:`
// source) must keep its plain thinking indicator — the `peer:` prefix is the
// discriminator.
//
// Pre-fix these reproduce the orphaned-thinking / dropped-reasoning window; the
// fix routes the run through the DM block-creation path via `isPeerSource`.
// ---------------------------------------------------------------------------

/** The single live-or-sealed dm_reasoning block for a run, or undefined. */
function thinkingRow(runId) {
    return T.chatMessages.value.find(
        m => m.type === 'thinking' && m.runId === runId,
    );
}

test('#1162 attach race: a peer DM run_created with unresolved session creates a dm_reasoning block (not an orphan thinking row)', () => {
    reset();
    // activeSession is still null — the attach race: run_created (and its
    // deltas) land before loadSession resolves the session as a DM.
    T.activeSession.value = null;
    const es = openStream('dm-sess');

    // A peer DM run_created is ALWAYS is_notification:true with a peer: source.
    es.emit('run_created', { run_id: 'R', source: 'peer:alice', is_notification: true });

    // The block must exist immediately so live reasoning has somewhere to land.
    const block = reasoningBlock('R');
    assert.ok(block && block.isLive,
        'a live dm_reasoning block is created even before activeSession resolves');
    assert.equal(thinkingRow('R'), undefined,
        'no bare thinking indicator is appended for a peer DM run (that was the orphan)');
});

test('#1162 attach race: live reasoning survives to the sealed block (was dropped pre-fix)', () => {
    reset();
    T.activeSession.value = null; // unresolved through the whole run
    const es = openStream('dm-sess');

    es.emit('run_created', { run_id: 'R', source: 'peer:alice', is_notification: true });
    // Genuine extended-thinking trace streams while the session is unresolved.
    es.emit('reasoning_delta', { run_id: 'R', text: 'Pondering the greeting.' });
    es.emit('run_finished', { run_id: 'R' });
    // The implicit reply lands as the dm_message bubble (separate row).
    es.emit('dm_message', { message: 'Hello Alice!', from_agent: 'bob', from_agent_id: 'b' });

    const block = reasoningBlock('R');
    assert.ok(block, 'a sealed dm_reasoning block exists for the run');
    assert.equal(block.isLive, false, 'the block is sealed on run end');
    // THE KEY ASSERTION: pre-fix there was no block to seal, so this reasoning
    // was dropped live (only a reload rebuilt it). Now it is preserved.
    assert.equal(block.thinkingText, 'Pondering the greeting.',
        'the run reasoning is sealed into the collapsible live, matching the reload render');
    // And no orphan thinking row survives the run end.
    assert.equal(thinkingRow('R'), undefined, 'no orphan thinking indicator lingers');
    // The reply still renders exactly once as Bob's bubble.
    assert.equal(bubblesWithText('Hello Alice!').length, 1, 'the reply renders once as the bubble');
});

test('#1162 attach race: a QUEUED peer DM run gets its block at run_started even if still unresolved', () => {
    reset();
    T.activeSession.value = null; // unresolved through run_created AND run_started
    const es = openStream('dm-sess');

    // Queued peer DM run: run_created appends only a thinking indicator (the
    // C1 invariant — the block is deferred to run_started for queued runs).
    es.emit('run_created', { run_id: 'R', source: 'peer:alice', is_notification: true, queued_behind: 1 });
    assert.ok(thinkingRow('R'), 'a queued run shows a thinking indicator at run_created');
    assert.equal(reasoningBlock('R'), undefined,
        'a queued run does NOT get a dm_reasoning block at run_created (deferred to run_started)');

    // run_started fires while activeSession is STILL unresolved. `run_started`
    // carries no source, so it relies on `peerRunIds` (recorded by run_created)
    // via the run_id-aware `isDmEvent` gate.
    es.emit('run_started', { run_id: 'R' });
    assert.equal(T.runEntities.get('R')?.queue_position, undefined,
        'run_started clears the obsolete queue position from the run entity');
    const block = reasoningBlock('R');
    assert.ok(block && block.isLive,
        'run_started creates the dm_reasoning block via peerRunIds even when activeSession is unresolved');
    assert.equal(thinkingRow('R'), undefined,
        'the queued thinking indicator is replaced by the block at run_started');

    // Reasoning then lands in the block and seals correctly.
    es.emit('reasoning_delta', { run_id: 'R', text: 'Thinking hard.' });
    es.emit('run_finished', { run_id: 'R' });
    es.emit('dm_message', { message: 'Done!', from_agent: 'bob', from_agent_id: 'b' });
    const sealed = reasoningBlock('R');
    assert.equal(sealed.thinkingText, 'Thinking hard.',
        'the queued-run reasoning is preserved into the sealed block');
});

test('#1162 attach race guard: a non-peer notification run (subagent completion) still shows a plain thinking indicator', () => {
    reset();
    // A subagent-completion notification run: is_notification:true but the
    // source is NOT a peer: DM. This must NOT be misrouted into a DM block.
    T.activeSession.value = { session_type: 'chat' };
    const es = openStream('chat-sess');

    es.emit('run_created', { run_id: 'N', source: 'subagent', is_notification: true });

    assert.ok(thinkingRow('N'),
        'a non-peer notification run still appends a plain thinking indicator');
    assert.equal(reasoningBlock('N'), undefined,
        'no dm_reasoning block is fabricated for a non-peer notification run');
});

// ---------------------------------------------------------------------------
// #1157/#1162 reconnect carry-over (Codex P2 #2 / Tim Suggestion 1).
//
// The #1157 fix routes visible DM `token_delta` into the per-run
// `dmPendingReplyBuffers` (which the collapsible never reads), promoted into
// the collapsible on `tool_start` and discarded at run end. But `token_delta`
// is ephemeral — a same-session EventSource reconnect resumes from the numeric
// `last_event_id` cursor and does NOT replay it, and `closeSessionStream`
// clears `dmPendingReplyBuffers`. So a reconnect that lands AFTER pre-tool
// "thinking out loud" text streamed but BEFORE the `tool_start` that promotes
// it used to LOSE that text from the live collapsible until a full reload
// (pre-#1157 it lived in `dmThinkingBuffers`, which survives a reconnect via
// `carriedSealedReasoning`). The fix carries the pending buffer across a
// same-session reconnect, mirroring `carriedSealedReasoning` — keeping the text
// STILL-PENDING (not committed), so the promote/discard rules still apply.
//
// These tests simulate `closeSessionStream`/reopen mid-turn via
// `reconnectStream` and assert the observable outcome. They FAIL against the
// pre-fix head where `closeSessionStream` drops the pending buffer.
// ---------------------------------------------------------------------------

test('#1157 reconnect: pending pre-tool text SURVIVES a same-session reconnect and is promoted by a later tool_start', () => {
    reset();
    T.activeSession.value = { session_type: 'dm', participants: ['alice', 'bob'] };
    T.dmParticipants.value = ['alice', 'bob'];
    T.activeAgent.value = { name: 'alice' };
    const es = openStream('dm-sess');

    es.emit('dm_message', { message: 'compute 2+2', from_agent: 'alice', from_agent_id: 'a' });
    es.emit('run_created', { run_id: 'R', source: 'peer:alice' });
    // Bob thinks out loud (visible text) — this precedes a tool, so the runtime
    // persists it as a reasoning row; it must end up in the collapsible.
    es.emit('token_delta', { run_id: 'R', delta: 'Let me calculate. ' });

    // --- The stream drops mid-turn and reconnects BEFORE the tool_start. ---
    const es2 = reconnectStream('dm-sess');

    // Guard (no #1157 regression): the carried text must NOT have been sealed
    // or committed into the collapsible by the reconnect — it stays pending.
    assert.equal(mod.dmThinkingBuffers.value.get('R') || '', '',
        'the carried pre-tool text must remain PENDING after reconnect, not be committed to the collapsible');
    const blockMid = reasoningBlock('R');
    assert.ok(blockMid, 'the dm_reasoning block survives the reconnect (it lives in chatMessages)');
    assert.equal(blockMid.thinkingText, '',
        'the live block shows no thinking text yet (the pending reply is not reasoning until a tool boundary)');
    // And it must not have leaked out as a standalone agent bubble either.
    assert.equal(bubblesWithText('Let me calculate. ').length, 0,
        'the carried pending text must not render as a standalone bubble');

    // --- After the reconnect the tool boundary arrives. ---
    es2.emit('tool_start', { run_id: 'R', tool: 'math', params: { expr: '2+2' }, tool_invocation_id: 'inv-1' });
    es2.emit('tool_end', { run_id: 'R', ok: true, result: { value: 4 }, tool_invocation_id: 'inv-1' });
    es2.emit('token_delta', { run_id: 'R', delta: 'The answer is 4!' });
    es2.emit('run_finished', { run_id: 'R' });
    es2.emit('dm_message', { message: 'The answer is 4!', from_agent: 'bob', from_agent_id: 'b' });

    const block = reasoningBlock('R');
    assert.ok(block, 'a sealed reasoning block exists');
    // THE KEY ASSERTION: the pre-tool text survived the reconnect and was
    // promoted by the post-reconnect tool_start. Pre-fix the buffer was dropped
    // on reconnect, so this would be '' and the assertion FAILS.
    assert.equal(block.thinkingText, 'Let me calculate. ',
        'pre-tool text carried across the reconnect must be promoted into the collapsible by the later tool_start');
    assert.equal(block.tools.length, 1, 'the math tool grouped into the block');
    assert.equal(block.tools[0].status, 'done', 'the tool is flipped to done by tool_end');

    // The trailing reply is still the bubble only — the carry-over did NOT turn
    // it into a double-render.
    assert.ok(!block.thinkingText.includes('The answer is 4!'),
        'the trailing implicit reply must NOT be sealed into the collapsible');
    const replies = bubblesWithText('The answer is 4!');
    assert.equal(replies.length, 1, 'the reply renders exactly once as the bubble');
    assert.equal(replies[0].fromAgent, 'bob');
});

test('#1157 reconnect: a carried PURE trailing reply is still discarded at run end (no #1157 on the reconnect path)', () => {
    reset();
    T.activeSession.value = { session_type: 'dm', participants: ['alice', 'bob'] };
    T.dmParticipants.value = ['alice', 'bob'];
    T.activeAgent.value = { name: 'alice' };
    const es = openStream('dm-sess');

    es.emit('dm_message', { message: 'hi bob', from_agent: 'alice', from_agent_id: 'a' });
    es.emit('run_created', { run_id: 'R', source: 'peer:alice' });
    // Bob's implicit reply streams as visible token_delta (no tool this turn).
    es.emit('token_delta', { run_id: 'R', delta: 'Hello ' });

    // --- Reconnect mid-reply, AFTER the (only) turn's visible text streamed. ---
    // This is the dangerous case Tim called out: a commit-on-close would seal
    // this reply into the collapsible here. The carry-over must keep it pending.
    const es2 = reconnectStream('dm-sess');
    assert.equal(mod.dmThinkingBuffers.value.get('R') || '', '',
        'the reconnect must NOT commit the trailing reply into the collapsible (that would be #1157 on reconnect)');

    // The reply finishes streaming after the reconnect (carried text survives,
    // so the post-reconnect delta appends to it).
    es2.emit('token_delta', { run_id: 'R', delta: 'Alice!' });
    es2.emit('run_finished', { run_id: 'R' });
    es2.emit('dm_message', { message: 'Hello Alice!', from_agent: 'bob', from_agent_id: 'b' });

    // Run end discards the pending reply: the collapsible holds NO reply text.
    const block = reasoningBlock('R');
    assert.ok(block, 'a sealed reasoning block exists for the run');
    assert.equal(block.thinkingText, '',
        'the implicit reply (carried across the reconnect) is discarded at run end, not sealed into the collapsible');
    assert.equal(block.isLive, false, 'the block is sealed on run end');

    // The reply renders exactly once — as Bob's bubble.
    const replies = bubblesWithText('Hello Alice!');
    assert.equal(replies.length, 1, 'the reply renders exactly once, as the bubble');
    assert.equal(replies[0].fromAgent, 'bob');
});

test('#1157 reconnect: a session SWITCH does NOT carry pending text into the new session', () => {
    reset();
    T.activeSession.value = { session_type: 'dm', participants: ['alice', 'bob'] };
    T.dmParticipants.value = ['alice', 'bob'];
    T.activeAgent.value = { name: 'alice' };
    const es = openStream('dm-sess-A');

    es.emit('run_created', { run_id: 'R', source: 'peer:alice' });
    es.emit('token_delta', { run_id: 'R', delta: 'pending text for session A' });

    // --- Operator switches to a DIFFERENT session. The pending text belongs to
    // session A's run and must NOT bleed into session B. The carry-over is
    // gated on `sessionId === activeStreamSessionId`, so a switch drops it
    // (unlike a same-session reconnect, which reuses the same id). A real
    // switch rebuilds history via `loadSession`, so clear `chatMessages` to
    // mirror that — leaving session A's stale block in place would only
    // confound the run-id reuse below. ---
    const esB = openStream('dm-sess-B');
    T.chatMessages.value = [];

    // A fresh run in session B that happens to reuse the same run id must start
    // clean — no stale pending text from session A may be promoted into its
    // collapsible at the tool boundary.
    esB.emit('run_created', { run_id: 'R', source: 'peer:carol' });
    esB.emit('tool_start', { run_id: 'R', tool: 'fs_read', params: { path: 'x' }, tool_invocation_id: 'inv-9' });

    const block = reasoningBlock('R');
    assert.ok(block, 'a reasoning block exists in session B');
    assert.equal(block.thinkingText, '',
        'session A pending text must NOT carry across a session switch and promote into session B');
});
test('session replay gap forces an authoritative snapshot at the retained-tail ceiling', async () => {
    reset();
    const reconciliations = [];
    mod.registerSessionContractReconciler(async (sessionId, boundaryEventId, streamEpoch) => {
        reconciliations.push({ sessionId, boundaryEventId, streamEpoch });
    });

    mod.openSessionStream('session-gap-test', {
        lastEventId: 1,
        streamEpoch: 'epoch-a',
    });
    const es = FakeEventSource.last;
    assert.match(es.url, /last_event_id=1/);
    assert.match(es.url, /stream_epoch=epoch-a/);

    es.emit('stream_state', {
        stream_epoch: 'epoch-a',
        retained_from: 1000,
        newest: 1001,
        replay_gap: true,
        epoch_mismatch: false,
        requires_reconciliation: true,
    });
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(es.readyState, EventSource.CLOSED);
    assert.deepEqual(reconciliations, [{
        sessionId: 'session-gap-test',
        boundaryEventId: 1001,
        streamEpoch: 'epoch-a',
    }]);
});

test('session event-log restart reconciles when the stream epoch changes', async () => {
    reset();
    const reconciliations = [];
    mod.registerSessionContractReconciler(async (sessionId, boundaryEventId, streamEpoch) => {
        reconciliations.push({ sessionId, boundaryEventId, streamEpoch });
    });

    mod.openSessionStream('session-restart-test', {
        lastEventId: 900,
        streamEpoch: 'epoch-a',
    });
    const es = FakeEventSource.last;
    es.emit('stream_state', {
        stream_epoch: 'epoch-b',
        retained_from: null,
        newest: 1,
        replay_gap: false,
        epoch_mismatch: false,
        requires_reconciliation: false,
    });
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(es.readyState, EventSource.CLOSED);
    assert.deepEqual(reconciliations, [{
        sessionId: 'session-restart-test',
        boundaryEventId: 1,
        streamEpoch: 'epoch-b',
    }]);
});

test('session event-log restart with an empty log drops the inherited old cursor', async () => {
    reset();
    const reconciliations = [];
    mod.registerSessionContractReconciler(async (sessionId, boundaryEventId, streamEpoch) => {
        reconciliations.push({ sessionId, boundaryEventId, streamEpoch });
    });

    mod.openSessionStream('session-empty-restart-test', {
        lastEventId: 900,
        streamEpoch: 'epoch-a',
    });
    const es = FakeEventSource.last;
    es.emit('stream_state', {
        stream_epoch: 'epoch-b',
        retained_from: null,
        newest: null,
        replay_gap: false,
        epoch_mismatch: false,
        requires_reconciliation: false,
    }, 900);
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(es.readyState, EventSource.CLOSED);
    assert.deepEqual(reconciliations, [{
        sessionId: 'session-empty-restart-test',
        boundaryEventId: null,
        streamEpoch: 'epoch-b',
    }]);
});

test('malformed numeric session SSE reconciles before resuming past the frame', async () => {
    reset();
    let bridgeCalls = 0;
    const reconciliations = [];
    globalThis.__almsContracts = {
        parseSseJsonPayload(type, raw) {
            bridgeCalls++;
            assert.equal(type, 'token_delta');
            assert.equal(raw, '{bad json');
            throw new Error('visible contract violation');
        },
    };
    mod.registerSessionContractReconciler(async (sessionId, eventId) => {
        reconciliations.push({ sessionId, eventId });
    });
    const es = openStream('session-contract-test');

    es.emit('token_delta', '{bad json', 47);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(bridgeCalls, 1, 'the raw frame must pass through the guarded bridge');
    assert.deepEqual(reconciliations, [{ sessionId: 'session-contract-test', eventId: 47 }]);
    assert.deepEqual(
        T.chatMessages.value,
        [],
        'the token handler must not run after malformed JSON is rejected',
    );

    reset();
});

// ---------------------------------------------------------------------------
// #1166 — a DM run's collapsible must never be labelled with the UI-selected
// agent.
//
// `run_started` turns a queued run's thinking indicator into that run's
// `dm_reasoning` block and has to name the agent doing the reasoning. It used
// to recover that name from "the first queued thinking row in chatMessages",
// then fall back to `activeAgent` — the sidebar selection, which
// `navigateToSession` deliberately does NOT change when a DM is opened, so it
// is frequently the peer, and sometimes an agent that is not in the DM at all.
//
// Three inputs could send it down that fallback:
//   a) `loadSession` step 3 reconstructs the indicator for an already-queued
//      run and never had a `source` to stamp (opening a DM mid-conversation);
//   b) a second concurrently-queued run read the FIRST row's source;
//   c) `sealLastAgent` — called by every `dm_message` and every run end —
//      sweeps queued rows run-id-blind, so a run queued behind a busy agent
//      reached `run_started` with no row at all.
//
// PARTICIPANTS is alphabetical, as the backend sorts a `dm:{a}:{b}` context id,
// and `replier()` derives the expected name from the `peer:` source the way
// the product rule reads: the peer sent, so the OTHER participant reasons.
// ---------------------------------------------------------------------------

const PARTICIPANTS = ['alice', 'bob'];

/** The participant that is NOT `peerName` — i.e. the one doing the reasoning. */
function replier(peerName) {
    const other = PARTICIPANTS.filter(p => p !== peerName);
    assert.equal(other.length, 1, `fixture error: ${peerName} must be a participant`);
    return other[0];
}

/** Put the harness in "viewing a DM, sidebar parked on `selected`" state. */
function openDmViewedAs(selected) {
    T.activeSession.value = { session_type: 'dm', participants: PARTICIPANTS };
    T.dmParticipants.value = PARTICIPANTS;
    T.activeAgent.value = { name: selected };
    return openStream('dm-sess');
}

test('#1166: a DM run with no recoverable source is labelled neutrally, never with the UI-selected agent', () => {
    reset();
    // `carol` is not in this DM at all — opening a DM does not switch the
    // active agent, so the sidebar can be parked on any agent in the tenant.
    const es = openDmViewedAs('carol');
    // A queued indicator carrying neither a source nor an owning agent: the
    // pre-#1166 `loadSession` step-3 shape, and the only shape left once every
    // richer input is absent.
    T.chatMessages.value = [
        { id: 'seed', type: 'thinking', queuedBehind: 1, runId: 'R' },
    ];

    es.emit('run_started', { run_id: 'R' });

    const block = reasoningBlock('R');
    assert.ok(block, 'the queued run still becomes a dm_reasoning block');
    assert.equal(block.agentName, null,
        'an unattributable DM run renders the neutral "Agent worked" label '
        + 'rather than borrowing the UI-selected agent');
});

test('#1166: a queued DM run takes its source from ITS OWN indicator, not the first queued one', () => {
    reset();
    // Sidebar on `bob` so the expected answer (`replier('bob')` === 'alice')
    // is NOT what an `activeAgent` fallback would produce either — the row
    // reads as a genuine attribution, not one the confound could satisfy.
    const es = openDmViewedAs('bob');
    // Two runs queued at once, indicators seeded directly so `peerRunSources`
    // is empty and the row is the ONLY available input. R2 is listed second so
    // a run-id-blind `find` would read R1's source.
    T.chatMessages.value = [
        { id: 's1', type: 'thinking', queuedBehind: 1, runId: 'R1', source: 'peer:alice' },
        { id: 's2', type: 'thinking', queuedBehind: 2, runId: 'R2', source: 'peer:bob' },
    ];

    es.emit('run_started', { run_id: 'R2' });

    assert.equal(reasoningBlock('R2').agentName, replier('bob'),
        'R2 is attributed from its own peer:bob source, not R1\'s peer:alice');
});

test('#1166: starting one queued DM run leaves the other queued run\'s indicator alone', () => {
    reset();
    const es = openDmViewedAs('alice');
    es.emit('run_created', { run_id: 'R1', source: 'peer:alice', is_notification: true, queued_behind: 1 });
    es.emit('run_created', { run_id: 'R2', source: 'peer:bob', is_notification: true, queued_behind: 2 });

    es.emit('run_started', { run_id: 'R1' });

    const survivor = thinkingRow('R2');
    assert.ok(survivor, 'R2 keeps its queued indicator when an unrelated run starts');
    assert.equal(survivor.queuedBehind, 2, 'and keeps its queue position');
    // The position chip is what `run_queue_position` (#831) decrements; a
    // blanket sweep left that handler with nothing to update.
    es.emit('run_queue_position', { run_id: 'R2', position: 1 });
    assert.equal(thinkingRow('R2').queuedBehind, 1,
        'the surviving indicator is still reachable by run_queue_position');
});

test('#1166: a DM run whose indicator was swept by dm_message is still attributed from its recorded source', () => {
    reset();
    const es = openDmViewedAs('alice');
    // R is queued behind a busy agent while the peer's turn completes. The
    // delivered bubble runs `sealLastAgent`, which drops every thinking row.
    es.emit('run_created', { run_id: 'R', source: 'peer:alice', is_notification: true, queued_behind: 1 });
    es.emit('dm_message', { message: 'over to you', from_agent: 'alice', from_agent_id: 'a' });
    assert.equal(thinkingRow('R'), undefined,
        'precondition: the queued indicator really is gone by run_started');

    es.emit('run_started', { run_id: 'R' });

    assert.equal(reasoningBlock('R').agentName, replier('alice'),
        'the run_created source, retained per run, survives the render-state sweep');
});

test('#1166: the reconstructed indicator\'s owning agent attributes a run whose run_created predates the stream', () => {
    reset();
    const es = openDmViewedAs('alice');
    // Opening a DM mid-conversation: `run_created` sits at or before the
    // history cursor and never replays, so `peerRunSources` has nothing. What
    // `loadSession` step 3 CAN supply is the run's owning agent, read from
    // `GET /runs/{id}`.
    const seed = { id: 'seed', type: 'thinking', queuedBehind: 1, runId: 'R', agentName: 'bob' };
    T.chatMessages.value = [seed];

    es.emit('run_started', { run_id: 'R' });

    assert.equal(reasoningBlock('R').agentName, seed.agentName,
        'the block is labelled with the run\'s owning agent, not the sidebar selection');
});

test('#1166: the owning-agent stamp — not the sidebar agreeing by luck — supplies the name', () => {
    reset();
    // Same shape as the previous row with the confound removed: the sidebar is
    // parked on the reasoning agent, so a fallback to `activeAgent` would
    // produce the right answer for the wrong reason. The stamp must still be
    // what carries it, or the previous row is passing on a coincidence.
    const es = openDmViewedAs('bob');
    const seed = { id: 'seed', type: 'thinking', queuedBehind: 1, runId: 'R', agentName: 'bob' };
    T.chatMessages.value = [seed];

    es.emit('run_started', { run_id: 'R' });

    assert.equal(reasoningBlock('R').agentName, seed.agentName);
});

test('#1166: the per-run source survives a same-session reconnect', () => {
    reset();
    const es = openDmViewedAs('alice');
    es.emit('run_created', { run_id: 'R', source: 'peer:alice', is_notification: true, queued_behind: 1 });
    es.emit('dm_message', { message: 'over to you', from_agent: 'alice', from_agent_id: 'a' });

    // Backoff reopen mid-queue: the cursor is past run_created, so it does not
    // replay, and chatMessages (already swept) carries no fallback.
    const es2 = reconnectStream('dm-sess');
    es2.emit('run_started', { run_id: 'R' });

    assert.equal(reasoningBlock('R').agentName, replier('alice'),
        'the carried per-run source still attributes the block after a reconnect');
});

test('#1166: a peer: source naming a non-participant yields the neutral label, not participants[0]', () => {
    reset();
    const es = openDmViewedAs('alice');
    // A `peer:` source whose name is in neither participant slot. The ternary
    // that resolves `peer:<name>` has no correct answer here, and the index it
    // would otherwise return is arbitrary — so there must be no name at all.
    const stranger = 'carol';
    assert.ok(!PARTICIPANTS.includes(stranger), 'fixture: must not be a participant');
    es.emit('run_created', {
        run_id: 'R', source: `peer:${stranger}`, is_notification: true, queued_behind: 0,
    });

    assert.strictEqual(reasoningBlock('R').agentName, null,
        'an unresolvable peer yields no name rather than a borrowed index');
});

test('#1167 latent: a subagent-tagged invoke_agent must not escape the collapsible', () => {
    reset();
    const es = openDmViewedAs('alice');
    es.emit('run_created', { run_id: 'R', source: 'peer:alice', is_notification: true, queued_behind: 0 });
    // Every OTHER subagent-tagged tool is dropped by the `data.source_agent`
    // arm ("they must never render as parent tool rows"). `invoke_agent` was
    // matched one arm ABOVE that drop, so it alone reached `appendMessage` —
    // a top-level tool row in a DM with `isDmEvent` TRUE, which is the one
    // route to the standalone-ToolRow fallback that the `isDmEvent === false`
    // argument does not cover. Unreachable until recursive subagent spawning
    // ships; pinned so arm order stops being load-bearing.
    es.emit('tool_start', {
        run_id: 'R', tool: 'invoke_agent', params: { name: 'nested' },
        tool_invocation_id: 'inv-nested', source_agent: 'researcher',
    });

    assert.deepEqual(
        T.chatMessages.value.filter(m => m.type === 'tool'), [],
        'a tagged invoke_agent must not render as a parent tool row',
    );
    assert.deepEqual(reasoningBlock('R').tools, [],
        'nor be smuggled into the peer collapsible — it belongs to no run here');
});

test('#1166 control: a normal non-queued DM turn is unaffected and reads its name from run_created', () => {
    reset();
    // Same run, same events, sidebar parked on each side in turn: the label
    // must not move with the selection.
    for (const selected of PARTICIPANTS) {
        reset();
        const es = openDmViewedAs(selected);
        es.emit('run_created', { run_id: 'R', source: 'peer:alice', is_notification: true, queued_behind: 0 });
        es.emit('tool_start', { run_id: 'R', tool: 'fs_read', params: {}, tool_invocation_id: 'inv-1' });
        es.emit('tool_end', { run_id: 'R', tool_invocation_id: 'inv-1', ok: true, result: {} });

        const block = reasoningBlock('R');
        assert.equal(block.agentName, replier('alice'),
            `sidebar parked on ${selected} must not change the attribution`);
        assert.equal(block.tools.length, 1,
            'and the turn\'s tool call still groups inside that block');
    }
});

// ---------------------------------------------------------------------------
// summary_status: the banner is state the server re-sends on every attach, so
// a (re)opened stream must start from "no problem". A clear that went out
// while the stream was down is otherwise missed for good.
// ---------------------------------------------------------------------------
test('summary_status: a reconnect drops a banner whose clear the stream missed', () => {
    reset();
    const sid = 'session-summary-reconnect';
    const failure = {
        code: 'MISSING_KEY',
        provider: 'openrouter',
        model: 'google/gemma-4-31b-it',
        message: 'Conversation summaries failed.',
    };
    const es = openStream(sid);
    es.emit('open', {});
    es.emit('summary_status', { session_id: sid, failure });
    assert.equal(T.summaryFailure.value?.code, 'MISSING_KEY');

    // The clear went out while the stream was down; the reopened stream gets
    // no `summary_status` because the session has no problem any more.
    const es2 = reconnectStream(sid);
    es2.emit('open', {});
    assert.equal(T.summaryFailure.value, null);

    // A problem that is still there arrives right after the open.
    es2.emit('summary_status', { session_id: sid, failure });
    assert.equal(T.summaryFailure.value?.code, 'MISSING_KEY');
    T.summaryFailure.value = null;
});

// ---------------------------------------------------------------------------
// Failure count of the session stream: banner threshold and endless retry.
//
// The twin of the cases in `agent-events-timer.test.mjs`; see the comment
// there for the history and the behaviour. They live in this file because
// this is where the harness that can load `use-session-stream.js` under
// Node already is.
//
// Reopen delays of 2, 4, 8, 16 s and then 30 s for ever. The banner goes up
// at the 4th consecutive failure and comes down when an attempt opens.
// ---------------------------------------------------------------------------

// The spec's number, written out on purpose (see the twin).
const SESSION_BANNER_AFTER_FAILURES = 4;
const SESSION_DELAYS = [2000, 4000, 8000, 16000, 30000, 30000, 30000, 30000, 30000];
const SESSION_MAX_DELAY = 30000;

test('session stream: the harness uses the real shared banner threshold', () => {
    assert.equal(STREAM_BANNER_AFTER_FAILURES, SESSION_BANNER_AFTER_FAILURES);
});

/** Open a session stream the way navigation does, with timers mocked. */
function openForRetryTest(t, sessionId) {
    reset();
    mock.timers.enable({ apis: ['setTimeout'] });
    t.after(() => {
        mock.timers.reset();
        T.activeSessionId.value = null;
        reset();
    });
    // Start every case from a zero failure count, whatever ran before it.
    // The count is module state, and `reset()` does not touch it. The manual
    // reconnect path zeroes it unconditionally; with no active session it
    // does nothing else. Doing it here, rather than relying on the fresh
    // open below to reset it, keeps each case independent of test order and
    // leaves "a fresh open resets the count" to the one case that pins it.
    T.activeSessionId.value = null;
    T.streamHealth.reconnect();
    // The backoff reopen is guarded by `activeSessionId.value === sessionId`.
    T.activeSessionId.value = sessionId;
    T.streamHealth.dead = false;
    T.streamHealth.stopped = false;
    FakeEventSource.count = 0;
    const es = openStream(sessionId);
    // FakeEventSource starts OPEN for the DM tests above; a real one starts
    // CONNECTING and has not opened until its `open` event fires.
    es.readyState = 0;
    return es;
}

/** Fail the newest source `count` times in a row, ticking through each backoff. */
function failSessionRepeatedly(count, readyState) {
    for (let i = 0; i < count; i++) {
        FakeEventSource.last.fail(readyState);
        mock.timers.tick(i < SESSION_DELAYS.length ? SESSION_DELAYS[i] : SESSION_MAX_DELAY);
    }
}

for (const [shape, readyState] of [['CLOSED', 2], ['CONNECTING', 0]]) {
    test(`session stream: the banner goes up at the 4th consecutive ${shape} failure, not before`, (t) => {
        openForRetryTest(t, 'sess-retry');

        // Failures 1 to 3, at 0, 2 and 6 s.
        for (let n = 1; n < SESSION_BANNER_AFTER_FAILURES; n++) {
            FakeEventSource.last.fail(readyState);
            assert.equal(T.streamHealth.dead, false,
                `failure ${n} is too early for the banner`);
            mock.timers.tick(SESSION_DELAYS[n - 1]);
        }
        assert.equal(FakeEventSource.count, SESSION_BANNER_AFTER_FAILURES,
            'each failure schedules exactly one reopen');

        // Failure 4, at 14 s.
        FakeEventSource.last.fail(readyState);
        assert.equal(T.streamHealth.dead, true,
            'failure 4 must raise the banner — if this is false the count is '
            + 'being reset between attempts, or the threshold is still 10');
        assert.equal(T.streamHealth.stopped, false,
            'and it is reported as still retrying, not as stopped');
    });

    test(`session stream: ${shape} failures keep retrying past 10, every 30 s`, (t) => {
        openForRetryTest(t, 'sess-retry');

        failSessionRepeatedly(10, readyState);
        assert.equal(FakeEventSource.count, 11,
            'the 10th failure schedules a reopen like every one before it');

        for (let n = 11; n <= 25; n++) {
            const before = FakeEventSource.count;
            FakeEventSource.last.fail(readyState);
            mock.timers.tick(SESSION_MAX_DELAY - 1);
            assert.equal(FakeEventSource.count, before,
                `failure ${n}: no reopen before 30 s`);
            mock.timers.tick(1);
            assert.equal(FakeEventSource.count, before + 1,
                `failure ${n}: reopen at 30 s`);
            assert.equal(T.streamHealth.dead, true,
                `failure ${n}: the reopen itself must not take the banner down`);
            mock.timers.tick(600000);
            assert.equal(FakeEventSource.count, before + 1,
                `failure ${n}: and only one, however long the wait`);
        }
    });

    test(`session stream: ${shape} failures back off 2, 4, 8, 16, then 30 s`, (t) => {
        openForRetryTest(t, 'sess-retry');

        for (let i = 0; i < SESSION_DELAYS.length; i++) {
            const before = FakeEventSource.count;
            FakeEventSource.last.fail(readyState);
            mock.timers.tick(SESSION_DELAYS[i] - 1);
            assert.equal(FakeEventSource.count, before,
                `attempt ${i + 1}: no reopen before ${SESSION_DELAYS[i]} ms`);
            mock.timers.tick(1);
            assert.equal(FakeEventSource.count, before + 1,
                `attempt ${i + 1}: reopen at ${SESSION_DELAYS[i]} ms`);
        }
    });
}

test('session stream: a background retry that opens takes the banner down with no click', (t) => {
    openForRetryTest(t, 'sess-retry');

    // Down for a long time: well past the old limit of 10.
    failSessionRepeatedly(14, 2);
    assert.equal(T.streamHealth.dead, true);
    const sources = FakeEventSource.count;
    assert.equal(sources, 15, 'every one of the 14 failures was followed by a reopen');

    // The gateway comes back; the reopen the last tick made connects.
    // Nobody called the reconnect callback.
    FakeEventSource.last.open();
    assert.equal(T.streamHealth.dead, false,
        'an open on a background retry must clear the banner by itself');

    mock.timers.tick(600000);
    assert.equal(FakeEventSource.count, sources,
        'and a connected stream schedules nothing further');
});

test('session stream: a refused connection is closed so the browser stops retrying it', (t) => {
    const es = openForRetryTest(t, 'sess-retry');
    es.fail(0);
    assert.equal(es.readyState, 2,
        'the hook must close() a source that failed before opening');
});

test('session stream: an open between failures restarts the count', (t) => {
    openForRetryTest(t, 'sess-retry');

    failSessionRepeatedly(SESSION_BANNER_AFTER_FAILURES - 1, 2);
    FakeEventSource.last.open();

    failSessionRepeatedly(SESSION_BANNER_AFTER_FAILURES - 1, 2);
    assert.equal(T.streamHealth.dead, false,
        'three failures after a successful open are still under the threshold');

    FakeEventSource.last.fail(2);
    assert.equal(T.streamHealth.dead, true);
});

test('session stream: a healthy stream that drops is left to the browser, then counted', (t) => {
    const es = openForRetryTest(t, 'sess-retry');
    es.open();

    const teardownsBefore = T.clearAgentPhaseCalls.value;

    // Server-side end of a healthy stream: the browser is reconnecting it.
    es.fail(0);
    assert.equal(es.readyState, 0, 'not closed: the browser replays via Last-Event-ID');
    mock.timers.tick(60000);
    assert.equal(FakeEventSource.count, 1, 'and no second stream is opened beside it');
    assert.equal(T.clearAgentPhaseCalls.value, teardownsBefore,
        'nor is the stream torn down, which would drop its in-flight run state');

    es.open();
    es.fail(0);
    es.fail(0);
    assert.equal(es.readyState, 2, 'a failed native reconnect is taken over by the hook');
    mock.timers.tick(2000);
    assert.equal(FakeEventSource.count, 2, 'which reopens after the first backoff delay');
});

test('session stream: Reconnect retries immediately and resets the backoff', (t) => {
    openForRetryTest(t, 'sess-retry');

    // Seven failures: the banner is up and the next reopen is 30 s away.
    for (let i = 0; i < 7; i++) {
        FakeEventSource.last.fail(2);
        if (i < 6) mock.timers.tick(SESSION_DELAYS[i]);
    }
    assert.equal(T.streamHealth.dead, true);
    const waiting = FakeEventSource.count;
    mock.timers.tick(1000);
    assert.equal(FakeEventSource.count, waiting, 'mid-backoff: nothing has reopened yet');

    // Banner click / browser `online` event.
    T.streamHealth.reconnect();
    assert.equal(FakeEventSource.count, waiting + 1,
        'Reconnect opens a new source at once, without waiting out the 30 s');
    assert.equal(T.streamHealth.dead, true,
        'the banner stays up until that source actually opens');
    FakeEventSource.last.readyState = 0;

    // The reopen the click superseded must not fire as well.
    mock.timers.tick(SESSION_MAX_DELAY);
    assert.equal(FakeEventSource.count, waiting + 1,
        'one timer at a time: the superseded backoff reopen was cancelled');

    // Still down: the backoff starts again from 2 s, not from 30 s.
    FakeEventSource.last.fail(2);
    mock.timers.tick(1999);
    assert.equal(FakeEventSource.count, waiting + 1);
    mock.timers.tick(1);
    assert.equal(FakeEventSource.count, waiting + 2,
        'the first retry after Reconnect comes at the first backoff delay');
    assert.equal(T.streamHealth.dead, true,
        'and the banner never flickered off in between');

    FakeEventSource.last.open();
    assert.equal(T.streamHealth.dead, false);
});

test('session stream: a fresh open after the banner went up starts a fresh count', (t) => {
    // Navigation, not a backoff reopen: the operator switches session while
    // the banner is up. Every other case reaches a zero count through an
    // `open` event or the manual reconnect; this is the only one that
    // depends on `openSessionStream` resetting it for a non-retry open.
    openForRetryTest(t, 'sess-a');

    failSessionRepeatedly(6, 2);
    assert.equal(T.streamHealth.dead, true);

    T.activeSessionId.value = 'sess-b';
    const es = openStream('sess-b');
    es.readyState = 0;
    assert.equal(T.streamHealth.dead, false,
        'a different stream, freshly loaded: it starts with no banner');

    const before = FakeEventSource.count;
    es.fail(2);
    assert.equal(T.streamHealth.dead, false,
        'one failure on a freshly opened stream must not raise the banner — '
        + 'if it does, the count from the previous session was carried over');
    mock.timers.tick(1999);
    assert.equal(FakeEventSource.count, before,
        'the first retry of a freshly opened stream waits the first backoff '
        + 'delay — sooner or later than 2 s means the count was carried over');
    mock.timers.tick(1);
    assert.equal(FakeEventSource.count, before + 1);
});

// ---------------------------------------------------------------------------
// Close, the contract path, and "retry now" on a healthy stream (review of
// PR #227). Twins of the cases of the same names in
// `agent-events-timer.test.mjs`.
// ---------------------------------------------------------------------------

test('session stream: closeSessionStream takes the banner down and ends the retry loop', (t) => {
    // An explicit close (session deleted, agent switched) means no stream is
    // wanted. Since open no longer goes through the exported close, this is
    // the only place that clears the banner for a stream nobody will reopen.
    openForRetryTest(t, 'sess-retry');

    for (let n = 1; n <= SESSION_BANNER_AFTER_FAILURES; n++) {
        FakeEventSource.last.fail(2);
        if (n < SESSION_BANNER_AFTER_FAILURES) mock.timers.tick(SESSION_DELAYS[n - 1]);
    }
    assert.equal(T.streamHealth.dead, true);
    const sources = FakeEventSource.count;

    mod.closeSessionStream();
    assert.equal(T.streamHealth.dead, false,
        'closing must clear the banner: nothing is retrying any more');

    mock.timers.tick(600000);
    assert.equal(FakeEventSource.count, sources,
        'and the pending reopen was cancelled with it');
    assert.equal(T.streamHealth.dead, false);
});

/** Make every frame fail validation for the length of one test. */
function rejectEverySessionFrame(t) {
    const bridge = globalThis.__almsContracts;
    globalThis.__almsContracts = {
        parseSseJsonPayload() { throw new Error('malformed frame'); },
    };
    t.after(() => {
        globalThis.__almsContracts = bridge;
        mod.registerSessionContractReconciler(null);
    });
}

test('session stream: a malformed frame with no reconciler stops it: stopped, not retrying', async (t) => {
    const es = openForRetryTest(t, 'sess-contract');
    rejectEverySessionFrame(t);
    mod.registerSessionContractReconciler(null);
    es.open();

    es.emit('status', {}, 7);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(es.readyState, 2, 'the stream is closed');
    assert.equal(T.streamHealth.dead, true);
    assert.equal(T.streamHealth.stopped, true,
        'reported as stopped — if this is false the hook said "reconnecting" '
        + 'about a stream it is not going to reopen');

    mock.timers.tick(600000);
    assert.equal(FakeEventSource.count, 1, 'and nothing reopens it');
});

test('session stream: a failed reconciliation after a malformed frame stops it: stopped, not retrying', async (t) => {
    const es = openForRetryTest(t, 'sess-contract');
    rejectEverySessionFrame(t);
    let attempts = 0;
    mod.registerSessionContractReconciler(async () => {
        attempts++;
        throw new Error('snapshot failed');
    });
    es.open();

    es.emit('status', {}, 7);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(attempts, 1, 'the reconciler was tried');
    assert.equal(es.readyState, 2, 'the stream is closed');
    assert.equal(T.streamHealth.dead, true);
    assert.equal(T.streamHealth.stopped, true,
        'reported as stopped, not as retrying');

    mock.timers.tick(600000);
    assert.equal(FakeEventSource.count, 1, 'and nothing reopens it');

    // Reconnect is the way back, and it does reopen a stream the hook closed.
    T.streamHealth.reconnect();
    assert.equal(FakeEventSource.count, 2);
});

test('session stream: "retry now" leaves a connected stream alone', (t) => {
    // With only the activity feed down, the button used to reopen this
    // stream too, and the teardown on the way blanked the running session's
    // phase until its next `status` event.
    const es = openForRetryTest(t, 'sess-retry');
    es.open();
    const teardownsBefore = T.clearAgentPhaseCalls.value;

    T.streamHealth.reconnect();
    assert.equal(FakeEventSource.count, 1, 'no second source');
    assert.equal(es.readyState, 1, 'and the first is still open');
    assert.equal(T.clearAgentPhaseCalls.value, teardownsBefore,
        'nor was it torn down, which would have cleared the agent phase');

    // Once it drops, the button does act: the browser is reconnecting it
    // (CONNECTING), and "retry now" cuts that short.
    es.fail(0);
    T.streamHealth.reconnect();
    assert.equal(FakeEventSource.count, 2);
});
