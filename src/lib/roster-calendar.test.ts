// Tests for what the roster calendar shows: npm test.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTranslator, getMessages } from "@/i18n/messages";
import { createFormat } from "./format";
import type { Segment } from "./roster";
import { dayIssues, dayListText, groupIssues, issueState, issueText, laneLayout, personColors } from "./roster-calendar";

const t = createTranslator(getMessages("en"));
const f = createFormat("en");
const TODAY = "2026-12-26";
const open = { start: 480, end: 1260 };
const segment = (start: number, end: number, problems: Segment["problems"]): Segment => ({
  start,
  end,
  people: [],
  problems,
  status: problems.length === 0 ? "ok" : problems.every((p) => p === "tooMany") ? "over" : "under",
});

describe("day problems", () => {
  it("joins one gap cut by a staffing rule, and leaves covered time out", () => {
    const issues = dayIssues(
      [segment(480, 1020, []), segment(1020, 1080, ["gap", "noPharmacist"]), segment(1080, 1260, ["gap", "noPharmacist", "fewCashiers"])],
      open,
    );
    assert.deepEqual(issues, [{ start: 1020, end: 1260, problems: ["gap"], over: false, allDay: false }]);
  });
  it("past days are never urgent; empty days far ahead are not planned yet", () => {
    assert.equal(issueState("2026-12-25", { allDay: false, problems: ["gap"] }, TODAY), "past");
    assert.equal(issueState(TODAY, { allDay: false, problems: ["gap"] }, TODAY), "now");
    assert.equal(issueState("2027-01-09", { allDay: true, problems: ["gap"] }, TODAY), "now");
    assert.equal(issueState("2027-01-10", { allDay: true, problems: ["gap"] }, TODAY), "later");
    assert.equal(issueState("2027-01-10", { allDay: true, problems: ["noPharmacist"] }, TODAY), "now");
  });
  it("says it in a few words", () => {
    const [issue] = dayIssues([segment(480, 1260, ["gap"])], open);
    assert.equal(issueText({ ...issue, state: "now" }, t), "No one all day");
    assert.equal(issueText({ ...issue, state: "past" }, t), "No shifts");
    assert.equal(issueText({ ...issue, problems: ["noPharmacist"], state: "now" }, t), "No pharmacist all day");
    assert.equal(issueText({ ...issue, allDay: false, start: 1020, state: "now" }, t), "No one 17:00–21:00");
  });
  it("the same problem on several days is one group", () => {
    const issue = (state: "past" | "now") => ({ start: 1200, end: 1260, problems: ["gap" as const], over: false, allDay: false, state });
    const groups = groupIssues([
      { day: "2026-12-24", issues: [issue("past")] },
      { day: "2026-12-28", issues: [issue("now")] },
      { day: "2026-12-30", issues: [issue("now")] },
    ]);
    assert.deepEqual(groups.map((g) => g.days), [["2026-12-24"], ["2026-12-28", "2026-12-30"]]);
  });
});

describe("lists of days", () => {
  it("joins runs and says the month once", () => {
    assert.equal(dayListText(["2026-12-01", "2026-12-03", "2026-12-04"], f.dayShort, t), "1 and 3–4 Dec");
    assert.equal(dayListText(["2026-11-30", "2026-12-07"], f.dayShort, t), "30 Nov and 7 Dec");
    assert.equal(dayListText(["2026-12-30", "2026-12-31", "2027-01-01"], f.dayShort, t), "30 Dec–1 Jan");
  });
});

describe("week layout", () => {
  it("overlapping shifts sit side by side; a later one gets the full width", () => {
    const placed = laneLayout([
      { start: 1000, end: 1200 },
      { start: 480, end: 900 },
      { start: 600, end: 960 },
    ]);
    assert.deepEqual(placed.map((p) => [p.item.start, p.lane, p.lanes]), [[480, 0, 2], [600, 1, 2], [1000, 0, 1]]);
  });
});

describe("colours", () => {
  it("one each, by the person's place in the pharmacy", () => {
    const colors = personColors([{ key: "c", order: 12 }, { key: "a", order: 0 }, { key: "b", order: 3 }]);
    assert.deepEqual([colors.get("a"), colors.get("b"), colors.get("c")], [1, 4, 2]);
    assert.equal(new Set(personColors(Array.from({ length: 12 }, (_, i) => ({ key: String(i), order: i * 5 }))).values()).size, 12);
  });
});
