// SPDX-License-Identifier: Apache-2.0

//! The reader's own tool calls in a DM, rendered for the DM-ended prompt.
//!
//! A DM transcript ([`super::notifications::format_dm_conversation_history`])
//! carries only the text both agents exchanged. What an agent *did* in the
//! conversation — the messages it sent to third agents, the files it wrote,
//! the commands it ran — lives only in `run_tool_calls`. An agent reading the
//! DM-ended prompt in another session (its web chat, its notifications
//! session) has none of that in its own history, so without this block it
//! cannot tell whether it already sent a fix list or ran the tests, and says
//! it "doesn't remember". [`format_own_dm_actions`] renders those calls as
//! one line each.
//!
//! Only the reader's own calls are listed. A peer's tool calls and results
//! stay private to the peer, as they do in DM compaction: the caller loads
//! rows with `SqliteStore::load_agent_tool_calls_for_session`, which never
//! reads the peer's.

use std::collections::HashMap;

use alms_core::{RunId, ToolCallRole};
use alms_session::SessionToolCall;

/// Budget, in bytes, for one DM's "Your actions there" block in a single
/// DM-ended prompt. The transcript beside it has its own cap,
/// [`super::notifications::DM_HISTORY_MAX_CHARS`]. A prompt that reports
/// several ended DMs at once passes its own per-DM budget to
/// [`format_own_dm_actions`] instead.
pub(crate) const DM_OWN_ACTIONS_MAX_CHARS: usize = 1500;

/// First line of the block. The own-turns note sentences in
/// `notifications.rs` refer to it by this name (a test pins that).
pub(crate) const OWN_ACTIONS_HEADING: &str = "Your actions there:";

/// Room kept for the `[N earlier action(s) omitted]` line when the block is
/// cut.
const OMITTED_NOTE_RESERVE: usize = 40;

/// The least of the newest line a cut block keeps; below it the line would
/// carry nothing.
const MIN_CUT_LINE: usize = 24;

/// The smallest budget a cut block fits in: the heading, the omitted note
/// and the newest line cut to [`MIN_CUT_LINE`]. A list that does not fit
/// whole in a smaller budget renders as nothing.
pub(crate) const OWN_ACTIONS_MIN_BUDGET: usize =
    OWN_ACTIONS_HEADING.len() + OMITTED_NOTE_RESERVE + MIN_CUT_LINE + 1;

/// How much of a sent message is quoted.
const MESSAGE_EXCERPT_CHARS: usize = 300;
/// How much of a shell command is quoted.
const COMMAND_EXCERPT_CHARS: usize = 160;
/// How much of a subagent task is quoted.
const TASK_EXCERPT_CHARS: usize = 120;
/// How much of a file path is quoted.
const PATH_EXCERPT_CHARS: usize = 160;
/// How much of a name is quoted: a message recipient, a subagent name, a
/// background task id, or a tool name (in its own line or a read-only one).
const NAME_EXCERPT_CHARS: usize = 60;
/// How much of a failure reason is quoted.
const REASON_EXCERPT_CHARS: usize = 120;
/// How much of an unrecognised tool's arguments is quoted.
const OTHER_PARAMS_EXCERPT_CHARS: usize = 80;

/// Tools that only read. A run of consecutive calls to them is collapsed
/// into one `N read-only lookup(s)` line: what the agent looked at matters
/// far less than what it changed or said, and a review can make dozens.
fn is_read_only(tool: &str) -> bool {
    matches!(
        tool,
        "fs_read" | "fs_list" | "fs_grep" | "fs_glob" | "workspace_read"
    ) || tool.starts_with("read_")
        || tool.starts_with("list_")
}

/// Render the reader's own tool calls in a DM session as a
/// `Your actions there:` block, one line per call, oldest first.
///
/// `records` is the reader's rows of the conversation being reported, in
/// run order then `seq` (`SqliteStore::load_agent_tool_calls_for_session`,
/// limited by the caller to that conversation). As a second guard, only
/// `Assistant` rows whose `from_agent` is `reader_name` are listed; a row
/// with no `from_agent` is never guessed to be the reader's.
///
/// Each call becomes `[HH:MM] <summary>` (UTC). A call's result row marks
/// it: `send_message` lines say `(not delivered: …)` or, with no result row,
/// `(outcome not recorded)`; other lines say `(failed: …)`, `(denied)` or
/// `(exit N)` by the runtime's own success rule
/// ([`alms_runtime::tool_result_ok`]). Consecutive read-only calls share one
/// line. When the block would exceed `budget` bytes the oldest lines are
/// dropped behind an `[N earlier action(s) omitted]` line; the newest line
/// is always kept, cut to fit if it has to be.
///
/// Returns an empty string when the reader made no calls, or when the list
/// does not fit whole and `budget` is below [`OWN_ACTIONS_MIN_BUDGET`]: a
/// heading and an omitted note with no action would only break the
/// budget. The result is never longer than `budget`.
pub(crate) fn format_own_dm_actions(
    records: &[SessionToolCall],
    reader_name: &str,
    budget: usize,
) -> String {
    let mut results = ToolResults::index(records);

    // (line, number of calls it stands for)
    let mut lines: Vec<(String, usize)> = Vec::new();
    // The read-only group still open, if any: its index in `lines`, its
    // timestamp prefix and the distinct tools in it.
    let mut open_reads: Option<(usize, String, Vec<String>)> = None;

    for call in records {
        let rec = &call.record;
        if rec.role != ToolCallRole::Assistant || rec.from_agent.as_deref() != Some(reader_name) {
            continue;
        }
        let tool = rec.tool_name.as_deref().unwrap_or("unknown tool");
        let ts = rec.timestamp.format("%H:%M").to_string();

        if is_read_only(tool) {
            match &mut open_reads {
                Some((idx, prefix, names)) => {
                    let name = excerpt(tool, NAME_EXCERPT_CHARS);
                    if !names.contains(&name) {
                        names.push(name);
                    }
                    let line = &mut lines[*idx];
                    line.1 += 1;
                    line.0 = read_group_line(prefix, line.1, names);
                }
                None => {
                    let names = vec![excerpt(tool, NAME_EXCERPT_CHARS)];
                    lines.push((read_group_line(&ts, 1, &names), 1));
                    open_reads = Some((lines.len() - 1, ts, names));
                }
            }
            continue;
        }
        open_reads = None;

        let params: serde_json::Value = rec
            .params
            .as_deref()
            .and_then(|p| serde_json::from_str(p).ok())
            .unwrap_or(serde_json::Value::Null);
        let result = results.take(call);
        lines.push((format!("[{ts}] {}", summarize(tool, &params, result)), 1));
    }

    if lines.is_empty() {
        return String::new();
    }

    let full_len =
        OWN_ACTIONS_HEADING.len() + lines.iter().map(|(line, _)| line.len() + 1).sum::<usize>();
    if full_len <= budget {
        let mut out = OWN_ACTIONS_HEADING.to_string();
        for (line, _) in &lines {
            out.push('\n');
            out.push_str(line);
        }
        return out;
    }

    if budget < OWN_ACTIONS_MIN_BUDGET {
        return String::new();
    }

    // Keep the newest lines that fit, leaving room for the heading and the
    // omitted note. The newest line is kept whatever its length — cut to
    // the room if it must be — so the block never loses the last action.
    let room = budget.saturating_sub(OWN_ACTIONS_HEADING.len() + OMITTED_NOTE_RESERVE);
    let last = lines.len() - 1;
    let newest = cut_to_bytes(&lines[last].0, room.saturating_sub(1));
    let mut used = newest.len() + 1;
    let mut start = last;
    for (i, (line, _)) in lines[..last].iter().enumerate().rev() {
        let cost = line.len() + 1;
        if used + cost > room {
            break;
        }
        used += cost;
        start = i;
    }
    let omitted: usize = lines[..start].iter().map(|(_, calls)| calls).sum();
    let mut out = OWN_ACTIONS_HEADING.to_string();
    if omitted > 0 {
        out.push_str(&format!("\n[{omitted} earlier action(s) omitted]"));
    }
    for (line, _) in &lines[start..last] {
        out.push('\n');
        out.push_str(line);
    }
    out.push('\n');
    out.push_str(&newest);
    out
}

/// A read-only group's line. `names` are already cut with [`excerpt`]: a
/// call row stores the tool name as the model emitted it, before unknown
/// tools are rejected, so an invented `read_*` name can hold newlines or
/// run long.
fn read_group_line(ts: &str, count: usize, names: &[String]) -> String {
    let noun = if count == 1 { "lookup" } else { "lookups" };
    format!("[{ts}] {count} read-only {noun} ({})", names.join(", "))
}

/// One `Tool` row, as a candidate result for a call that has no
/// invocation id.
struct LegacyResult<'a> {
    seq: u32,
    tool_id: Option<&'a str>,
    result: &'a str,
    used: bool,
}

/// The `Tool` rows of the records, indexed so each call finds its own
/// result.
///
/// A call with a `tool_invocation_id` (every row written since migration 5)
/// is matched on it and on nothing else: it is unique. A call without one
/// (written before) is paired with the first unused result row in the same
/// run with the same provider `tool_id` and a higher `seq` — a turn's calls
/// come before that turn's results. The `tool_id` alone is not unique even
/// within a run: Gemini's ids restart with every response (`gemini_call_1`
/// on each turn).
struct ToolResults<'a> {
    by_invocation: HashMap<&'a str, &'a str>,
    legacy: HashMap<RunId, Vec<LegacyResult<'a>>>,
}

impl<'a> ToolResults<'a> {
    fn index(records: &'a [SessionToolCall]) -> Self {
        let mut by_invocation = HashMap::new();
        let mut legacy: HashMap<RunId, Vec<LegacyResult<'a>>> = HashMap::new();
        for call in records {
            let rec = &call.record;
            if rec.role != ToolCallRole::Tool {
                continue;
            }
            let Some(result) = rec.result.as_deref() else {
                continue;
            };
            match rec.tool_invocation_id.as_deref() {
                Some(id) => {
                    by_invocation.insert(id, result);
                }
                None => legacy.entry(call.run_id).or_default().push(LegacyResult {
                    seq: rec.seq,
                    tool_id: rec.tool_id.as_deref(),
                    result,
                    used: false,
                }),
            }
        }
        for rows in legacy.values_mut() {
            rows.sort_by_key(|row| row.seq);
        }
        Self {
            by_invocation,
            legacy,
        }
    }

    /// The result row for `call`, consumed so no other call can claim it.
    fn take(&mut self, call: &SessionToolCall) -> Option<&'a str> {
        let rec = &call.record;
        if let Some(id) = rec.tool_invocation_id.as_deref() {
            return self.by_invocation.get(id).copied();
        }
        let tool_id = rec.tool_id.as_deref()?;
        let row = self
            .legacy
            .get_mut(&call.run_id)?
            .iter_mut()
            .find(|row| !row.used && row.seq > rec.seq && row.tool_id == Some(tool_id))?;
        row.used = true;
        Some(row.result)
    }
}

/// One-line summary of a call, without the timestamp.
fn summarize(tool: &str, params: &serde_json::Value, result: Option<&str>) -> String {
    let str_param = |key: &str| params.get(key).and_then(|v| v.as_str()).unwrap_or("");
    match tool {
        "send_message" => {
            let line = format!(
                "sent to \"{}\": \"{}\"",
                excerpt(str_param("to"), NAME_EXCERPT_CHARS),
                excerpt(str_param("message"), MESSAGE_EXCERPT_CHARS)
            );
            match result {
                None => format!("{line} (outcome not recorded)"),
                Some(result) => match undelivered_reason(result) {
                    Some(reason) => format!("{line} (not delivered: {reason})"),
                    None => line,
                },
            }
        }
        "ignore_message" => with_failure("ended the conversation".to_string(), result),
        "fs_write" => with_failure(
            format!("wrote {}", excerpt(str_param("path"), PATH_EXCERPT_CHARS)),
            result,
        ),
        "fs_edit" => with_failure(
            format!("edited {}", excerpt(str_param("path"), PATH_EXCERPT_CHARS)),
            result,
        ),
        "shell" | "shell_exec" => {
            let command = excerpt(str_param("command"), COMMAND_EXCERPT_CHARS);
            let line = if let Some(task) = params.get("check_task").and_then(|v| v.as_str()) {
                format!(
                    "checked background task {}",
                    excerpt(task, NAME_EXCERPT_CHARS)
                )
            } else if params.get("run_in_background").and_then(|v| v.as_bool()) == Some(true) {
                format!("started in the background: {command}")
            } else {
                format!("ran: {command}")
            };
            with_failure(line, result)
        }
        "invoke_agent" => {
            let who = match str_param("name") {
                "" => "an unnamed subagent".to_string(),
                name => format!("subagent \"{}\"", excerpt(name, NAME_EXCERPT_CHARS)),
            };
            let background = if params.get("background").and_then(|v| v.as_bool()) == Some(true) {
                " in the background"
            } else {
                ""
            };
            with_failure(
                format!(
                    "gave {who}{background}: \"{}\"",
                    excerpt(str_param("task"), TASK_EXCERPT_CHARS)
                ),
                result,
            )
        }
        _ => {
            let args = match params {
                serde_json::Value::Null => String::new(),
                other => format!(
                    " {}",
                    excerpt(&other.to_string(), OTHER_PARAMS_EXCERPT_CHARS)
                ),
            };
            with_failure(
                format!("{}{args}", excerpt(tool, NAME_EXCERPT_CHARS)),
                result,
            )
        }
    }
}

/// Append `(failed: …)`, `(denied)` or `(exit N)` when the call's result
/// says it did not succeed.
fn with_failure(line: String, result: Option<&str>) -> String {
    match result.and_then(failure_reason) {
        Some(reason) => format!("{line} ({reason})"),
        None => line,
    }
}

/// Why a tool result counts as a failure, or `None` for success (or for a
/// result too mangled to tell, such as one cut short by the in-loop
/// truncation).
///
/// Success is decided by [`alms_runtime::tool_result_ok`], the rule behind
/// the `ok` flag in the tool-result message's metadata and on the
/// `tool_end` event (`run_tool_calls` rows have no such column); a reason
/// is pulled out only once it says the call failed. A tool that returned
/// `Err` is persisted as `Error: <text>`.
fn failure_reason(result: &str) -> Option<String> {
    if let Some(rest) = result.strip_prefix("Error: ") {
        return Some(format!("failed: {}", excerpt(rest, REASON_EXCERPT_CHARS)));
    }
    let value: serde_json::Value = serde_json::from_str(result).ok()?;
    if alms_runtime::tool_result_ok(&value) {
        return None;
    }
    // `tool_result_ok` passes every non-object, so this is an object.
    let obj = value.as_object()?;
    if let Some(code) = obj.get("exit_code").and_then(|v| v.as_i64())
        && code != 0
    {
        return Some(format!("exit {code}"));
    }
    if is_denial(&value) {
        return Some("denied".to_string());
    }
    if let Some(error) = obj
        .get("error")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
    {
        return Some(format!("failed: {}", excerpt(error, REASON_EXCERPT_CHARS)));
    }
    if let Some(status) = obj.get("status").and_then(|v| v.as_i64()) {
        return Some(format!("failed: status {status}"));
    }
    Some("failed".to_string())
}

/// An approval-gate denial, by a person (`user_denied`) or because no one
/// could be asked (`approval_unavailable`).
fn is_denial(value: &serde_json::Value) -> bool {
    ["user_denied", "approval_unavailable"]
        .iter()
        .any(|key| value.get(*key).and_then(|v| v.as_bool()) == Some(true))
}

/// Why a `send_message` result shows the message was not delivered, or
/// `None` when it was.
///
/// Known shapes get a short fixed reason: a fold's `note` is an instruction
/// written for the live turn ("include the content in your final reply
/// text instead"), and quoting it here would read as if the message had
/// gone out by another route. Only a real error keeps its text.
fn undelivered_reason(result: &str) -> Option<String> {
    if let Some(rest) = result.strip_prefix("Error: ") {
        return Some(excerpt(rest, REASON_EXCERPT_CHARS));
    }
    let Ok(value) = serde_json::from_str::<serde_json::Value>(result) else {
        return Some("unreadable result".to_string());
    };
    if value.get("delivered").and_then(|v| v.as_bool()) == Some(true) {
        return None;
    }
    // A fold inside a DM run is always the implicit-reply fold: the
    // post-end fold applies to the turn after a DM ends, which does not
    // run in the DM session.
    if value.get("folded").and_then(|v| v.as_bool()) == Some(true) {
        return Some("you were already in a conversation with them".to_string());
    }
    if is_denial(&value) {
        return Some("denied".to_string());
    }
    let reason = value
        .get("error")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("no reason given");
    Some(excerpt(reason, REASON_EXCERPT_CHARS))
}

/// `text` on one line (whitespace runs collapsed) and cut to at most
/// `max_chars` characters, with `…` when cut.
fn excerpt(text: &str, max_chars: usize) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= max_chars {
        return flat;
    }
    let mut cut: String = flat.chars().take(max_chars).collect();
    cut.push('…');
    cut
}

/// `line` cut to at most `max_bytes` bytes on a character boundary, with
/// `…` when cut.
fn cut_to_bytes(line: &str, max_bytes: usize) -> String {
    if line.len() <= max_bytes {
        return line.to_string();
    }
    let keep = max_bytes.saturating_sub('…'.len_utf8());
    let mut out = String::with_capacity(max_bytes);
    for ch in line.chars() {
        if out.len() + ch.len_utf8() > keep {
            break;
        }
        out.push(ch);
    }
    out.push('…');
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use alms_core::ToolCallRecord;
    use chrono::{TimeZone, Utc};

    /// Builds the rows of one run, in seq order, like the agent loop does.
    struct Run {
        run_id: RunId,
        agent: Option<String>,
        seq: u32,
        /// Stamp rows with invocation ids, as v0.2.4 does.
        invocation_ids: bool,
        rows: Vec<SessionToolCall>,
    }

    impl Run {
        fn new(agent: &str) -> Self {
            Self {
                run_id: RunId::new(),
                agent: Some(agent.to_string()),
                seq: 0,
                invocation_ids: false,
                rows: Vec::new(),
            }
        }

        fn unattributed() -> Self {
            Self {
                agent: None,
                ..Self::new("x")
            }
        }

        fn row(
            &mut self,
            role: ToolCallRole,
            tool: &str,
            tool_id: &str,
            minute: u32,
        ) -> SessionToolCall {
            let record = ToolCallRecord {
                seq: self.seq,
                role,
                tool_name: Some(tool.to_string()),
                tool_id: Some(tool_id.to_string()),
                tool_invocation_id: None,
                params: None,
                result: None,
                timestamp: Utc.with_ymd_and_hms(2026, 12, 1, 10, minute, 0).unwrap(),
                from_agent: self.agent.clone(),
            };
            self.seq += 1;
            SessionToolCall {
                run_id: self.run_id,
                record,
            }
        }

        /// A call with provider id `tool_id`, and its result row when
        /// `result` is given.
        fn call_with_id(
            mut self,
            tool_id: &str,
            tool: &str,
            params: serde_json::Value,
            result: Option<serde_json::Value>,
            minute: u32,
        ) -> Self {
            let invocation = self
                .invocation_ids
                .then(|| uuid::Uuid::new_v4().to_string());
            let mut call = self.row(ToolCallRole::Assistant, tool, tool_id, minute);
            call.record.params = Some(params.to_string());
            call.record.tool_invocation_id = invocation.clone();
            self.rows.push(call);
            if let Some(result) = result {
                let mut row = self.row(ToolCallRole::Tool, tool, tool_id, minute);
                row.record.tool_invocation_id = invocation;
                row.record.result = Some(match result {
                    serde_json::Value::String(s) => s,
                    other => other.to_string(),
                });
                self.rows.push(row);
            }
            self
        }

        /// A call with a fresh provider id.
        fn call(
            self,
            tool: &str,
            params: serde_json::Value,
            result: Option<serde_json::Value>,
            minute: u32,
        ) -> Self {
            let id = format!("call_{}", self.seq);
            self.call_with_id(&id, tool, params, result, minute)
        }
    }

    fn delivered() -> Option<serde_json::Value> {
        Some(serde_json::json!({"delivered": true, "dm_session_id": "x", "note": "ok"}))
    }

    fn send(to: &str, message: &str) -> serde_json::Value {
        serde_json::json!({"to": to, "message": message})
    }

    /// Only the reader's own calls are listed: the peer's calls stay
    /// private, and a row with no `from_agent` is not guessed to be the
    /// reader's.
    #[test]
    fn own_dm_actions_lists_reader_calls_only() {
        let lead = Run::new("Lead").call(
            "send_message",
            send("Coder", "Fix the float bug."),
            delivered(),
            1,
        );
        let reviewer = Run::new("Reviewer")
            .call(
                "shell",
                serde_json::json!({"command": "cat secrets.txt"}),
                Some(serde_json::json!({"exit_code": 0})),
                2,
            )
            .call(
                "send_message",
                send("Coder", "peer private"),
                delivered(),
                2,
            );
        let legacy = Run::unattributed().call(
            "fs_write",
            serde_json::json!({"path": "legacy.txt"}),
            None,
            3,
        );
        let records: Vec<_> = [lead.rows, reviewer.rows, legacy.rows].concat();

        let out = format_own_dm_actions(&records, "Lead", DM_OWN_ACTIONS_MAX_CHARS);
        assert_eq!(
            out,
            "Your actions there:\n[10:01] sent to \"Coder\": \"Fix the float bug.\""
        );
        assert!(format_own_dm_actions(&records, "Nobody", DM_OWN_ACTIONS_MAX_CHARS).is_empty());
    }

    #[test]
    fn own_dm_actions_summarises_send_fswrite_shell_and_collapses_reads() {
        let long_message = format!("Please fix:\n- {}", "x".repeat(400));
        let long_command = format!("pytest -q {}", "tests/test_a.py ".repeat(20));
        let run = Run::new("Lead")
            .call(
                "fs_read",
                serde_json::json!({"path": "a.py"}),
                Some(serde_json::json!("contents")),
                0,
            )
            .call("fs_grep", serde_json::json!({"pattern": "x"}), None, 0)
            .call("fs_read", serde_json::json!({"path": "b.py"}), None, 1)
            .call("send_message", send("Coder", &long_message), delivered(), 2)
            .call(
                "send_message",
                send("Ghost", "hi"),
                Some(serde_json::json!({"error": "Agent 'Ghost' not found."})),
                2,
            )
            .call(
                "send_message",
                send("Coder", "and this"),
                Some(serde_json::json!(
                    "Error: Message delivery failed: bus closed"
                )),
                2,
            )
            .call(
                "fs_write",
                serde_json::json!({"path": "src/calc.py", "content": "..."}),
                Some(serde_json::json!({"path": "src/calc.py", "bytes": 3})),
                3,
            )
            .call(
                "fs_edit",
                serde_json::json!({"path": "src/x.py"}),
                Some(serde_json::json!("Error: old_string not found")),
                3,
            )
            .call(
                "shell",
                serde_json::json!({"command": long_command}),
                Some(serde_json::json!({"exit_code": 1, "stdout": ""})),
                4,
            )
            .call("list_agents", serde_json::json!({}), None, 5)
            .call(
                "invoke_agent",
                serde_json::json!({"name": "tester", "task": "Run the suite", "background": true}),
                None,
                6,
            )
            .call("ignore_message", serde_json::json!({}), None, 7);

        let out = format_own_dm_actions(&run.rows, "Lead", 10_000);
        let lines: Vec<&str> = out.lines().collect();
        let excerpt_300 = format!("Please fix: - {}…", "x".repeat(300 - 14));
        assert_eq!(lines[0], "Your actions there:");
        assert_eq!(
            lines[1], "[10:00] 3 read-only lookups (fs_read, fs_grep)",
            "{out}"
        );
        assert_eq!(
            lines[2],
            format!("[10:02] sent to \"Coder\": \"{excerpt_300}\"")
        );
        assert_eq!(
            lines[3],
            "[10:02] sent to \"Ghost\": \"hi\" (not delivered: Agent 'Ghost' not found.)"
        );
        assert_eq!(
            lines[4],
            "[10:02] sent to \"Coder\": \"and this\" (not delivered: Message delivery failed: \
             bus closed)"
        );
        assert_eq!(lines[5], "[10:03] wrote src/calc.py");
        assert_eq!(
            lines[6],
            "[10:03] edited src/x.py (failed: old_string not found)"
        );
        assert!(
            lines[7].starts_with("[10:04] ran: pytest -q tests/test_a.py")
                && lines[7].ends_with("… (exit 1)"),
            "{}",
            lines[7]
        );
        assert!(
            lines[7].chars().count() < 200,
            "the command is cut: {}",
            lines[7]
        );
        assert_eq!(lines[8], "[10:05] 1 read-only lookup (list_agents)");
        assert_eq!(
            lines[9],
            "[10:06] gave subagent \"tester\" in the background: \"Run the suite\""
        );
        assert_eq!(lines[10], "[10:07] ended the conversation");
        assert_eq!(lines.len(), 11, "{out}");
    }

    /// The implicit-reply fold's result note is an instruction for the live
    /// turn. Quoted, it reads as if the message reached the peer some other
    /// way; the list gives a short fixed reason instead. Denied sends say
    /// so instead of "no reason given".
    #[test]
    fn own_dm_actions_gives_fixed_reasons_for_folded_and_denied_sends() {
        // The exact result `SendMessageTool::folded_peer_result` returns
        // for `DmFoldReason::ImplicitReply`
        // (crates/alms-tools/src/send_message.rs).
        let real_fold = serde_json::json!({
            "delivered": false,
            "folded": true,
            "note": "You are already in a direct conversation with 'Reviewer'. Your \
                     final reply text is delivered to them automatically — do NOT \
                     use send_message for this. The message was NOT sent; include \
                     the content in your final reply text instead.",
        });
        let run = Run::new("Lead")
            .call("send_message", send("Reviewer", "done?"), Some(real_fold), 0)
            .call(
                "send_message",
                send("Coder", "go"),
                Some(serde_json::json!({"user_denied": true, "message": "The user denied this tool call"})),
                1,
            )
            .call(
                "send_message",
                send("Coder", "go"),
                Some(serde_json::json!({"approval_unavailable": true, "message": "no one could be asked"})),
                2,
            );
        let out = format_own_dm_actions(&run.rows, "Lead", DM_OWN_ACTIONS_MAX_CHARS);
        let lines: Vec<&str> = out.lines().collect();
        assert_eq!(
            lines[1],
            "[10:00] sent to \"Reviewer\": \"done?\" (not delivered: you were already in a \
             conversation with them)"
        );
        assert!(!out.contains("delivered to them automatically"), "{out}");
        assert_eq!(
            lines[2],
            "[10:01] sent to \"Coder\": \"go\" (not delivered: denied)"
        );
        assert_eq!(
            lines[3],
            "[10:02] sent to \"Coder\": \"go\" (not delivered: denied)"
        );
    }

    /// Failure marks follow the runtime's `ok` rule: an empty or non-string
    /// `error` is not a failure, an HTTP status of 400 or more and a
    /// `status: "failed"` are.
    #[test]
    fn own_dm_actions_marks_failures_by_the_runtime_rule() {
        let run = Run::new("Lead")
            .call(
                "fs_write",
                serde_json::json!({"path": "a"}),
                Some(serde_json::json!({"error": ""})),
                0,
            )
            .call(
                "fs_write",
                serde_json::json!({"path": "b"}),
                Some(serde_json::json!({"error": null})),
                0,
            )
            .call(
                "http_get",
                serde_json::json!({"url": "https://x"}),
                Some(serde_json::json!({"status": 404})),
                1,
            )
            .call(
                "shell",
                serde_json::json!({"check_task": "t-1"}),
                Some(serde_json::json!({"status": "failed"})),
                2,
            )
            .call(
                "shell",
                serde_json::json!({"command": "cargo test", "run_in_background": true}),
                Some(serde_json::json!({"status": "submitted", "task_id": "t-2"})),
                3,
            )
            .call(
                "fs_write",
                serde_json::json!({"path": "c"}),
                Some(serde_json::json!({"user_denied": true})),
                4,
            )
            .call(
                "ignore_message",
                serde_json::json!({}),
                Some(serde_json::json!(
                    "Error: Tool execution failed: send_message and ignore_message are \
                     mutually exclusive"
                )),
                5,
            );
        let out = format_own_dm_actions(&run.rows, "Lead", 10_000);
        let lines: Vec<&str> = out.lines().collect();
        assert_eq!(lines[1], "[10:00] wrote a");
        assert_eq!(lines[2], "[10:00] wrote b");
        assert_eq!(
            lines[3],
            "[10:01] http_get {\"url\":\"https://x\"} (failed: status 404)"
        );
        assert_eq!(lines[4], "[10:02] checked background task t-1 (failed)");
        assert_eq!(lines[5], "[10:03] started in the background: cargo test");
        assert_eq!(lines[6], "[10:04] wrote c (denied)");
        assert!(
            lines[7].starts_with("[10:05] ended the conversation (failed: Tool execution failed"),
            "a conflicted ignore_message did not end anything: {}",
            lines[7]
        );
    }

    /// A send whose result row never landed (the run was cut short between
    /// the call and its result) is not claimed delivered.
    #[test]
    fn own_dm_actions_marks_a_send_with_no_result() {
        let run = Run::new("Lead").call("send_message", send("Coder", "hi"), None, 0);
        let out = format_own_dm_actions(&run.rows, "Lead", DM_OWN_ACTIONS_MAX_CHARS);
        assert!(out.ends_with("\"hi\" (outcome not recorded)"), "{out}");
    }

    /// Rows written since migration 5 match on the invocation id, whatever
    /// the provider ids say — here both calls share one.
    #[test]
    fn own_dm_actions_matches_results_by_invocation_id() {
        let mut run = Run::new("Lead");
        run.invocation_ids = true;
        let run = run
            .call_with_id(
                "call_1",
                "send_message",
                send("Coder", "first"),
                Some(serde_json::json!({"error": "nope"})),
                0,
            )
            .call_with_id(
                "call_1",
                "send_message",
                send("Coder", "second"),
                delivered(),
                1,
            );
        assert!(
            run.rows
                .iter()
                .all(|r| r.record.tool_invocation_id.is_some())
        );
        let out = format_own_dm_actions(&run.rows, "Lead", DM_OWN_ACTIONS_MAX_CHARS);
        assert!(out.contains("\"first\" (not delivered: nope)"), "{out}");
        assert!(out.ends_with("\"second\""), "{out}");

        // A call whose invocation id has no result row is not paired by its
        // provider id with someone else's result.
        let mut orphan = run.rows.clone();
        orphan.remove(1); // "first"'s result
        let out = format_own_dm_actions(&orphan, "Lead", DM_OWN_ACTIONS_MAX_CHARS);
        assert!(out.contains("\"first\" (outcome not recorded)"), "{out}");
    }

    /// Pre-migration rows have no invocation id, and Gemini restarts its
    /// provider ids on every response: two turns of one run both use
    /// `gemini_call_1`. Each call pairs with the first unused result after
    /// it, not with whichever result was indexed last.
    #[test]
    fn own_dm_actions_pairs_reused_provider_ids_within_a_run() {
        let run = Run::new("Lead")
            .call_with_id(
                "gemini_call_1",
                "send_message",
                send("Coder", "turn one"),
                Some(serde_json::json!({"error": "bus closed"})),
                0,
            )
            .call_with_id(
                "gemini_call_1",
                "send_message",
                send("Coder", "turn two"),
                delivered(),
                1,
            );
        let out = format_own_dm_actions(&run.rows, "Lead", DM_OWN_ACTIONS_MAX_CHARS);
        assert!(
            out.contains("\"turn one\" (not delivered: bus closed)"),
            "{out}"
        );
        assert!(out.ends_with("\"turn two\""), "{out}");

        // The same id in another run says nothing about this one.
        let other = Run::new("Lead").call_with_id(
            "gemini_call_1",
            "send_message",
            send("Coder", "other run"),
            None,
            2,
        );
        let records = [run.rows, other.rows].concat();
        let out = format_own_dm_actions(&records, "Lead", DM_OWN_ACTIONS_MAX_CHARS);
        assert!(
            out.ends_with("\"other run\" (outcome not recorded)"),
            "{out}"
        );
    }

    #[test]
    fn own_dm_actions_truncates_oldest_with_note() {
        let mut run = Run::new("Lead");
        for i in 0..40 {
            run = run.call(
                "send_message",
                send("Coder", &format!("step {i} {}", "y".repeat(60))),
                delivered(),
                i,
            );
        }
        let out = format_own_dm_actions(&run.rows, "Lead", DM_OWN_ACTIONS_MAX_CHARS);
        assert!(out.len() <= DM_OWN_ACTIONS_MAX_CHARS, "{} bytes", out.len());
        assert!(out.contains("step 39 "), "the newest action is kept: {out}");
        assert!(
            !out.contains("step 0 "),
            "the oldest action is dropped: {out}"
        );
        let kept = out.lines().filter(|l| l.contains("sent to")).count();
        assert!(
            out.starts_with(&format!(
                "Your actions there:\n[{} earlier action(s) omitted]\n",
                40 - kept
            )),
            "{out}"
        );

        // The budget is the caller's: a smaller one keeps fewer lines.
        let small = format_own_dm_actions(&run.rows, "Lead", 400);
        assert!(small.len() <= 400, "{} bytes", small.len());
        assert!(small.contains("step 39 "), "{small}");
    }

    /// The newest action is kept even when it alone is longer than the
    /// room, cut to fit; and a field with a newline cannot break the
    /// one-line-per-call format.
    #[test]
    fn own_dm_actions_always_keeps_the_newest_line() {
        let long_path = format!("src/{}\nevil.py", "d/".repeat(300));
        let run = Run::new("Lead")
            .call("ignore_message", serde_json::json!({}), None, 0)
            .call("fs_write", serde_json::json!({"path": long_path}), None, 1);
        let out = format_own_dm_actions(&run.rows, "Lead", 150);
        let lines: Vec<&str> = out.lines().collect();
        assert_eq!(lines.len(), 3, "{out}");
        assert_eq!(lines[1], "[1 earlier action(s) omitted]");
        assert!(lines[2].starts_with("[10:01] wrote src/d/"), "{out}");
        assert!(lines[2].ends_with('…'), "{out}");
        assert!(out.len() <= 150, "{} bytes", out.len());
    }

    /// A budget too small for a cut block gives an empty block rather than
    /// a heading and a note that overrun it; at the documented minimum the
    /// newest action is kept within the budget. A list that fits whole is
    /// unaffected.
    #[test]
    fn own_dm_actions_tiny_budget_renders_nothing() {
        let mut run = Run::new("Lead");
        for i in 0..3 {
            run = run.call(
                "send_message",
                send("Coder", &format!("message {i}")),
                delivered(),
                i,
            );
        }
        assert_eq!(format_own_dm_actions(&run.rows, "Lead", 50), "");
        assert_eq!(
            format_own_dm_actions(&run.rows, "Lead", OWN_ACTIONS_MIN_BUDGET - 1),
            ""
        );
        let at_min = format_own_dm_actions(&run.rows, "Lead", OWN_ACTIONS_MIN_BUDGET);
        assert!(
            at_min.len() <= OWN_ACTIONS_MIN_BUDGET,
            "{} bytes: {at_min}",
            at_min.len()
        );
        assert!(
            at_min.starts_with("Your actions there:\n[2 earlier action(s) omitted]\n[10:02]"),
            "{at_min}"
        );
        let one = Run::new("Lead").call("ignore_message", serde_json::json!({}), None, 0);
        assert_eq!(
            format_own_dm_actions(&one.rows, "Lead", 50),
            "Your actions there:\n[10:00] ended the conversation"
        );
    }

    /// Tool names in a read-only line are cut and flattened like any other
    /// field: a call row keeps the name as the model emitted it, so an
    /// invented `read_*` name can contain a newline or run long.
    #[test]
    fn own_dm_actions_read_only_names_stay_on_one_line() {
        let long_name = format!("list_{}", "x".repeat(100));
        let run = Run::new("Lead")
            .call("read_evil\nname", serde_json::json!({}), None, 0)
            .call(&long_name, serde_json::json!({}), None, 0)
            .call("ignore_message", serde_json::json!({}), None, 1);
        let out = format_own_dm_actions(&run.rows, "Lead", DM_OWN_ACTIONS_MAX_CHARS);
        let lines: Vec<&str> = out.lines().collect();
        assert_eq!(lines.len(), 3, "one line per entry: {out}");
        let cut = format!("list_{}…", "x".repeat(NAME_EXCERPT_CHARS - 5));
        assert_eq!(
            lines[1],
            format!("[10:00] 2 read-only lookups (read_evil name, {cut})")
        );
        assert_eq!(lines[2], "[10:01] ended the conversation");
    }

    /// A collapsed read-only line counts every call it stands for in the
    /// omitted note.
    #[test]
    fn own_dm_actions_omitted_count_counts_collapsed_reads() {
        let mut run = Run::new("Lead");
        for tool in ["fs_read", "fs_grep", "fs_glob", "fs_list", "read_messages"] {
            run = run.call(tool, serde_json::json!({"path": "a"}), None, 0);
        }
        run = run.call(
            "send_message",
            send("Coder", &"z".repeat(200)),
            delivered(),
            1,
        );
        let out = format_own_dm_actions(&run.rows, "Lead", 300);
        assert!(
            out.starts_with("Your actions there:\n[5 earlier action(s) omitted]\n[10:01] sent"),
            "{out}"
        );
    }

    #[test]
    fn excerpt_and_cut_are_char_safe() {
        assert_eq!(excerpt("héllo wörld", 4), "héll…");
        assert_eq!(excerpt("a\n\n  b", 10), "a b");
        let cut = cut_to_bytes("ééééé", 7);
        assert_eq!(cut, "éé…");
        assert!(cut.len() <= 7);
    }
}
