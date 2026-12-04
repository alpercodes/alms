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
//! stay private to the peer, as they do in DM compaction.

use std::collections::HashMap;

use alms_core::{RunId, ToolCallRole};
use alms_session::SessionToolCall;

/// Budget, in bytes, for one DM's "Your actions there" block in a single
/// DM-ended prompt. The transcript beside it has its own cap,
/// [`super::notifications::DM_HISTORY_MAX_CHARS`]. A prompt that reports
/// several ended DMs at once passes its own per-DM budget to
/// [`format_own_dm_actions`] instead.
pub(crate) const DM_OWN_ACTIONS_MAX_CHARS: usize = 1500;

/// First line of the block. The own-turns note refers to it by this name.
pub(crate) const OWN_ACTIONS_HEADING: &str = "Your actions there:";

/// Room kept for the `[N earlier actions omitted]` line when the block is
/// cut.
const OMITTED_NOTE_RESERVE: usize = 40;

/// How much of a sent message is quoted.
const MESSAGE_EXCERPT_CHARS: usize = 300;
/// How much of a shell command is quoted.
const COMMAND_EXCERPT_CHARS: usize = 160;
/// How much of a subagent task is quoted.
const TASK_EXCERPT_CHARS: usize = 120;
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
/// `records` is the DM session's `run_tool_calls`
/// (`SqliteStore::load_tool_calls_for_session`), in the order that returns
/// them. Only `Assistant` rows whose `from_agent` is `reader_name` are
/// listed: a row with no `from_agent` is left out rather than guessed at,
/// because the other participant's calls are in the same session and must
/// not be passed off as the reader's. Every DM run sets `from_agent` (a DM
/// participant always has a registry name); only rows written before #696
/// lack it.
///
/// Each call becomes `[HH:MM] <summary>`; `send_message` lines carry the
/// recipient and an excerpt, and say when the matching tool result shows
/// the message was not delivered. Consecutive read-only calls share one
/// line. When the block would exceed `budget` bytes the oldest lines are
/// dropped, newest kept, behind an `[N earlier actions omitted]` line.
///
/// Returns an empty string when the reader made no calls in the session.
pub(crate) fn format_own_dm_actions(
    records: &[SessionToolCall],
    reader_name: &str,
    budget: usize,
) -> String {
    let results = ToolResults::index(records);

    // (line, number of calls it stands for)
    let mut lines: Vec<(String, usize)> = Vec::new();
    // Index into `lines` of the read-only group still open, if any.
    let mut open_reads: Option<(usize, Vec<String>)> = None;

    for call in records {
        let rec = &call.record;
        if rec.role != ToolCallRole::Assistant || rec.from_agent.as_deref() != Some(reader_name) {
            continue;
        }
        let tool = rec.tool_name.as_deref().unwrap_or("unknown tool");
        let ts = rec.timestamp.format("%H:%M");

        if is_read_only(tool) {
            match &mut open_reads {
                Some((idx, names)) => {
                    lines[*idx].1 += 1;
                    if !names.iter().any(|n| n == tool) {
                        names.push(tool.to_string());
                    }
                    lines[*idx].0 = read_group_line(&lines[*idx].0, lines[*idx].1, names);
                }
                None => {
                    let names = vec![tool.to_string()];
                    lines.push((read_group_line(&format!("[{ts}]"), 1, &names), 1));
                    open_reads = Some((lines.len() - 1, names));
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
        let result = results.find(call);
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

    // Keep the newest lines that fit, leaving room for the heading and the
    // omitted note.
    let room = budget.saturating_sub(OWN_ACTIONS_HEADING.len() + OMITTED_NOTE_RESERVE);
    let mut start = lines.len();
    let mut used = 0usize;
    for (i, (line, _)) in lines.iter().enumerate().rev() {
        let cost = line.len() + 1;
        if used + cost > room {
            break;
        }
        used += cost;
        start = i;
    }
    let omitted: usize = lines[..start].iter().map(|(_, calls)| calls).sum();
    let mut out = format!("{OWN_ACTIONS_HEADING}\n[{omitted} earlier action(s) omitted]");
    for (line, _) in &lines[start..] {
        out.push('\n');
        out.push_str(line);
    }
    out
}

/// Rebuild a read-only group's line, keeping its `[HH:MM]` prefix.
fn read_group_line(previous: &str, count: usize, names: &[String]) -> String {
    let prefix = previous.split(' ').next().unwrap_or_default();
    let noun = if count == 1 { "lookup" } else { "lookups" };
    format!("{prefix} {count} read-only {noun} ({})", names.join(", "))
}

/// The `Tool` rows of a session, indexed so a call finds its own result.
///
/// Keyed by ALMS's invocation id when the row has one (unique), otherwise by
/// the provider's `tool_id` within the run: provider ids are only unique
/// inside a turn, and some providers reuse short ones across runs.
struct ToolResults<'a> {
    by_invocation: HashMap<&'a str, &'a str>,
    by_tool_id: HashMap<(RunId, &'a str), &'a str>,
}

impl<'a> ToolResults<'a> {
    fn index(records: &'a [SessionToolCall]) -> Self {
        let mut by_invocation = HashMap::new();
        let mut by_tool_id = HashMap::new();
        for call in records {
            let rec = &call.record;
            if rec.role != ToolCallRole::Tool {
                continue;
            }
            let Some(result) = rec.result.as_deref() else {
                continue;
            };
            if let Some(id) = rec.tool_invocation_id.as_deref() {
                by_invocation.insert(id, result);
            }
            if let Some(id) = rec.tool_id.as_deref() {
                by_tool_id.insert((call.run_id, id), result);
            }
        }
        Self {
            by_invocation,
            by_tool_id,
        }
    }

    fn find(&self, call: &SessionToolCall) -> Option<&'a str> {
        let rec = &call.record;
        rec.tool_invocation_id
            .as_deref()
            .and_then(|id| self.by_invocation.get(id))
            .or_else(|| {
                rec.tool_id
                    .as_deref()
                    .and_then(|id| self.by_tool_id.get(&(call.run_id, id)))
            })
            .copied()
    }
}

/// One-line summary of a call, without the timestamp.
fn summarize(tool: &str, params: &serde_json::Value, result: Option<&str>) -> String {
    let str_param = |key: &str| params.get(key).and_then(|v| v.as_str()).unwrap_or("");
    match tool {
        "send_message" => {
            let line = format!(
                "sent to \"{}\": \"{}\"",
                str_param("to"),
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
        "ignore_message" => "ended the conversation".to_string(),
        "fs_write" => with_failure(format!("wrote {}", str_param("path")), result),
        "fs_edit" => with_failure(format!("edited {}", str_param("path")), result),
        "shell" | "shell_exec" => with_failure(
            format!(
                "ran: {}",
                excerpt(str_param("command"), COMMAND_EXCERPT_CHARS)
            ),
            result,
        ),
        "invoke_agent" => {
            let who = match str_param("name") {
                "" => "an unnamed subagent".to_string(),
                name => format!("subagent \"{name}\""),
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
            with_failure(format!("{tool}{args}"), result)
        }
    }
}

/// Append `(failed: …)` (or `(exit N)` for a shell command) when the call's
/// result says it did not succeed.
fn with_failure(line: String, result: Option<&str>) -> String {
    match result.and_then(failure_reason) {
        Some(reason) => format!("{line} ({reason})"),
        None => line,
    }
}

/// Why a tool result counts as a failure, or `None` for success (or a
/// result too mangled to tell, such as one cut short by the in-loop
/// truncation).
fn failure_reason(result: &str) -> Option<String> {
    if let Some(rest) = result.strip_prefix("Error: ") {
        return Some(format!("failed: {}", excerpt(rest, REASON_EXCERPT_CHARS)));
    }
    let value: serde_json::Value = serde_json::from_str(result).ok()?;
    let obj = value.as_object()?;
    if let Some(code) = obj.get("exit_code").and_then(|v| v.as_i64())
        && code != 0
    {
        return Some(format!("exit {code}"));
    }
    if obj.get("user_denied").and_then(|v| v.as_bool()) == Some(true) {
        return Some("denied".to_string());
    }
    if obj.get("approval_unavailable").and_then(|v| v.as_bool()) == Some(true) {
        return Some("denied: approval could not be requested".to_string());
    }
    obj.get("error").map(|e| {
        let text = e
            .as_str()
            .map(str::to_string)
            .unwrap_or_else(|| e.to_string());
        format!("failed: {}", excerpt(&text, REASON_EXCERPT_CHARS))
    })
}

/// Why a `send_message` result shows the message was not delivered, or
/// `None` when it was.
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
    let reason = ["error", "note"]
        .iter()
        .find_map(|key| value.get(*key).and_then(|v| v.as_str()))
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
        rows: Vec<SessionToolCall>,
    }

    impl Run {
        fn new(agent: &str) -> Self {
            Self {
                run_id: RunId::new(),
                agent: Some(agent.to_string()),
                seq: 0,
                rows: Vec::new(),
            }
        }

        fn unattributed() -> Self {
            Self {
                agent: None,
                ..Self::new("x")
            }
        }

        fn row(&mut self, role: ToolCallRole, tool: &str, minute: u32) -> ToolCallRecord {
            self.seq += 1;
            ToolCallRecord {
                seq: self.seq,
                role,
                tool_name: Some(tool.to_string()),
                tool_id: Some(format!("call_{}", self.seq / 2)),
                tool_invocation_id: None,
                params: None,
                result: None,
                timestamp: Utc.with_ymd_and_hms(2026, 12, 1, 10, minute, 0).unwrap(),
                from_agent: self.agent.clone(),
            }
        }

        /// A call and, when `result` is given, its result row.
        fn call(
            mut self,
            tool: &str,
            params: serde_json::Value,
            result: Option<serde_json::Value>,
            minute: u32,
        ) -> Self {
            let mut call = self.row(ToolCallRole::Assistant, tool, minute);
            call.tool_id = Some(format!("call_{}", self.seq));
            call.params = Some(params.to_string());
            let tool_id = call.tool_id.clone();
            self.rows.push(SessionToolCall {
                run_id: self.run_id,
                record: call,
            });
            if let Some(result) = result {
                let mut row = self.row(ToolCallRole::Tool, tool, minute);
                row.tool_id = tool_id;
                row.result = Some(match result {
                    serde_json::Value::String(s) => s,
                    other => other.to_string(),
                });
                self.rows.push(SessionToolCall {
                    run_id: self.run_id,
                    record: row,
                });
            }
            self
        }
    }

    fn delivered() -> Option<serde_json::Value> {
        Some(serde_json::json!({"delivered": true, "dm_session_id": "x", "note": "ok"}))
    }

    /// Only the reader's own calls are listed: the peer's calls in the same
    /// DM session stay private, and a row with no `from_agent` is not
    /// guessed to be the reader's.
    #[test]
    fn own_dm_actions_lists_reader_calls_only() {
        let lead = Run::new("Lead").call(
            "send_message",
            serde_json::json!({"to": "Coder", "message": "Fix the float bug."}),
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
                serde_json::json!({"to": "Coder", "message": "peer private"}),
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
            .call(
                "send_message",
                serde_json::json!({"to": "Coder", "message": long_message}),
                delivered(),
                2,
            )
            .call(
                "send_message",
                serde_json::json!({"to": "Reviewer", "message": "done?"}),
                Some(serde_json::json!({"delivered": false, "folded": true,
                    "note": "You are already in a direct conversation with 'Reviewer'."})),
                2,
            )
            .call(
                "send_message",
                serde_json::json!({"to": "Ghost", "message": "hi"}),
                Some(serde_json::json!({"error": "Agent 'Ghost' not found."})),
                2,
            )
            .call(
                "send_message",
                serde_json::json!({"to": "Coder", "message": "and this"}),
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
            "[10:02] sent to \"Reviewer\": \"done?\" (not delivered: You are already in a \
             direct conversation with 'Reviewer'.)"
        );
        assert_eq!(
            lines[4],
            "[10:02] sent to \"Ghost\": \"hi\" (not delivered: Agent 'Ghost' not found.)"
        );
        assert_eq!(
            lines[5],
            "[10:02] sent to \"Coder\": \"and this\" (not delivered: Message delivery failed: \
             bus closed)"
        );
        assert_eq!(lines[6], "[10:03] wrote src/calc.py");
        assert_eq!(
            lines[7],
            "[10:03] edited src/x.py (failed: old_string not found)"
        );
        assert!(
            lines[8].starts_with("[10:04] ran: pytest -q tests/test_a.py")
                && lines[8].ends_with("… (exit 1)"),
            "{}",
            lines[8]
        );
        assert!(
            lines[8].chars().count() < 200,
            "the command is cut: {}",
            lines[8]
        );
        assert_eq!(lines[9], "[10:05] 1 read-only lookup (list_agents)");
        assert_eq!(
            lines[10],
            "[10:06] gave subagent \"tester\" in the background: \"Run the suite\""
        );
        assert_eq!(lines[11], "[10:07] ended the conversation");
        assert_eq!(lines.len(), 12, "{out}");
    }

    /// A send whose result row never landed (the run was cut short between
    /// the call and its result) is not claimed delivered.
    #[test]
    fn own_dm_actions_marks_a_send_with_no_result() {
        let run = Run::new("Lead").call(
            "send_message",
            serde_json::json!({"to": "Coder", "message": "hi"}),
            None,
            0,
        );
        let out = format_own_dm_actions(&run.rows, "Lead", DM_OWN_ACTIONS_MAX_CHARS);
        assert!(out.ends_with("\"hi\" (outcome not recorded)"), "{out}");
    }

    /// A result is matched to its call within its own run: providers reuse
    /// short tool ids across runs, so `call_1` in one run says nothing about
    /// `call_1` in another.
    #[test]
    fn own_dm_actions_matches_results_within_the_run() {
        let failed = Run::new("Lead").call(
            "send_message",
            serde_json::json!({"to": "Coder", "message": "first"}),
            Some(serde_json::json!({"error": "nope"})),
            0,
        );
        let ok = Run::new("Lead").call(
            "send_message",
            serde_json::json!({"to": "Coder", "message": "second"}),
            delivered(),
            1,
        );
        assert_eq!(failed.rows[0].record.tool_id, ok.rows[0].record.tool_id);
        let records = [failed.rows, ok.rows].concat();
        let out = format_own_dm_actions(&records, "Lead", DM_OWN_ACTIONS_MAX_CHARS);
        assert!(out.contains("\"first\" (not delivered: nope)"), "{out}");
        assert!(out.ends_with("\"second\""), "{out}");
    }

    #[test]
    fn own_dm_actions_truncates_oldest_with_note() {
        let mut run = Run::new("Lead");
        for i in 0..40 {
            run = run.call(
                "send_message",
                serde_json::json!({"to": "Coder", "message": format!("step {i} {}", "y".repeat(60))}),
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
            serde_json::json!({"to": "Coder", "message": "z".repeat(200)}),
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
    fn excerpt_is_char_safe() {
        assert_eq!(excerpt("héllo wörld", 4), "héll…");
        assert_eq!(excerpt("a\n\n  b", 10), "a b");
    }
}
