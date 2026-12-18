import { describe, expect, it } from "vitest";

import { visibleTranscriptRows } from "../crates/alms-gateway/static/ui/utils/transcript-rows.js";

const STOPPED = "run-stopped";
const OTHER = "run-other";

const approval = { id: 1, type: "approval", approvalId: "a1", runId: STOPPED };
const reply = { id: 2, type: "agent", text: "working on it" };

/**
 * While a run is stopped for a decision its "Thinking" row is left out, since
 * it would contradict the approval card beside it. PR #225 first did that by
 * dropping every thinking row whenever any approval existed, which also hid
 * rows that were still true: a message queued behind the stopped run, a reply
 * to a peer, a scheduled job. These cases pin the narrower rule.
 */
describe("visibleTranscriptRows", () => {
  it("returns the list untouched when nothing is waiting for a decision", () => {
    const rows = [reply, { id: 3, type: "thinking", runId: STOPPED }];
    expect(visibleTranscriptRows(rows)).toBe(rows);
  });

  it("leaves out the stopped run's own thinking row", () => {
    const rows = [reply, { id: 3, type: "thinking", runId: STOPPED }, approval];
    expect(visibleTranscriptRows(rows).map((r) => r.id)).toEqual([2, 1]);
  });

  it("keeps another run's thinking row", () => {
    const other = { id: 3, type: "thinking", runId: OTHER, source: "peer:heph" };
    expect(visibleTranscriptRows([approval, other])).toContain(other);
  });

  it("keeps a scheduled job's row from another run", () => {
    const job = { id: 3, type: "thinking", runId: OTHER, source: "job" };
    expect(visibleTranscriptRows([approval, job])).toContain(job);
  });

  it("keeps a queued row, even one that names the stopped run", () => {
    // "Queued, position N" says a message is waiting its turn. That stays
    // true, and is exactly what the operator wants to know, while a run is
    // stopped in front of it.
    const queued = { id: 3, type: "thinking", runId: STOPPED, queuedBehind: 1 };
    const queuedOther = { id: 4, type: "thinking", runId: OTHER, queuedBehind: 2 };
    const visible = visibleTranscriptRows([approval, queued, queuedOther]);
    expect(visible).toContain(queued);
    expect(visible).toContain(queuedOther);
  });

  it("keeps the optimistic 'Sending' row", () => {
    const sending = { id: 3, type: "thinking", pending: true };
    expect(visibleTranscriptRows([approval, sending])).toContain(sending);
  });

  it("treats a thinking row with no run id as the stopped run's", () => {
    // It cannot be told apart from the stopped run's own indicator, and
    // showing "Thinking" beside an approval card is the worse mistake.
    const anonymous = { id: 3, type: "thinking" };
    expect(visibleTranscriptRows([approval, anonymous])).not.toContain(anonymous);
  });

  it("handles approvals from two runs at once", () => {
    const second = { id: 5, type: "approval", approvalId: "a2", runId: OTHER };
    const rows = [
      approval,
      second,
      { id: 3, type: "thinking", runId: STOPPED },
      { id: 4, type: "thinking", runId: OTHER },
      { id: 6, type: "thinking", runId: "run-third" },
    ];
    expect(visibleTranscriptRows(rows).map((r) => r.id)).toEqual([1, 5, 6]);
  });
});
