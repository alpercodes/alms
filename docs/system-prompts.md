# System Prompts

All developer-controlled system prompts live in `crates/alms-runtime/prompts/` as
Markdown files, embedded at compile time via `include_str!()`. They are not
user-editable at runtime; user-facing customization happens through the workspace
files (`personality.md`, `goals.md`, `memories.md`, `user.md`).

## Prompt Files

| File | Purpose | Used By |
|------|---------|---------|
| `initial.md` | Base system prompt for all top-level agents. Sets the agent's default behavior and mentions the `alms --help` CLI discovery hint. | `AgentConfig::default()` in `crates/alms-runtime/src/agent/types.rs` |
| `tool_loop.md` | Continuation prompt appended to the system message after tool results. Tells the LLM to analyze results and decide whether to use more tools or respond. | `SystemPrompts::default()` in `crates/alms-runtime/src/agent/types.rs` |
| `bootstrap.md` | First-time agent onboarding prompt. Replaces the initial prompt on human-started runs when `personality.md` does not exist. Guides the agent through an interview to populate workspace files. | `AgentWorkspace::bootstrap_prompt()` in `crates/alms-runtime/src/workspace.rs` |
| `dm_recipient.md` | Template appended to the system prompt when the agent receives a direct message. Explains the implicit-reply contract (#1154): the final message text is delivered to the peer automatically. Also says the recipient sees only what the peer wrote in the DM, and to check that a hard-to-undo or shared-state action (committing, staging, pushing, deleting files) was asked for. Contains a `{peer}` placeholder replaced at runtime with the sender's name. | `build_context_with_budget()` in `crates/alms-runtime/src/agent/context.rs` |
| `subagent.md` | Default system prompt for ephemeral (unnamed) subagents spawned via `invoke_agent`. | `DEFAULT_SUBAGENT_PROMPT` constant in `crates/alms-coordinator/src/lib.rs` |
| `summarizer.md` | System prompt for the sliding-summary LLM call that compresses old conversation history into a rolling summary. | `maybe_summarize()` in `crates/alms-runtime/src/agent/context.rs` |
| `session_summarizer.md` | System prompt for the episodic memory LLM call that generates cross-session summaries after each run (on a DM session, once per burst of runs, the turns rendered in order as message/reply pairs, first and newest kept when a batch is long). Focus on *what was accomplished*, not how. 1-3 sentences, past tense. | `generate_llm()` in `crates/alms-runtime/src/episodic.rs` |
| `dm_summarizer.md` | DM-specific instruction prepended to the summarizer transcript. Tells the LLM to preserve per-agent attribution and to name every agent, never "you": the rolling summary is shared by both participants, and each reader is told which name is its own when the summary block is rendered. Contains a `{transcript}` placeholder. | `maybe_summarize()` in `crates/alms-runtime/src/agent/context.rs` |
| `dm_empty_reply_retry.md` | Nudge injected when a peer-triggered DM run is about to end with no deliverable reply text (#1154 implicit replies). Tells the agent its final message text IS the reply, or to use `ignore_message` to end. | `DM_EMPTY_REPLY_RETRY_MSG` in `crates/alms-runtime/src/agent/dm.rs` |
| `dm_ended_with_history.md` | DM conversation ended notification template with embedded transcript. Contains `{reason}`, `{own_turns_note}`, `{history}` and `{own_actions}` placeholders. The transcript labels the reader's own lines `You ({name})`. `{own_actions}` is a `Your actions there:` list of the reader's own tool calls in the conversation that just ended (one line each: `send_message` recipient and excerpt; written and edited paths; shell commands, background starts and task checks; subagent tasks; `ended the conversation`; consecutive read-only lookups counted on one line). `send_message` lines are marked `(not delivered: …)` when the result says the message was not delivered, or `(outcome not recorded)` when there is no result row; other lines are marked `(failed: …)`, `(denied)` or `(exit N)` by the runtime's own success rule. At most 1,500 bytes, newest kept, built by `format_own_dm_actions()` in `crates/alms-gateway/src/runs/dm_own_actions.rs`. The peer's tool calls are never read. Empty when the reader made none. Left out of the no-history fallback. | `format_dm_ended_notification()` in `crates/alms-gateway/src/runs/notifications.rs` |
| `dm_ended_own_turns_note.md` | The `{own_turns_note}` paragraph: what follows is the reader's own work from that conversation's turns, which this chat's history does not contain, and it should rely on it as its own record. Points at `read_messages(from: "<peer>")` for the full conversation. Contains `{own_record}`, `{missing_actions}` and `{peer}` placeholders. `{own_record}` is one of three sentences in `notifications.rs` naming exactly what is present: the `You ({name})` lines, the `Your actions there` list, or both. `{missing_actions}` says the reader's tool calls could not be loaded, when that happened. Left out unless a transcript line is marked as the reader's or the reader has an actions list. | `format_dm_ended_notification()` in `crates/alms-gateway/src/runs/notifications.rs` |
| `dm_ends_report.md` | The one report run for an agent's sibling DMs from the same chat, used instead of `dm_ended_with_history.md` when ends were held until the last sibling ended (see `docs/api.md`, `dm_conversation_ended`). Contains `{sections}`, `{still_open_note}` and `{self_name}` placeholders, filled in one pass. `{sections}` has one `--- Conversation with "<peer>" (ended HH:MM UTC) ---` section per ended DM, oldest end first: the reason sentence, the transcript bounded to that conversation (the reader's lines marked `You ({name})`), and the reader's `Your actions there:` list. A section whose conversation cannot be located says so and points at `read_messages`. The transcripts share 12,000 bytes, at least 1,500 each; each actions list keeps the 1,500-byte cap. `{still_open_note}` names the DMs still open when a hold reached its 20-minute deadline, the conversation cut short when an interrupted end released the held ones, or the conversation reported in a scheduled job when a job-routed end released them; empty otherwise. The fixed text asks the agent to check current state before stating it, to follow up on anything a peer said it would still do, then to report the outcome. | `format_dm_ends_report()` in `crates/alms-gateway/src/runs/dm_holds.rs` |
| `dm_ended_no_history.md` | Fallback DM conversation ended notification when history is unavailable. Contains `{reason}` and `{from}` placeholders. Points agent to `read_messages`. | `format_dm_ended_notification()` in `crates/alms-gateway/src/runs/notifications.rs` |
| `subagent_completed.md` | Background subagent completion notification template. Contains `{label}`, `{status}`, `{summary}`, and `{follow_up}` placeholders. | `format_completion_notification()` in `crates/alms-gateway/src/runs/notifications.rs` |
| `subagent_cancelled.md` | Notification for a background subagent the operator cancelled directly (#121). Says the cancel was deliberate and that the parent should not re-run it or redo its work unless the operator asks. Contains `{label}` and `{session_id}` placeholders. | `format_directly_cancelled_notification()` in `crates/alms-gateway/src/runs/notifications.rs` |

## When Each Prompt Is Used

### `initial.md` -- Default Agent Runs

Every `AgentConfig::default()` loads `initial.md` as `system_prompt`. This is the
prompt used for normal HTTP runs and Telegram-triggered runs when the agent already
has workspace files.

**Code path**: `AgentConfig::default()` -> `include_str!("../prompts/initial.md")`

### `bootstrap.md` -- First-Time Agent Setup

When a named agent has no `personality.md` file (detected by
`AgentWorkspace::needs_bootstrap()`), the gateway replaces the initial system prompt
with the bootstrap prompt on runs a human started. This happens in two places:

1. Gateway runs (`execute_run`): `crates/alms-gateway/src/runs/lifecycle.rs` -- `execute_run()` checks
   `workspace.needs_bootstrap()` before creating the runtime, and only for runs
   with `is_system_triggered == false` (a `POST /runs`). Peer DM turns, notification
   runs, scheduled jobs and job-episode continuations keep the agent's normal
   prompt: the bootstrap prompt asks the agent to interview "the user", and those
   runs have none (#174).
2. Telegram runs: `crates/alms-gateway/src/gateway.rs` -- the Telegram polling
   loop checks the same condition. Every run there answers a Telegram message.

The condition is "no `personality.md`", not "first run": an agent whose interview
never writes the file gets the bootstrap prompt on every human-started run.

**Code path**: `AgentWorkspace::bootstrap_prompt()` -> `include_str!("../prompts/bootstrap.md")`

### `tool_loop.md` -- After Tool Execution

When the LLM returns tool calls and the agent loop processes them, the system
message is updated before the next LLM call. The tool loop prompt is appended to the
initial prompt (not replacing it), so the agent retains its identity while getting
continuation guidance.

**Code path**: `agent_loop()` in `agent/loop_impl.rs` -- after processing tool results, the
system message at `messages[0]` is rebuilt by `rebuild_system_prompt_for_tool_loop_with_budget()`
with the workspace byte budget captured by `build_context_with_budget()`:
```
assemble_system_prompt_with_budget(initial_prompt, run_workspace_budget)
    + "\n\n" + tool_loop_prompt
```
i.e. the base prompt and workspace prefix are assembled first, then the
`tool_loop` continuation guidance is appended on top. For DM sessions the
DM addendum is appended last (see § "Prompt Assembly Order").

### `dm_recipient.md` -- Direct Message Sessions

When the context ID starts with `"dm:"`, the `build_context_with_budget()` method extracts the
peer agent's name and appends the DM addendum to the system prompt. The `{peer}`
placeholder in the template is replaced with the actual peer name.

**Code path**: `build_context_with_budget()` in `agent/context.rs` -- after assembling the base system
prompt with workspace prefix, if the context is a DM session. Additionally,
`agent_loop()` in `agent/loop_impl.rs` re-injects the addendum via the `dm_addendum()` helper on every
tool-loop system prompt rebuild, so the agent retains DM awareness across
tool-call iterations (see #346).

The recipient sees only the DM session -- not the sender's chat with the user,
its other DMs or any brief it was given. So the addendum says that and asks for a check before
hard-to-undo or shared-state actions, and the sender's side of the contract
lives in the `send_message` tool description (`crates/alms-tools/src/send_message.rs`),
which asks for self-contained messages that repeat the task and every user
constraint.

### `subagent.md` -- Ephemeral Subagents

When `invoke_agent` spawns an ephemeral (unnamed) subagent, the coordinator uses the
default subagent prompt as `system_prompt`. Named subagents also use this prompt by
default (their per-agent config does not override the system prompt).

**Code path**: `agent_config_for_subagent()` in `crates/alms-coordinator/src/lib.rs`

### `summarizer.md` -- Context Compression

When the context strategy is `"sliding-summary"` and enough new messages have
accumulated past the summary interval, the `maybe_summarize()` method calls the LLM
with the summarizer prompt to compress old messages into a rolling summary.

**Code path**: `maybe_summarize()` in `agent/context.rs` -- builds a separate LLM request
with the summarizer system prompt and a user message containing the transcript. The
result goes through the same output screen as the episodic summarizer's (below); a
refused one, or a reply with no `content` text, leaves the rolling summary and
`messages_covered` unchanged (#176).

### `session_summarizer.md` -- Episodic Memory Summaries

When `run_summary_mode` is set to `"llm"`, the gateway spawns a fire-and-forget task
after each successful run to generate a cross-session episodic summary. This task
builds a lightweight LLM request with the session summarizer prompt, the run input
(truncated to ~2000 chars), the agent's output (truncated to ~2000 chars), and the
existing summary (if any). The LLM produces a concise 1-3 sentence summary focused
on what was accomplished, not internal steps.

**Code path**: `generate_llm()` in `episodic.rs` -> `include_str!("../prompts/session_summarizer.md")`

**Key constraints**:
- Configurable output token limit via `context.summary_max_tokens` (default 1000). The higher default provides headroom for reasoning models that consume tokens on internal thinking before producing visible output.
- Uses `summary_model` if configured, otherwise falls back to the agent's default model
- Errors are logged and swallowed -- summary failure must never fail the run
- Summarizer input is sanitized: the run's extended-thinking trace is stripped from the assistant output via `strip_reasoning_from_output()` before either mode (heuristic or LLM) consumes it, so reasoning content can never leak into `session_summaries.summary` (#1098)
- Summarizer output is screened before it is persisted by `screen_summary_output()` (#176): only the response's `content` counts, never `reasoning_content`, and a completion that stopped at the cap (`finish_reason: length`) or is dominated by repeated tokens is refused with a `WARN` carrying `finish_reason`, `output_len` and `check`. The existing summary is kept; a session with none yet gets the heuristic line

## Prompt Assembly Order

The full system prompt seen by the LLM is assembled in layers, with the
foundational role/identity prompt first and agent-specific personalization
appended after it:

1. **Base prompt**: Either `initial.md` (normal runs) or `bootstrap.md` (first-time
   setup). This is the foundational role/identity prompt and always comes first.

2. **Workspace prefix** (optional): If the agent has a workspace attached,
   `build_system_prompt_prefix_with_budget_and_truncations()` reads workspace files and appends them after
   the base prompt: `{base_prompt}\n\n{workspace_prefix}`. The workspace files
   are concatenated in this internal order:
    - `personality.md` (head-windowed only when the run budget requires it)
    - `goals.md` (prefixed with `## Current Goals`, head-windowed only when the run budget requires it)
    - `user.md` (prefixed with `## About the User`, head-windowed only when the run budget requires it) — **conditional**: skipped for non-user-facing sessions (DM, subagent, job, notification, and episodic contexts) to save tokens
    - `memories.md` (prefixed with `## Memories`, a tail window of up to 4000 bytes — past the window the agent is shown the *most recent* bytes behind a leading truncation marker, not the oldest; see `agent-runtime-design.md` § "Size management")

   The runtime shares one workspace budget across these files for the duration of a run.
   It water-fills the available bytes across populated files, so short files use only
   what they need and identity files stay whole unless history headroom requires a window.
   `memories.md` gets a tail window of up to 4000 bytes. A partial file carries a marker.
   A partial view the budget forced also emits one `WORKSPACE_PROMPT_TRUNCATED`
   `run_warning` per file per run; a `memories.md` that is only past its fixed window
   does not. Rebuilds reuse the original budget, so an unchanged workspace's view does
   not shrink as tool results accumulate. The budget is rounded down to a whole KiB, and an
   episodic block is charged at `run_summary_budget` rather than its length, so a
   windowed file usually keeps the same cut from one run to the next as well.

3. **Tool loop addendum** (after first tool round): On subsequent LLM calls in the
   same agent loop, the system message is rebuilt as:
   `{base_prompt}\n\n{workspace_prefix}\n\n{tool_loop_prompt}`

4. **DM addendum** (optional, always last): For DM sessions, `dm_recipient.md`
   (with `{peer}` replaced) is appended at the very end:
   `{base_prompt}\n\n{workspace_prefix}\n\n{dm_addendum}` on the first turn, and
   `{base_prompt}\n\n{workspace_prefix}\n\n{tool_loop_prompt}\n\n{dm_addendum}`
   on subsequent tool-loop turns. This ensures the agent retains awareness of
   the implicit-reply contract (#1154 — its final message text IS the reply to
   the peer), even after processing tool calls (fixes #346).

The base + workspace assembly is handled by the budget-aware context assembly in
`agent/context.rs`. The order matches common LLM prompting practice — role/identity
first, personalization later — and puts the most specific instructions nearer the end
of the system block.

Note: this ordering does **not** in itself improve Anthropic prompt-cache hit rates.
The cache breakpoint in `anthropic.rs` attaches `cache_control` to the entire trailing
system block atomically, so any byte drift inside that block (workspace updates,
memory edits) invalidates the cached prefix regardless of the internal order. The
swap is structurally good but is cache-neutral.
