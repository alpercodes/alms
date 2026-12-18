// SPDX-License-Identifier: Apache-2.0

//! Behaviour tests for the embedded `static/ui/` modules.
//!
//! The parse-sweep in `static_assets_parse.rs` only confirms each JS file is
//! syntactically valid. This file plugs the next gap: behavioural checks for
//! pure-logic modules that are exercised on every page load (history parsing,
//! tool-summary formatting, etc.). The tests themselves are written in JS
//! under `tests/ui/` and run via Node's built-in `node:test` runner — one
//! Rust test per JS test file shells out to `node --test <file>` and asserts
//! the run succeeded.
//!
//! When `node` is unavailable on the build machine, the harness skips with a
//! warning rather than failing — a behavioural test that depends on an
//! external interpreter shouldn't break Rust CI on machines that lack it.
//! GitHub Actions runners (and Iris's local Windows box) ship Node by
//! default, so the test does run there.
//!
//! See issue #898 for the regression that motivated this harness — the DM
//! reload path was silently dropping extended-thinking text and there was no
//! JS-level coverage to pin the new branch.

use std::path::PathBuf;
use std::process::Command;

/// Locate the JS test file relative to the crate manifest dir.
fn ui_test_path(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("ui")
        .join(name)
}

/// True when `node --version` succeeds. Used to gate the behaviour tests so
/// the suite still passes on machines without Node installed — locally. In CI
/// a missing interpreter is a hard failure; see `run_node_test`.
fn node_available() -> bool {
    Command::new("node")
        .arg("--version")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

/// Run a JS test file under `node --test` and assert success. Captures the
/// child's stdout/stderr verbatim so failed assertions surface in the cargo
/// test output.
fn run_node_test(file: &str) {
    if !node_available() {
        // Skipping LOCALLY is deliberate (see the module header): a
        // behavioural test that shells out to an interpreter shouldn't break a
        // Rust-only contributor's `cargo test`. In CI it is the opposite of
        // deliberate. A node-less runner turns all 22 suites into a silent
        // no-op and still reports green — the third and worst route to "cargo
        // passed having executed zero JS", alongside the two issue #7 closes.
        // Worst because it takes out every suite at once, and because it
        // announces itself only on stderr, which nobody reads when the run is
        // green.
        //
        // It is also the one route `every_ui_test_file_has_a_cargo_test`
        // cannot see: that guard only reads the filesystem, so it passes
        // happily on a machine with no node at all.
        //
        // The npm runner has no equivalent hatch — node is present there by
        // construction — so leaving this open would preserve the exact
        // asymmetry this file exists to remove: the runner CI depends on could
        // degrade to nothing, the runner it doesn't could not.
        //
        // `CI` is set by GitHub Actions (and every other provider worth
        // naming) and by nothing on an ordinary developer machine.
        assert!(
            std::env::var_os("CI").is_none(),
            "`node` is not on PATH in CI, so ui_behavior::{file} would be \
             SKIPPED rather than run — and so would every other suite in \
             tests/ui/, silently, with cargo still reporting success. Install \
             Node.js (see .node-version) on the runner, or retire this harness \
             deliberately rather than letting it evaporate.",
        );
        eprintln!(
            "skipping ui_behavior::{}: `node` is not on PATH (install Node.js >= 22)",
            file,
        );
        return;
    }

    let path = ui_test_path(file);
    assert!(
        path.is_file(),
        "expected JS test file at {}",
        path.display(),
    );

    let output = Command::new("node")
        .arg("--test")
        .arg(&path)
        .output()
        .expect("failed to spawn `node --test`");

    if !output.status.success() {
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        panic!(
            "node --test {} failed (exit code {:?})\n\
             ---- stdout ----\n{}\n\
             ---- stderr ----\n{}",
            path.display(),
            output.status.code(),
            stdout,
            stderr,
        );
    }
}

/// Pinned regression for issue #898: on reload, the DM `dm_reasoning_text`
/// branch must read `metadata.reasoning_blocks` (the extended-thinking trace)
/// rather than `m.content` (the visible reply text) — otherwise reasoning-
/// capable models lose their chain-of-thought every time the page reloads.
///
/// Also covers the #767 sanity branch (regular non-DM agent messages still
/// expose `reasoning_blocks` as the `reasoning` field) so a future refactor
/// that touches both branches at once can't quietly regress the reasoning
/// panel on the canonical chat path.
#[test]
fn history_js_behaviour() {
    run_node_test("history.test.mjs");
}

/// Pinned regression for issue #858: the "Open in Explorer" button in the
/// workspace panel relies on `openWorkspaceInExplorer` from
/// `static/ui/api/workspace.js` issuing a `POST /agents/{id}/workspace/open`
/// — which in turn relies on the matching axum route in `routes.rs`. The
/// JS-side test mocks `fetch` and asserts the request URL + method + body
/// shape so a future refactor of the API client wrapper can't silently
/// drift from the registered route.
///
/// Also covers the error-code → friendly-label mapping that the click
/// handler uses on failure, against the structured-error codes that the
/// backend handler returns (`NOT_CONFIGURED`, `WORKSPACE_PATH_MISSING`,
/// `LAUNCHER_FAILED`).
#[test]
fn workspace_open_js_behaviour() {
    run_node_test("workspace-open.test.mjs");
}

/// Pinned regression for issue #873: tool-call output rendering parity.
/// `static/ui/utils/tool-output.js` mirrors the input-side renderers from
/// `tool-summary.js`/`tool-row.js`, dispatching `tool_end` payloads to a
/// per-tool structured renderer instead of dumping the raw JSON blob. The
/// JS-side test feeds representative `tool_end` payloads to the dispatcher
/// and asserts the rendered DOM contains the expected sections (status
/// pills, code-block panes, match-list rows, chat-bubble rows, etc.) and
/// does NOT contain raw-JSON-fallback shapes — so a future refactor that
/// silently breaks the structured path falls back to a visibly-different
/// view that the test catches.
#[test]
fn tool_output_js_behaviour() {
    run_node_test("tool-output.test.mjs");
}

/// Pinned regression for issues #981 (composer draft lost on session
/// switch) and #975 (queued messages lost on session switch). Both bugs
/// share an architecture — chat-component-local state with view-bound
/// lifetime — and the fix persists draft + queue per-session in
/// `localStorage` via `static/ui/state/composer-storage.js`. The JS-side
/// test pins:
///   - draft round-trip across mount/unmount and across module reload
///   - draft cleared on send (and on empty-text save)
///   - draft try-full-write-then-truncate-on-quota with console.warn
///   - queue round-trip across mount/unmount and across module reload
///   - per-session scoping (no bleed across session ids)
///   - clearComposerState() sweeps both kinds of state on session delete
///   - graceful behaviour when `localStorage` is missing or throws
///   - byte-cap branches: oversize-tail drop and single-giant-item removal
///   - load-side cap against tampered storage blobs
///   - planMountDrain pure-function contract: pins the orphan-queue fix
///     from Tim's review on PR #990 — when the run that the queue was
///     waiting on completes while the operator is on a different session
///     (or in the page-reload race window), the next mount must drain
///     the head rather than leave the queue orphaned forever.
#[test]
fn composer_storage_js_behaviour() {
    run_node_test("composer-storage.test.mjs");
}

/// Pinned regression for issue #978: the agent-create form normalizes the
/// operator's input to a name-safe shape before POSTing to the backend so
/// "Research Bot" / etc. never surface a 400 from `validate_agent_name`.
/// The JS-side test exercises the pure-function normalizer in
/// `static/ui/utils/agent-name.js` against every rule it applies plus the
/// empty-string boundary the caller relies on for the "name required"
/// inline error.
///
/// Extended for #2: the normalizer no longer lowercases (an operator who
/// types `Atlas` must get `Atlas`), so the reserved-name and UUID-shape
/// mirrors can no longer lean on normalization having folded case and are
/// pinned as case-insensitive in their own right.
#[test]
fn agent_name_js_behaviour() {
    run_node_test("agent-name.test.mjs");
}

/// Pinned regression for issue #907: an SSE stream that could not connect
/// used to leave the user with stale data and only a `console.error`.
/// `static/ui/state/stream-health.js` is where the two SSE hooks report a
/// stream that is down, and where the banner's button and the browser
/// `online` event are fanned back out to them. A stream is down in one of
/// two ways: "retrying" (`markStreamReconnecting`, after
/// `STREAM_BANNER_AFTER_FAILURES` failed attempts; the hook keeps
/// reconnecting and the banner clears by itself) or "stopped"
/// (`markStreamDead`; the hook closed the stream and only a click brings
/// it back). The JS-side test pins:
///   - `streamDead` ("the banner is up") transitions on mark / clear
///     (idempotent, only flips on a real empty <-> non-empty boundary)
///   - "any stream down -> banner up": two distinct sources keep the
///     banner up until both clear
///   - the threshold is four failures
///   - `streamStopped` is true while any down stream is stopped, the
///     latest report for a source wins, and a reconnect turns stopped
///     into retrying without taking the banner down
///   - `reconnectAllStreams` fan-out (both callbacks fire exactly once)
///   - last-write-wins on `register*` so HMR / test re-imports don't stack
///     handlers
///   - error in one callback doesn't block the other from firing
///   - `installOnlineReconnectListener` wires window.online -> reconnect
///     fan-out, returns a teardown that detaches cleanly
///   - the integrated mark -> click -> clear cycle the operator actually
///     sees in the banner
#[test]
fn stream_health_js_behaviour() {
    run_node_test("stream-health.test.mjs");
}

/// `static/ui/state/summary-status.js`: which session a summary failure shows
/// in, and that dismissing one does not hide a different one.
#[test]
fn summary_status_js_behaviour() {
    run_node_test("summary-status.test.mjs");
}

/// Pinned regression for issue #983: the agent card in the right-side
/// agents panel is now a whole-card click target (the per-card "Select"
/// button is removed). The JS-side test exercises the pure-function
/// activation predicates in `static/ui/utils/card-activation.js`:
///   - `isActivationKey(key)` — Enter / Space activate, nothing else
///   - `shouldActivateFromKey(event)` — keyboard-driven activation gate
///     with a `defaultPrevented` suppression for nested handlers
///   - `shouldActivateFromClick(event)` — click-driven activation gate
///     with the same `defaultPrevented` suppression
///
/// Pins the wired-up handler shape from `agents-tab.js`'s `AgentCard`
/// component (preventDefault on Enter / Space, ignore Tab) so a future
/// refactor that drops the keyboard activation or breaks the
/// stopPropagation defense for nested actions surfaces here.
#[test]
fn card_activation_js_behaviour() {
    run_node_test("card-activation.test.mjs");
}

/// Pinned regression for issue #986: copy-to-clipboard button on every
/// fenced code block in agent messages. The pure-function logic in
/// `static/ui/utils/code-copy.js` decides the clipboard payload —
/// extracting the inner-`<code>` text (so the language tag, which is a
/// class artifact, never leaks), stripping the single trailing newline
/// marked appends, and returning the empty sentinel on null /
/// non-element inputs. The side-effecting half (button injection,
/// `navigator.clipboard.writeText`, icon swap) lives in
/// `decorate-code-blocks.js` and is smoke-tested manually in the
/// browser.
#[test]
fn code_copy_js_behaviour() {
    run_node_test("code-copy.test.mjs");
}

/// Pinned regression for issue #980: the sidebar groups sessions under
/// per-agent collapsible accordion headers. At most one agent group is
/// expanded at a time; clicking another agent header collapses the
/// previous and expands the new one. Clicking the expanded agent
/// header is a true toggle (collapses the body) without changing the
/// active agent. The default-expanded agent at boot is the
/// currently-active one.
///
/// The runtime side (Preact rendering, signal wiring, `switchAgent`
/// side-effect) is integration territory we can't easily unit-test
/// under Node — what's pinned here is the pure-function shape of the
/// expand/collapse decision in `static/ui/utils/sidebar-grouping.js`:
///   - `expandAgent(state, clickedId)` — at-most-one-at-a-time, with
///     same-agent-click pinned to "collapse" (true toggle)
///   - `defaultExpandedAgent(activeId)` — boot-time default rule
///   - `isAgentExpanded(state, agentId)` — render-time predicate
///   - `groupSessionsByAgent(sessions)` — flat-list to per-agent Map
///     with input-order preservation
#[test]
fn sidebar_grouping_js_behaviour() {
    run_node_test("sidebar-grouping.test.mjs");
}

/// The reconnect loop of `static/ui/hooks/use-agent-events.js`, driven
/// against the real hook with a stubbed `EventSource` + `localStorage`
/// and `node:test` `mock.timers`.
///
/// Timer cancel (#907 follow-up — Tim's Suggestion 1 on PR #1001): when a
/// manual reconnect (banner click, `online` event, or a fresh
/// `openAgentEventsStream` call) fires while a backoff `setTimeout` is
/// still pending from a previous `onerror`, the pending timer must be
/// cancelled so it doesn't double-open the freshly-healthy stream:
///   - manual reconnect mid-backoff cancels the pending reopen
///   - explicit close mid-backoff also cancels
///   - the timer *does* normally fire and reopen when nothing cancels
///     it (negative control)
///
/// Failure count, banner and endless retry (PRs #225 and #227), for both
/// the CLOSED and CONNECTING failure shapes:
///   - reopen delays of 2, 4, 8, 16 s, then 30 s for ever
///   - the banner goes up at the 4th consecutive failure, not before, and
///     a reopen never takes it down
///   - an `open` on a background retry clears it with no click
///   - "retry now" reopens at once, restarts the backoff, keeps the banner
///     up until `open`, and leaves a connected stream alone
///   - an `open` between failures and a fresh open restart the count
///   - a healthy stream that drops is left to the browser's own reconnect
///   - an explicit close clears the banner and ends the loop
///   - the contract path (malformed frame, failed reconciliation) reports
///     "stopped", not "retrying", and nothing reopens the stream
///
/// The session hook (`use-session-stream.js`) has twins of the second
/// group in `dm-stream-rendering.test.mjs`, whose harness can load that
/// hook under Node.
#[test]
fn agent_events_timer_js_behaviour() {
    run_node_test("agent-events-timer.test.mjs");
}

/// Pinned regression for issue #1041: the SubagentBar live status panel
/// disappears on page reload or session switch while a subagent is still
/// in flight server-side. The fix adds
/// `rehydrateSubagentsFromHistory` in `static/ui/state/subagents.js`,
/// called from `loadSession` after `replaceMessages`, that rebuilds the
/// `activeSubagents` signal from any `invoke_agent` tool rows in the
/// freshly-loaded history that are still running (foreground:
/// `status === 'running'`; background: result has `task_id` but no
/// matching `subagent_completed` marker). The JS-side test pins:
///   - foreground in-flight: re-adds named and unnamed entries with the
///     correct synthetic key shape so `findSubagentByToolInvocationId`
///     and `trackSubagentEnd` keep matching post-reload
///   - foreground completed: skipped (already in chat history)
///   - background in-flight: re-added with `sessionId` from the parent
///     result
///   - background completed (matching marker in history): skipped
///   - live SSE-populated entries: preserved (no clobber)
///   - non-tool / non-invoke_agent messages: ignored
///   - empty / non-array input: no-op
///   - startedAt: prefers the persisted message timestamp, falls back to
///     `Date.now()` when missing
#[test]
fn subagents_rehydrate_js_behaviour() {
    run_node_test("subagents-rehydrate.test.mjs");
}

/// Behavioural coverage for `historyCoversSeal` in
/// `static/ui/utils/reasoning-coverage.js` — the load-time coverage gate that
/// decides whether a run that went terminal during a session load is added to
/// the `reasoning_delta` suppress-set (#1133 Layer 3 / Codex finding #3).
///
/// Pins the sub-race split that the gate exists to resolve:
///   - sub-race A (`historyHWM >= seal_event_id`): the messages GET captured
///     the sealed reasoning -> suppress the replayed deltas (no double-render)
///   - sub-race B (`historyHWM <  seal_event_id`): the run sealed AFTER the
///     messages GET resolved -> history lacks the reasoning -> do NOT suppress
///     so the replayed deltas render the final turn exactly once
///   - missing/null/non-numeric anchor or HWM: conservative `false`
///     (render once, never risk zero renders)
///   - string-numeric `lastEventId` compares numerically, not lexically
#[test]
fn reasoning_coverage_gate_js_behaviour() {
    run_node_test("reasoning-coverage.test.mjs");
}

/// Pinned regression for issue #1135: the Layer-3 reasoning-dedupe suppress-set
/// (`sealedReasoningRunIds`, introduced in #1133 / PR #1134) used to live only
/// on the initial `openSessionStream` `opts`, so a mid-replay EventSource
/// reconnect — which reopens with `{ lastEventId }` only — lost the set and
/// let already-sealed reasoning re-duplicate as a spurious unsealed bubble
/// until the next full reload. The fix hoists the set to a per-session
/// module-scoped store in `static/ui/state/reasoning-dedupe.js` that the
/// auto-backoff and manual reconnect paths recover after the originating
/// `opts` object is gone. The JS-side test pins:
///   - store / recover round-trip (same Set reference; null for unknown)
///   - the recover-before-clear, re-record reconnect cycle preserves the set
///   - per-session scoping (no cross-session leakage)
///   - cleanup on teardown / session switch (no unbounded growth; bounded
///     at the live session)
///   - no-op safety for falsy sessionId and non-Set values (the four
///     `openSessionStream` callers that pass no suppress-set stay inert)
///   - last-write-wins so a fresh `loadSession` supersedes the old set
#[test]
fn reasoning_dedupe_store_js_behaviour() {
    run_node_test("reasoning-dedupe.test.mjs");
}

/// Behavioural coverage for the live DM-stream render path in
/// `static/ui/hooks/use-session-stream.js`, driven through a real
/// `FakeEventSource` (source-rewrite loader — no mocking of the handlers).
///
/// Pins two arcs:
///   - #1154 B8/B9/B10 — reasoning_delta run_id bucketing, race-proof tool
///     grouping into the live `dm_reasoning` block, and positional
///     `dm_conversation_ended` banner dedupe.
///   - #1157 / #1162 — the implicit-reply live render. Under implicit DM
///     replies (#1156) the agent's final text streams as visible
///     `token_delta` AND is delivered as the `dm_message` bubble; painting it
///     into the reasoning collapsible too double-rendered it (#1157),
///     mis-attributed it to the sender before participants resolved (#1162
///     sym-1), and showed partial-then-full mid-stream (#1162 sym-2). The
///     tests pin that the reply renders exactly once (the bubble, correctly
///     attributed), the collapsible holds reasoning only (pre-tool "thinking
///     out loud" is committed at the tool boundary; the trailing reply is
///     discarded at run end), and an unresolved-participants race never
///     attributes a peer run to the sender.
///
/// Wires the file into `cargo test` / CI — previously it only ran under a
/// direct `node --test` invocation, so the DM-render regressions had no Rust
/// harness gate.
#[test]
fn dm_stream_rendering_js_behaviour() {
    run_node_test("dm-stream-rendering.test.mjs");
}

/// Behavioural coverage for the DM RELOAD render path in
/// `static/ui/utils/load-session.js`, driven end-to-end against the REAL
/// `history.js` pipeline (source-rewrite loader; only the API / state-signal
/// imports are stubbed).
///
/// Pins the two reload bugs whose shared root cause was PR #1010's sidebar
/// split (DM sessions moved from the per-agent `sessions` list into
/// `crossAgentSessions`, silently breaking `loadSession`'s bare
/// `sessions.value.find(...)` DM detection):
///   - Bug 1 — with the DM flag stuck false, `groupDmReasoningBlocks` was
///     skipped on reload, so persisted DM tool rows rendered as standalone
///     sibling rows outside the reasoning collapsible and reasoning-text
///     entries vanished. The tests assert zero escaped tool rows and
///     correctly-attributed per-run blocks across all three resolution paths
///     (envelope / cross-agent list / per-agent list).
///   - Bug 2 — the step-3 in-flight text/reasoning seed (designed to be
///     DM-skipped: the trailing visible text IS the implicit DM reply,
///     #1156) ran anyway on a mid-run DM load and seeded the partial reply
///     as an unsealed perspective-side bubble that then double-rendered
///     against the delivered `dm_message` (the #1164 mis-attributed
///     duplicate, resurfacing on reload). The tests assert no unsealed
///     entry is seeded, `getRunText` never fires for DM sessions, the
///     SSE cursor stays at the messages HWM, and — as a control — the
///     non-DM seed path still works.
///
/// Also pins the step-5 phase restore ("Chatting with {peer}…" on a
/// running DM reload) that broke with the same lookup, and — per the Codex
/// P2 on PR #1193 — the DM SPLIT of step 3: the #1133 terminal-only
/// reconciliation (the `getRunReasoning` terminal probe → Layer-3
/// suppress-set add, `activeRunId` clear, stray thinking-row removal) runs
/// for DM sessions too, so a DM run that finishes inside the load window
/// (its terminal SSE event swallowed by the messages-GET HWM) cannot
/// strand the DM view with a stuck active-run marker / "Thinking…" row.
/// ONLY the in-flight seed (+ its cursor bumps) stays DM-skipped.
///
/// Codex P2 #2 (same PR): an envelope-resolved DM is injected into
/// `crossAgentSessions` (id-guarded, participants carried) so the shared
/// `activeSession` computed resolves in the envelope-only case — otherwise
/// `app.js` would render the NORMAL chat view instead of
/// `DmConversationView` and `use-session-stream::isDmEvent` would
/// mis-classify live DM events, even though `loadSession` itself knew it
/// was a DM.
#[test]
fn load_session_dm_js_behaviour() {
    run_node_test("load-session-dm.test.mjs");
}

/// Behavioural coverage for the Subagent status bar in
/// `static/ui/state/subagents.js` + the `subagent_activity` / tagged-content
/// handlers in `static/ui/hooks/use-session-stream.js` and the label mapping
/// in `static/ui/utils/subagent-status.js`, driven through a real
/// `FakeEventSource` against the REAL subagents module.
///
/// Pins three arcs (#1180 follow-up, subsumes #1186):
///   - status-only display — a tagged `subagent_activity` signal sets the
///     matching entry's `activity` {kind, tool} (with key migration for
///     unnamed subagents) and `subagentStatusLabel` maps it to the concise
///     chip labels ("Reasoning…", "Using {tool}", "Writing…", …).
///   - content drop — `source_agent`-tagged `reasoning_delta` / `token_delta`
///     / `tool_start` / `tool_end` (replays from pre-status-bar event logs)
///     write NOTHING to the bar or the parent view, and a tagged `tool_end`
///     can no longer mis-close a running parent tool row. With no reasoning
///     text rendered, the #1186 buffered-fallback duplication is impossible
///     by construction.
///   - #1183 startup race — an early activity signal (before the
///     entry-creating `tool_start (invoke_agent)`) is buffered latest-wins
///     (LRU-capped, aged out, evicted on completion/clear) and applied at
///     entry creation — never creating/resurrecting a chip on its own.
#[test]
fn subagent_status_bar_js_behaviour() {
    run_node_test("subagent-status-bar.test.mjs");
}

/// Behavioural coverage for the subagent cancel-confirm flow in
/// `static/ui/state/subagent-cancel.js` — the shared decision layer behind
/// both cancel surfaces (the ✕ on RUNNING Subagent-status-bar chips and the
/// "Cancel subagent" button in the subagent session view's breadcrumb),
/// driven against the REAL module with a recording `cancelSubagent` stub.
///
/// Pins the confirm contract: arming shows the confirm and makes NO API
/// call; only an explicit Yes calls the session-keyed cancel endpoint with
/// the armed session id, exactly once (double-click safe); No / the
/// auto-revert timer / re-arming another session dismiss with NO call; the
/// unknown-session-id and terminal-status guards (`showCancelControl`,
/// nullish-id refusals) never let a cancel fire without a real session id.
///
/// Also pins the chip-lifecycle clearing (Codex P2, PR #1192), driven
/// through the REAL `state/subagents.js` wired to the same cancel-module
/// instance: the armed confirm is dismissed at the armed subagent's
/// terminal transition, at chip auto-removal, and on `clearAllSubagents`
/// (session switch) — named subagents reuse the same session id across
/// re-invocations, so a surviving confirm would pre-arm the next
/// invocation's chip and its Yes would live-fire without a confirming
/// first click. An unrelated subagent's lifecycle never dismisses it.
#[test]
fn subagent_cancel_js_behaviour() {
    run_node_test("subagent-cancel.test.mjs");
}

/// Pinned regression for issue #1196: a completed scheduled-job card
/// truncated its summary to 200 chars at write time, so "Show more" revealed
/// only ~one extra line. The backend fix raises the cap to 4000 and carries
/// deep-link handles (`run_id`, `job_id`, `job_session_id`) so
/// `JobCompletionCard` can fetch the full persisted output via
/// `GET /runs/{run_id}` on expand. The pure-function decision layer in
/// `static/ui/utils/job-summary.js` (`summaryLooksTruncated`,
/// `shouldFetchFullOutput`, `resolveDisplayedSummary`) is what the card wires
/// its fetch-on-expand effect to; this pins that fetch-or-not / which-text
/// contract, including the graceful fall-back to the stored summary.
///
/// The name/summary split robustness and the `run_id` history passthrough are
/// covered by `history_js_behaviour` (job-marker cases in `history.test.mjs`).
#[test]
fn job_summary_js_behaviour() {
    run_node_test("job-summary.test.mjs");
}

/// Regression for PR #1230: terminal job helpers must remain in module scope.
/// The Node harness evaluates the real `JobsTab` render with a failed job and
/// verifies the status/retry/error metadata renders without a ReferenceError
/// or an inappropriate cancellation control.
#[test]
fn jobs_tab_js_behaviour() {
    run_node_test("jobs-tab.test.mjs");
}

// -- Suites recovered by the #7 drift guard --------------------------------
//
// The three below were on disk with no registration here, so `cargo test`
// never ran them and (before #7) neither did anything else. They are wired up
// unchanged; the guard at the bottom of this file is what stops the next one
// going missing.

/// Pinned regression for issue #1211: the sidebar's cross-session active-run
/// dot must be driven by the GLOBAL cross-agent session-activity feed, not a
/// per-agent one. Exercises the real `static/ui/hooks/use-agent-events.js`
/// against the real `state/queue.js`: `openAgentEventsStream` must connect to
/// `/events/session-activity` (a per-agent URL is the #1211 root cause — a run
/// on another agent's session never reached the active agent's feed), a
/// `session_activity_started` for a session owned by ANY agent must write
/// `bgRuns[sessionId]`, and `session_activity_ended` must clear it.
///
/// Added 2026-07-13 (#1228) and unregistered until #7.
#[test]
fn agent_events_global_feed_js_behaviour() {
    run_node_test("agent-events-global-feed.test.mjs");
}

/// Pinned regression for issue #1003: the per-agent Debug-mode toggle, swept
/// out in #941. Both surfaces that can set it (AgentEditModal and the Settings
/// modal's Debug section) compute the `PUT /agents/{id}` delta the same way
/// — send `debug_mode` only when the form value differs from the stored one —
/// and both must treat a pre-#1003 record's absent `debug_mode` as `false`.
/// Without that, opening the modal on a legacy record and pressing Apply
/// emits a redundant PATCH on every save.
///
/// Added 2026-05-09 (#1015) and unregistered until #7 — the longest-dead of
/// the three.
#[test]
fn debug_mode_patch_js_behaviour() {
    run_node_test("debug-mode-patch.test.mjs");
}

/// Pinned regression for issue #1212: a job session owned by agent A showed a
/// peer's name on its assistant messages, because attribution fell back to
/// `activeAgent` — and opening a job session from the cross-agent Jobs group
/// deliberately does not switch the active agent, so `activeAgent` can point
/// at any other agent the operator had selected. Covers the pure helper
/// `utils/session-owner.js::sessionOwnerName(session, agents)` that the fix
/// derives attribution from.
///
/// Added 2026-07-09 (#1217) and unregistered until #7.
#[test]
fn session_owner_js_behaviour() {
    run_node_test("session-owner.test.mjs");
}

/// Pinned behaviour for issue #162 (half A): onboarding now offers to store a
/// provider key before creating the first agent, and skips that step when the
/// daemon already holds one. The skip decision reads `GET /auth/keys`, which
/// answers a narrower question than the step asks — `list_keys` in
/// `auth_keys.rs` reports only the secrets store, so `configured: false`
/// means "nothing in that store", NOT "this operator has no key". A key
/// declared in `alms.toml` as `[llm.providers.<name>].api_key_env` resolves at
/// startup and survives per-run re-resolution while showing `false` on every
/// row.
///
/// Covers the pure predicate `utils/onboarding-keys.js::hasStoredKey`, whose
/// contract is one-directional: `true` licenses skipping the step, `false`
/// licenses only showing it. That caveat is pinned as its own case so a later
/// refactor cannot quietly turn the offer into a gate and lock out an operator
/// who configured the daemon through the config file.
#[test]
fn onboarding_keys_js_behaviour() {
    run_node_test("onboarding-keys.test.mjs");
}

/// Guard against the two runners drifting apart (issue #7).
///
/// The suites in `tests/ui/` have two entry points, and until #7 they could
/// silently disagree about which files exist:
///
/// * `npm run ui:test:behavior` -> `tests/ui/_run-all.mjs`, which READS THE
///   DIRECTORY. It cannot miss a suite.
/// * `cargo test -p alms-gateway` -> the hand-written `#[test]` functions
///   above, one per suite. Those carry the per-suite regression notes that
///   make a failure legible, which is why they are a list and not a loop —
///   but a list is exactly what drifts.
///
/// It had already drifted three times when this guard was written:
/// `debug-mode-patch.test.mjs` (added 2026-05-09), `session-owner.test.mjs`
/// (2026-07-09) and `agent-events-global-feed.test.mjs` (2026-07-13) sat on
/// disk with no `run_node_test` call, so they ran under NEITHER runner — 22
/// tests of coverage that could not fail. Nothing reported it, because
/// "nobody runs this file" has no failure mode of its own.
///
/// So: the directory is the single source of truth, and this test is what
/// binds the list to it. Every `*.test.mjs` on disk must have a registration,
/// and every registration must name a file that exists. Adding a suite without
/// registering it now fails cargo, by name.
///
/// Implementation note: the registered set is parsed out of THIS FILE's own
/// source via `include_str!`, so it cannot go stale relative to the tests it
/// describes.
///
/// WHAT THIS GUARD DOES NOT CLAIM (Tim, PR #9 F2). It binds the LIST to the
/// directory, not the EXECUTION to the list. A registration proves a suite is
/// named here, not that cargo runs it, and three things satisfy the former
/// while defeating the latter:
///
/// * the whole `#[test] fn` commented out — CLOSED below: registrations on
///   comment lines are not counted, so the suite reads as unregistered and
///   this test fails;
/// * an `ignore` attribute on a registered fn — CLOSED below by a scan;
/// * a `#[cfg(...)]`-gated fn — NOT closed. Distinguishing a disabled suite
///   from a legitimate platform gate needs real parsing, and a blanket ban on
///   `#[cfg` here would be a false positive waiting to happen. There are none
///   in this file today; if one appears, teach this guard about it.
///
/// None of the three is darkness — `_run-all.mjs` still runs the suite off the
/// directory — but each re-opens issue #7's asymmetry with the runners
/// swapped, which is precisely the shape worth naming rather than leaving to
/// be rediscovered.
///
/// Parse note: the scan is a plain substring match, so the marker is assembled
/// rather than written literally (otherwise the guard's own line would be a
/// registration), and this doc comment deliberately does not spell it out.
#[test]
fn every_ui_test_file_has_a_cargo_test() {
    const THIS_FILE: &str = include_str!("ui_behavior.rs");
    // Assembled, not written literally, so this line is not itself a match.
    let marker = format!("run_node_test{}", "(\"");

    // A commented-out `#[test] fn` leaves its registration behind as a comment.
    // Counting it would let a disabled suite still read as registered (F2), so
    // comment lines are skipped — which makes disabling a suite that way fail
    // this test with "exists on disk but nothing names it", the correct
    // complaint.
    let mut registered: Vec<String> = Vec::new();
    for line in THIS_FILE.lines() {
        if line.trim_start().starts_with("//") {
            continue;
        }
        let Some(idx) = line.find(marker.as_str()) else {
            continue;
        };
        let rest = &line[idx + marker.len()..];
        if let Some(end) = rest.find('"') {
            registered.push(rest[..end].to_string());
        }
    }
    registered.sort();
    registered.dedup();
    assert!(
        !registered.is_empty(),
        "parsed zero registrations out of this file — the guard would pass \
         vacuously, so the parse itself must have broken",
    );

    // An ignored suite is a registration that runs nothing: the same "test
    // that cannot fail" this whole file is about. There are none today.
    //
    // The needle is assembled, and no prose above or below writes the
    // attribute out in full — otherwise this scan matches its own explanation
    // and the guard fails on a clean tree. (It did, on the first attempt. Same
    // self-reference hazard as the registration marker: a test that reads its
    // own source has to keep its evidence and its commentary apart.)
    let ignore_attr = format!("#[{}]", "ignore");
    let ignored_line = THIS_FILE
        .lines()
        .find(|line| !line.trim_start().starts_with("//") && line.contains(&ignore_attr));
    assert!(
        ignored_line.is_none(),
        "an ignore attribute appeared in ui_behavior.rs ({}). A \
         registered-but-ignored suite satisfies this guard while running \
         nothing under cargo, which re-opens issue #7 with the runners \
         swapped — npm would still run it. Remove the suite properly, or teach \
         this guard which registration is allowed to be skipped and why.",
        ignored_line.unwrap_or("").trim(),
    );

    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("ui");
    let mut on_disk: Vec<String> = std::fs::read_dir(&dir)
        .unwrap_or_else(|e| panic!("cannot read {}: {e}", dir.display()))
        .filter_map(|entry| {
            let name = entry.ok()?.file_name().to_string_lossy().into_owned();
            name.ends_with(".test.mjs").then_some(name)
        })
        .collect();
    on_disk.sort();
    assert!(
        !on_disk.is_empty(),
        "found no *.test.mjs suites in {} — refusing to pass vacuously",
        dir.display(),
    );

    let unregistered: Vec<&String> = on_disk
        .iter()
        .filter(|name| !registered.contains(name))
        .collect();
    assert!(
        unregistered.is_empty(),
        "these suites exist in tests/ui/ but nothing in ui_behavior.rs names \
         them, so `cargo test` never runs them: {unregistered:?}\n\
         Add a `#[test]` here, with a note on what it pins. \
         `npm run ui:test:behavior` already runs them — that asymmetry is \
         issue #7, and this guard exists to stop it recurring.",
    );

    let missing: Vec<&String> = registered
        .iter()
        .filter(|name| !on_disk.contains(name))
        .collect();
    assert!(
        missing.is_empty(),
        "these files are registered in ui_behavior.rs but do not exist in \
         tests/ui/: {missing:?}\n\
         A renamed or deleted suite still needs its registration removed.",
    );
}
