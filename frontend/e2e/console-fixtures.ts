/**
 * A populated console for browser tests: three agents, every session type,
 * and a transcript that exercises each kind of row the work area can draw.
 *
 * Everything is served by `page.route`. No gateway and no LLM provider is
 * contacted.
 */
import type { Page } from "@playwright/test";

import { settingsFixture } from "./fixtures";

export const ATLAS = "11111111-1111-4111-8111-111111111111";
export const HEPH = "11111111-1111-4111-8111-111111111112";
export const TIM = "11111111-1111-4111-8111-111111111113";

export const CHAT = "22222222-2222-4222-8222-222222222201";
export const CHAT_OLD = "22222222-2222-4222-8222-222222222202";
export const DM = "22222222-2222-4222-8222-222222222203";
export const JOB = "22222222-2222-4222-8222-222222222204";
export const NOTIF = "22222222-2222-4222-8222-222222222205";
export const SUBAGENT = "22222222-2222-4222-8222-222222222206";
export const HEPH_CHAT = "22222222-2222-4222-8222-222222222207";

export const RUN = "33333333-3333-4333-8333-333333333301";
export const RUN_DONE = "33333333-3333-4333-8333-333333333302";
export const APPROVAL = "44444444-4444-4444-8444-444444444401";

const T0 = Date.parse("2026-12-18T09:12:00Z");
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();

function session(id: string, agentId: string, contextId: string, type: string, extra: object = {}) {
  return {
    id,
    agent_id: agentId,
    context_id: contextId,
    session_type: type,
    has_active_run: false,
    created_at: at(0),
    updated_at: at(0),
    ...extra,
  };
}

const SESSIONS = [
  session(CHAT, ATLAS, "fix-flaky-sse-test", "chat", { has_active_run: true }),
  session(CHAT_OLD, ATLAS, "release-notes-0.2.4", "chat"),
  session(SUBAGENT, ATLAS, `subagent_${ATLAS}_reviewer`, "subagent", {
    agent_name: "reviewer",
    parent_session_id: CHAT,
    parent_agent_id: ATLAS,
  }),
  session(HEPH_CHAT, HEPH, "landlock-rules", "chat"),
  session(DM, ATLAS, "dm:atlas:heph", "dm", { participants: ["atlas", "heph"] }),
  session(NOTIF, ATLAS, "notifications", "notification", { agent_name: "atlas" }),
  session(JOB, HEPH, "job_9f3c2a7e11", "job"),
];

function settings() {
  const value = settingsFixture(ATLAS);
  const base = value.agents[0];
  value.agents = [
    { ...base, id: ATLAS, name: "atlas", is_default: true },
    { ...base, id: HEPH, name: "heph", is_default: false },
    { ...base, id: TIM, name: "tim", is_default: false },
  ];
  value.model = "anthropic/claude-haiku-5.5";
  value.provider = "openrouter";
  value.llm_providers = ["openrouter", "anthropic", "openai", "gemini"];
  // What a running gateway reports, so the Settings dialog shows real choices.
  value.context.strategy = "truncate";
  value.tools.shell_policy = "sandboxed";
  value.tools.sandbox_root = ".";
  value.tools.enabled = [
    "shell",
    "fs_read",
    "fs_write",
    "fs_edit",
    "fs_grep",
    "http_get",
    "send_message",
    "invoke_agent",
    "workspace_write",
  ];
  return value;
}

let seq = 0;
function text(role: string, content: string, minute: number, metadata?: object) {
  return { role, type: "text", content, timestamp: at(minute), ...(metadata ? { metadata } : {}) };
}
function call(tool: string, params: object, minute: number, result: unknown, ok = true) {
  const id = `call_${++seq}`;
  return [
    {
      role: "assistant",
      type: "tool_call",
      tool,
      params,
      timestamp: at(minute),
      metadata: { tool_call_id: id, run_id: RUN_DONE },
    },
    {
      role: "tool",
      type: "tool_result",
      tool_id: id,
      result,
      ok,
      timestamp: at(minute),
      metadata: { tool_call_id: id },
    },
  ];
}

function chatMessages() {
  seq = 0;
  return [
    text(
      "user",
      "The SSE golden test for run_cancelled fails about one run in five on CI. Find out why and fix it. Don't touch the event log format.",
      0,
    ),
    text(
      "assistant",
      "I'll start by reproducing it locally, then look at how the test waits for the terminal event.",
      1,
      {
        reasoning_blocks: [
          {
            text: "A one-in-five failure points at ordering rather than logic. The cancel path publishes run_cancelled from a different task than the one draining tool output, so the test may be reading the stream before the final frame is flushed.",
          },
        ],
      },
    ),
    ...call(
      "shell",
      { command: "cargo test -p alms-gateway --test sse_golden run_cancelled -- --nocapture" },
      2,
      {
        stdout:
          "running 1 test\ntest run_cancelled_emits_terminal_event ... ok\n\ntest result: ok. 1 passed; 0 failed",
        stderr: "",
        exit_code: 0,
      },
    ),
    ...call(
      "fs_read",
      { path: "crates/alms-gateway/tests/sse_golden.rs", offset: 210, limit: 60 },
      3,
      {
        content:
          '    let frames = collect_until(&mut stream, |f| f.event == "run_cancelled").await;\n    assert_eq!(frames.last().unwrap().event, "run_cancelled");',
      },
    ),
    ...call(
      "fs_grep",
      { pattern: "run_cancelled", path: "crates/alms-gateway/src", output_mode: "content" },
      3,
      {
        matches: [],
      },
    ),
    ...call(
      "shell",
      {
        command:
          "for i in $(seq 1 40); do cargo test -q -p alms-gateway --test sse_golden run_cancelled || break; done",
      },
      5,
      {
        stdout: "",
        stderr:
          'thread \'run_cancelled_emits_terminal_event\' panicked at tests/sse_golden.rs:231:\nassertion `left == right` failed\n  left: "tool_end"\n right: "run_cancelled"',
        exit_code: 101,
      },
      false,
    ),
    text(
      "assistant",
      "Reproduced on the 14th iteration. The test stops collecting at the first frame it sees after the cancel request, but a `tool_end` for the tool that was running can still arrive before `run_cancelled`.\n\nThe event log is correct. The test's wait condition is wrong:\n\n```rust\nlet frames = collect_until(&mut stream, |f| f.event == \"run_cancelled\").await;\n```\n\n- `collect_until` returns on timeout as well as on a match\n- the timeout is 50 ms, which a loaded CI runner exceeds\n\nI'll raise the timeout and make a timeout fail loudly instead of returning a short list.",
      6,
    ),
    text("system", "Subagent reviewer finished", 8, {
      synthetic: true,
      type: "subagent_completion",
      subagent_name: "reviewer",
      task_description:
        "Check whether any other golden test uses collect_until with the same assumption.",
      status: "done",
      tool_count: 6,
      duration_ms: 48_200,
      session_id: SUBAGENT,
      summary:
        "Three other tests use collect_until. Two match on a terminal event and share the bug; one matches on the first token_delta and is fine.",
    }),
    ...call(
      "fs_edit",
      {
        path: "crates/alms-gateway/tests/sse_golden.rs",
        old_string: 'collect_until(&mut stream, |f| f.event == "run_cancelled")',
        new_string:
          'collect_until_or_panic(&mut stream, TERMINAL_WAIT, |f| f.event == "run_cancelled")',
      },
      9,
      { replacements: 1 },
    ),
    text(
      "assistant",
      "The edit is in. Running the loop again needs the shell, and this time it also rewrites the golden snapshots.",
      10,
    ),
  ];
}

/** A finished session that went badly: every non-happy row in one place. */
function oldChatMessages() {
  return [
    text("user", "Draft the 0.2.4 release notes from the changelog.", -205),
    text("system", "History was compacted: 41 older messages were summarised.", -204, {
      synthetic: true,
      type: "run_warning",
      code: "CONTEXT_COMPACTED",
    }),
    text("assistant", "Reading the changelog now.", -203),
    text("system", "Run failed", -200, {
      synthetic: true,
      kind: "error",
      error_kind: "LLM_ERROR",
      error: "LLM request failed: 429 rate limited by openrouter. Retry after 60s.",
    }),
    text("system", "", -200, {
      synthetic: true,
      type: "run_boundary",
      status: "failed",
      error: "LLM request failed: 429 rate limited",
    }),
    text(
      "system",
      "[Scheduled job completed] nightly-ci\nmake ci passed on develop at cfd4d76c. 526 behaviour tests, 0 failures.",
      -140,
      {
        synthetic: true,
        type: "job_notification",
        job_status: "success",
        job_session_uuid: JOB,
      },
    ),
    text("system", "DM ended", -120, {
      synthetic: true,
      type: "dm_ended_notification",
      peer: "heph",
      reason: "completed",
    }),
  ];
}

function dmMessages() {
  return [
    // Stored from atlas's side: its own turns are `assistant`, the peer's
    // arrive as `user` rows tagged with the sender.
    text(
      "assistant",
      "Are you changing anything under `crates/alms-gateway/tests/` today? I'm about to edit `sse_golden.rs`.",
      0,
    ),
    text(
      "user",
      "Not today. I'm in `alms-sandbox` on the Landlock rules. The golden tests are yours.",
      1,
      {
        message_type: "dm",
        from_agent: "heph",
      },
    ),
    text(
      "assistant",
      "Good. I'll ping you when it lands, since your branch will need the new helper.",
      2,
    ),
  ];
}

/**
 * A long finished session: the kind of content that shows whether the
 * transcript has a rhythm. A run of nine tool calls, then a report with
 * headings, nested lists, a table, a quote and code, then a second turn.
 */
function reportMessages() {
  seq = 100;
  const files = [
    "crates/alms-sandbox/src/landlock.rs",
    "crates/alms-sandbox/src/shell.rs",
    "crates/alms-sandbox/src/fs_read.rs",
    "crates/alms-sandbox/src/fs_write.rs",
    "crates/alms-sandbox/src/registry.rs",
    "docs/security-model.md",
  ];
  return [
    text(
      "user",
      "Audit the Landlock rules against docs/security-model.md section 4.4 and tell me where the code and the document disagree.",
      -90,
    ),
    text("assistant", "I'll read the rules and the document side by side.", -89, {
      reasoning_blocks: [
        {
          text: "Section 4.4 makes three claims: the shell is confined to the project root, writes outside it fail closed, and the ruleset is applied before exec. Each needs a line of code to point at.",
        },
      ],
    }),
    ...files.flatMap((path, i) => call("fs_read", { path }, -88 + i, { content: `// ${path}` })),
    ...call(
      "fs_grep",
      { pattern: "restrict_self", path: "crates/alms-sandbox/src", output_mode: "content" },
      -81,
      { matches: [] },
    ),
    ...call("shell", { command: "cargo test -p alms-sandbox landlock -- --nocapture" }, -80, {
      stdout: "test result: ok. 14 passed; 0 failed",
      stderr: "",
      exit_code: 0,
    }),
    ...call(
      "shell",
      { command: "cargo test -p alms-sandbox --test landlock_escape" },
      -78,
      { stdout: "", stderr: "error: no test target named `landlock_escape`", exit_code: 101 },
      false,
    ),
    text(
      "assistant",
      [
        "# Landlock audit",
        "",
        "The code matches section 4.4 on two of its three claims. The third is true on Linux 6.2 and later only, and the document does not say so.",
        "",
        "## What matches",
        "",
        "- **Shell confinement.** `shell.rs` canonicalises the working directory and refuses anything outside the project root before it builds the ruleset.",
        "- **Fail closed.** A ruleset that cannot be created is an error, not a warning:",
        "  - `landlock.rs` returns `SandboxError::Unavailable`",
        "  - the tool call fails and the run continues",
        "- **Ordering.** `restrict_self` runs in the child, after fork and before exec.",
        "",
        "## Where they disagree",
        "",
        "1. The document says writes outside the root fail on every kernel. On kernels older than 6.2 the `TRUNCATE` right does not exist, so truncating an existing file outside the root is not blocked.",
        "2. The document lists `/tmp` as writable. The code allows the per-run scratch directory only.",
        "3. `fs_write` is described as going through Landlock. It does not: it relies on path canonicalisation alone.",
        "",
        "### Kernel support",
        "",
        "| Kernel | ABI | Truncate blocked | Network rules |",
        "| --- | --- | --- | --- |",
        "| 5.13 | 1 | no | no |",
        "| 6.2 | 3 | yes | no |",
        "| 6.7 | 4 | yes | yes |",
        "",
        "The check that decides this is short:",
        "",
        "```rust",
        "let abi = ABI::new_current();",
        "if abi < ABI::V3 {",
        '    tracing::warn!("landlock: truncate is not restricted on this kernel");',
        "}",
        "```",
        "",
        '> Section 4.4: "Any write outside the project root is denied by the kernel."',
        "",
        "That sentence is the one to change.",
        "",
        "## Suggested next steps",
        "",
        "- Reword 4.4 to name the minimum kernel.",
        "- Decide whether `/tmp` should be writable, then make the code and the document agree.",
        "",
        "### Check a host",
        "",
        "```sh",
        "uname -r",
        "```",
        "",
        "## Open questions",
        "",
        "| Question | Owner |",
        "| --- | --- |",
        "| Should `/tmp` be writable? | atlas |",
        "",
        "---",
        "",
        "I have not changed any file.",
      ].join("\n"),
      -76,
    ),
    text("system", "", -76, { synthetic: true, type: "run_boundary", status: "completed" }),
    text("user", "Reword 4.4 then. Leave /tmp for a separate change.", -60),
    ...call(
      "fs_edit",
      {
        path: "docs/security-model.md",
        old_string: "Any write outside the project root is denied by the kernel.",
        new_string:
          "On Linux 6.2 and later, any write outside the project root is denied by the kernel.",
      },
      -59,
      { replacements: 1 },
    ),
    text(
      "assistant",
      "Done. Section 4.4 now names the minimum kernel, and says what older kernels still allow.\n\nThe `/tmp` line is unchanged.",
      -58,
    ),
  ];
}

/** A longer DM: several turns each way, with work in between. */
function longDmMessages() {
  seq = 200;
  return [
    ...dmMessages(),
    text(
      "user",
      "Before you land it: does the helper panic or return an error on timeout? My tests match on the error text.",
      3,
      { message_type: "dm", from_agent: "heph" },
    ),
    ...call(
      "fs_read",
      { path: "crates/alms-gateway/tests/sse_golden.rs", offset: 40, limit: 30 },
      4,
      {
        content: "async fn collect_until_or_panic(...)",
      },
    ),
    text(
      "assistant",
      "It panics, with the frames it did collect in the message:\n\n```\ntimed out after 2s waiting for run_cancelled; saw: tool_end\n```\n\nTwo things for your branch:\n\n- match on `timed out after`, not the whole line\n- the wait is `TERMINAL_WAIT`, which you can override per test",
      5,
    ),
    text("user", "That works. I'll rebase once it's on develop.", 6, {
      message_type: "dm",
      from_agent: "heph",
    }),
    text("assistant", "It's on develop now, at `21654573`.", 30),
  ];
}

const RUNS = [
  {
    run_id: RUN,
    session_id: CHAT,
    agent_id: ATLAS,
    status: "running",
    lifecycle_revision: 3,
    started_at: at(10),
    ended_at: null,
    usage: null,
    ts: at(10),
    job_id: null,
  },
];

const AGENT_RUNS = [
  {
    run_id: RUN,
    session_id: CHAT,
    status: "running",
    session_type: "chat",
    trigger: "user",
    context_id: "fix-flaky-sse-test",
    ts: at(10),
    duration_ms: null,
    tool_call_count: 5,
    usage: null,
  },
  {
    run_id: RUN_DONE,
    session_id: CHAT,
    status: "completed",
    session_type: "chat",
    trigger: "user",
    context_id: "fix-flaky-sse-test",
    ts: at(0),
    duration_ms: 412_000,
    tool_call_count: 5,
    usage: { prompt_tokens: 48_210, completion_tokens: 1_904, reasoning_tokens: 640 },
  },
  {
    run_id: "33333333-3333-4333-8333-333333333303",
    session_id: DM,
    status: "completed",
    session_type: "dm",
    trigger: "dm",
    context_id: "dm:atlas:heph",
    ts: at(-30),
    duration_ms: 9_300,
    tool_call_count: 1,
    usage: { prompt_tokens: 6_120, completion_tokens: 210 },
  },
  {
    run_id: "33333333-3333-4333-8333-333333333304",
    session_id: CHAT_OLD,
    status: "failed",
    session_type: "chat",
    trigger: "user",
    context_id: "release-notes-0.2.4",
    ts: at(-200),
    duration_ms: 61_000,
    tool_call_count: 2,
    usage: { prompt_tokens: 12_004, completion_tokens: 380 },
  },
  {
    run_id: "33333333-3333-4333-8333-333333333305",
    session_id: JOB,
    status: "cancelled",
    session_type: "job",
    trigger: "scheduled",
    context_id: "job_9f3c2a7e11",
    ts: at(-400),
    duration_ms: 2_000,
    tool_call_count: 0,
    usage: null,
  },
];

const TIMELINE = [
  {
    timestamp: at(10),
    event_type: "run_started",
    session_id: CHAT,
    session_type: "chat",
    context_id: "fix-flaky-sse-test",
    run_id: RUN,
    summary: "",
  },
  {
    timestamp: at(9),
    event_type: "tool_call",
    session_id: CHAT,
    session_type: "chat",
    context_id: "fix-flaky-sse-test",
    run_id: RUN_DONE,
    summary: "fs_edit crates/alms-gateway/tests/sse_golden.rs",
    metadata: { tool_name: "fs_edit" },
  },
  {
    timestamp: at(6),
    event_type: "run_completed",
    session_id: CHAT,
    session_type: "chat",
    context_id: "fix-flaky-sse-test",
    run_id: RUN_DONE,
    summary: "Reproduced on the 14th iteration.",
  },
  {
    timestamp: at(0),
    event_type: "message_received",
    session_id: CHAT,
    session_type: "chat",
    context_id: "fix-flaky-sse-test",
    summary: "The SSE golden test for run_cancelled fails about one run in five on CI.",
  },
  {
    timestamp: at(-30),
    event_type: "message_sent",
    session_id: DM,
    session_type: "dm",
    context_id: "dm:atlas:heph",
    summary: "Are you changing anything under crates/alms-gateway/tests/ today?",
  },
  {
    timestamp: at(-200),
    event_type: "run_failed",
    session_id: CHAT_OLD,
    session_type: "chat",
    context_id: "release-notes-0.2.4",
    summary: "LLM request failed: 429 rate limited",
  },
];

const JOBS = [
  {
    id: "55555555-5555-4555-8555-555555555501",
    agent_id: HEPH,
    prompt: "Run make ci on develop and DM atlas if anything fails.",
    schedule: { type: "recurring", cron: "0 7 * * *" },
    status: "active",
    next_run_at: at(1300),
    last_run_at: at(-140),
  },
  {
    id: "55555555-5555-4555-8555-555555555502",
    agent_id: ATLAS,
    prompt: "Summarise open PRs older than three days.",
    schedule: { type: "once", run_at: at(-600) },
    status: "failed",
    next_run_at: null,
    last_run_at: at(-600),
    terminal_reason: "retry_exhausted",
    retry_count: 3,
    last_error: "LLM request failed: 429 rate limited",
  },
];

const AUDIT = [
  {
    session_id: CHAT,
    run_id: RUN_DONE,
    tool: "fs_edit",
    decision: "allow",
    params: { path: "crates/alms-gateway/tests/sse_golden.rs" },
    result: null,
    error: null,
    timestamp: at(9),
  },
  {
    session_id: CHAT,
    run_id: RUN_DONE,
    tool: "shell",
    decision: "allow",
    params: { command: "cargo test -p alms-gateway --test sse_golden run_cancelled" },
    result: null,
    error: null,
    timestamp: at(2),
  },
  {
    session_id: CHAT,
    run_id: RUN_DONE,
    tool: "shell",
    decision: "deny",
    params: { command: "git push --force origin develop" },
    result: null,
    error: null,
    timestamp: at(1),
  },
];

export interface ConsoleOptions {
  /** Called with the decision when `POST /approvals/{id}` is issued. */
  readonly onDecision?: (decision: unknown) => void;
  /** Serve no pending approval and no active run. */
  readonly idle?: boolean;
  /**
   * Serve a run that is mid-flight with no approval pending: the session
   * stream delivers a running tool call and the start of a reply.
   */
  readonly live?: boolean;
  /** Tool and params of the pending approval, in place of the default shell call. */
  readonly approval?: { readonly tool: string; readonly params: Record<string, unknown> };
  /**
   * Kill the activity stream: serve it one frame that fails the contract
   * and carries no event id. With no cursor to resume from, the console
   * cannot skip the frame and reconcile, so it closes the stream and
   * declares live updates dead.
   */
  readonly streamsDown?: boolean;
  /**
   * How every event stream fails, read on each request so a test can heal
   * the gateway mid-run by setting `mode` back to null.
   *   "502"     the gateway answers with an error (EventSource: CLOSED)
   *   "refused" nothing is listening (EventSource: CONNECTING, and the
   *             browser retries by itself)
   */
  readonly streamFault?: { mode: "502" | "refused" | null };
  /**
   * Refuse `GET /sessions` while `refused` is true, read on each request.
   * With `streamFault` this is a gateway that is down for REST as well.
   */
  readonly sessionsFault?: { refused: boolean };
  /** Serve the longer DM transcript, with tool calls between the messages. */
  readonly longDm?: boolean;
  /** Stored values per agent id, merged over the `GET /agents` records. */
  readonly agentOverrides?: Record<string, Record<string, unknown>>;
  /** Called with the body of every `PATCH /settings`. Return a 422 error list to reject it. */
  readonly onSettingsPatch?: (body: unknown) => readonly string[] | void;
  /**
   * Refuse `GET /settings` and `GET /agents` while `refused` is true, read on
   * each request: a gateway that takes a save and then cannot be read back.
   */
  readonly readFault?: { refused: boolean };
  /** Called with the agent id and body of every `PUT /agents/{id}`. */
  readonly onAgentUpdate?: (id: string, body: unknown) => void;
  /** Called with the body of every `PUT /auth/keys`. */
  readonly onKeySet?: (body: unknown) => void;
  /** Called with the provider of every `DELETE /auth/keys/{provider}`. */
  readonly onKeyRemove?: (provider: string) => void;
}

/** Deep merge of a `PATCH /settings` body into the stored settings. */
function mergeInto(target: Record<string, unknown>, patch: Record<string, unknown>) {
  for (const [key, value] of Object.entries(patch)) {
    const current = target[key];
    if (isRecord(value) && isRecord(current)) mergeInto(current, value);
    else target[key] = value;
  }
}

/**
 * What the gateway does to a few values before it stores them: the summary
 * pair is trimmed and an empty half is unset, and a blank sandbox root is
 * cleared. `GET /settings` then reports the stored form, not the typed one.
 */
function normalizeStored(stored: Record<string, unknown>) {
  const context = stored.context;
  if (isRecord(context)) {
    for (const key of ["summary_model", "summary_provider"]) {
      const value = context[key];
      if (typeof value === "string") context[key] = value.trim() || null;
    }
  }
  const tools = stored.tools;
  if (isRecord(tools) && typeof tools.sandbox_root === "string") {
    tools.sandbox_root = tools.sandbox_root.trim();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const MASKED_KEY = "sk-or-...9f2c";

/**
 * What `PUT /agents/{id}` does to a stored record: an empty string or a
 * `clear_*` flag removes the value, and the Telegram token is kept as a
 * flag only.
 */
function applyAgentUpdate(record: Record<string, unknown>, body: Record<string, unknown>) {
  const next = { ...record };
  for (const [key, value] of Object.entries(body)) {
    if (key === "telegram_token") {
      next.has_telegram = value !== "";
    } else if (key.startsWith("clear_")) {
      delete next[key.slice("clear_".length)];
    } else if (value === "" && key !== "description") {
      delete next[key];
    } else {
      next[key] = value;
    }
  }
  return next;
}

function frame(id: number, event: string, data: object) {
  return `id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function liveFrames() {
  return [
    frame(1, "status", { run_id: RUN, phase: "executing_tools", detail: "shell", ts: at(11) }),
    frame(2, "tool_start", {
      run_id: RUN,
      tool_invocation_id: "live-1",
      tool: "shell",
      params: { command: "cargo test -p alms-gateway --test sse_golden" },
    }),
    frame(3, "tool_start", {
      run_id: RUN,
      tool_invocation_id: "live-2",
      tool: "fs_read",
      params: { path: "crates/alms-gateway/tests/golden/run_cancelled.sse" },
    }),
    frame(4, "tool_end", {
      run_id: RUN,
      tool_invocation_id: "live-2",
      ok: true,
      result: { content: "event: run_cancelled" },
      duration_ms: 12,
    }),
  ].join("");
}

/** Route every request the console makes to the fixtures above. */
export async function installConsole(page: Page, options: ConsoleOptions = {}) {
  const {
    onDecision,
    idle = false,
    live = false,
    approval,
    streamsDown = false,
    streamFault,
    sessionsFault,
    longDm = false,
    agentOverrides = {},
    onSettingsPatch,
    onAgentUpdate,
    onKeySet,
    onKeyRemove,
    readFault,
  } = options;
  let liveServed = false;
  // What the fixture gateway has stored: a save in a dialog changes it, and
  // the refetch that follows the save reads it back.
  const stored = settings() as Record<string, unknown>;
  const agentPatches: Record<string, Record<string, unknown>> = { ...agentOverrides };
  const storedKeys = new Set(["openrouter"]);
  const agentRecord = (a: { id: string; name: string; is_default: boolean }) => ({
    id: a.id,
    name: a.name,
    description: "",
    has_telegram: false,
    debug_mode: false,
    is_default: a.is_default,
    ...agentPatches[a.id],
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (path === "/settings" && method === "PATCH") {
      const body = request.postDataJSON() as Record<string, unknown>;
      const errors = onSettingsPatch?.(body);
      if (errors && errors.length > 0) {
        return route.fulfill({ status: 422, json: { errors } });
      }
      mergeInto(stored, body);
      normalizeStored(stored);
      return route.fulfill({ json: { status: "ok" } });
    }
    if (path === "/settings") {
      if (readFault?.refused) return route.abort("connectionrefused");
      return route.fulfill({ json: stored });
    }
    if (path === "/agents" && method === "GET") {
      if (readFault?.refused) return route.abort("connectionrefused");
      return route.fulfill({ json: { agents: settings().agents.map((a) => agentRecord(a)) } });
    }
    const agentPut = /^\/agents\/([^/]+)$/.exec(path);
    if (agentPut && method === "PUT") {
      const id = agentPut[1] ?? "";
      const body = request.postDataJSON() as Record<string, unknown>;
      onAgentUpdate?.(id, body);
      agentPatches[id] = applyAgentUpdate(agentPatches[id] ?? {}, body);
      const base = settings().agents.find((a) => a.id === id);
      return base
        ? route.fulfill({ json: agentRecord(base) })
        : route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "none" } } });
    }
    if (path === "/auth/keys" && method === "PUT") {
      const body = request.postDataJSON() as { provider: string };
      onKeySet?.(body);
      storedKeys.add(body.provider);
      return route.fulfill({ json: { ok: true, provider: body.provider, key: MASKED_KEY } });
    }
    const keyDelete = /^\/auth\/keys\/([^/]+)$/.exec(path);
    if (keyDelete && method === "DELETE") {
      const provider = keyDelete[1] ?? "";
      onKeyRemove?.(provider);
      storedKeys.delete(provider);
      return route.fulfill({ json: { ok: true, removed: true, provider } });
    }
    if (path === "/sessions" && method === "GET") {
      if (sessionsFault?.refused) return route.abort("connectionrefused");
      const agentId = url.searchParams.get("agent_id");
      const list = SESSIONS.map((s) => (idle ? { ...s, has_active_run: false } : s));
      return route.fulfill({
        json: { sessions: agentId ? list.filter((s) => s.agent_id === agentId) : list },
      });
    }
    const one = /^\/session\/([^/]+)$/.exec(path);
    if (one) {
      const found = SESSIONS.find((s) => s.id === one[1]);
      return route.fulfill({
        json: found ? (idle ? { ...found, has_active_run: false } : found) : {},
        status: found ? 200 : 404,
      });
    }
    const messages = /^\/sessions\/([^/]+)\/messages$/.exec(path);
    if (messages) {
      const id = messages[1];
      const list =
        id === CHAT
          ? chatMessages()
          : id === DM
            ? longDm
              ? longDmMessages()
              : dmMessages()
            : id === CHAT_OLD
              ? oldChatMessages()
              : id === HEPH_CHAT
                ? reportMessages()
                : [];
      return route.fulfill({ json: { messages: list, last_event_id: null } });
    }
    if (path.endsWith("/tool-calls")) {
      return route.fulfill({ json: { session_id: path.split("/")[2], tool_calls: [] } });
    }
    if (path === "/runs" && method === "GET") {
      if (url.searchParams.get("agent_id")) {
        return route.fulfill({
          json: { runs: idle ? AGENT_RUNS.filter((r) => r.status !== "running") : AGENT_RUNS },
        });
      }
      const sessionId = url.searchParams.get("session_id");
      return route.fulfill({ json: { runs: !idle && sessionId === CHAT ? RUNS : [] } });
    }
    if (/^\/runs\/[^/]+\/(reasoning|text)$/.test(path)) {
      return route.fulfill({
        status: 404,
        json: { error: { code: "NOT_FOUND", message: "none" } },
      });
    }
    if (path === "/approvals" && method === "GET") {
      const pending = !idle && !live && url.searchParams.get("session_id") === CHAT;
      return route.fulfill({
        json: {
          approvals: pending
            ? [
                {
                  approval_id: APPROVAL,
                  run_id: RUN,
                  tool: approval?.tool ?? "shell",
                  params: approval?.params ?? {
                    command:
                      "UPDATE_GOLDEN=1 cargo test -p alms-gateway --test sse_golden && git add crates/alms-gateway/tests/golden",
                  },
                  requested_at: at(10),
                },
              ]
            : [],
        },
      });
    }
    if (/^\/approvals\/[^/]+$/.test(path) && method === "POST") {
      onDecision?.(request.postDataJSON());
      return route.fulfill({ json: { ok: true } });
    }
    if (/^\/agents\/[^/]+\/timeline$/.test(path)) {
      return route.fulfill({
        json: {
          agent_id: ATLAS,
          agent_name: "atlas",
          events: TIMELINE,
          pagination: { limit: 50, has_more: false, next_before: null },
        },
      });
    }
    if (/^\/agents\/[^/]+\/workspace\/[^/]+$/.test(path) && method === "PUT") {
      return route.fulfill({ json: { ok: true, file: path.split("/").pop() } });
    }
    if (/^\/agents\/[^/]+\/workspace$/.test(path)) {
      return route.fulfill({
        json: {
          agent_id: ATLAS,
          files: {
            "personality.md":
              "# atlas\n\nCoordinator. Plans the work, hands it out, checks it came back right.",
            "goals.md": "- Keep develop green\n- Land the v0.2.4 DM fixes",
            "memories.md": "- 2026-12-11: golden tests are sensitive to CI load.",
            "user.md": "Prefers short reports with the PR link first.",
          },
        },
      });
    }
    if (path === "/jobs" && method === "GET") return route.fulfill({ json: { jobs: JOBS } });
    if (path === "/audit") return route.fulfill({ json: { events: AUDIT } });
    if (path === "/auth/keys" && method === "GET") {
      return route.fulfill({
        json: {
          keys: ["openai", "anthropic", "openrouter", "gemini", "telegram"].map((provider) => ({
            provider,
            configured: storedKeys.has(provider),
            key: storedKeys.has(provider) ? MASKED_KEY : null,
            source: storedKeys.has(provider) ? "secrets" : "none",
          })),
        },
      });
    }
    if (live && path === `/sessions/${CHAT}/events` && !liveServed) {
      liveServed = true;
      return route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        headers: { "cache-control": "no-cache" },
        body: liveFrames(),
      });
    }
    if (path.includes("/events")) {
      if (streamFault?.mode === "502") return route.fulfill({ status: 502, body: "" });
      if (streamFault?.mode === "refused") return route.abort("connectionrefused");
      if (streamsDown && path === "/events/session-activity") {
        return route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          headers: { "cache-control": "no-cache" },
          body: "event: session_activity_started\ndata: {}\n\n",
        });
      }
      return route.fulfill({ status: 200, contentType: "text/event-stream", body: "" });
    }
    return route.continue();
  });
}
