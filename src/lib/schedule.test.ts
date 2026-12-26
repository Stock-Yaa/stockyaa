import assert from "node:assert/strict";
import { test } from "node:test";
import { monthDayList, weekdayOf, weekStartOf, type SlotRule, type Span } from "./roster";
import {
  agreedOvertime,
  buildSchedule,
  changeProblems,
  choiceSpan,
  clockTexts,
  daysOffExpected,
  daysOffOf,
  nextMonthOf,
  personProblems,
  shiftNameOf,
  shiftTimes,
  summarise,
  usualOpening,
  wishReasons,
  type ScheduleDay,
  type SchedulePerson,
  type SchedulePlan,
  type ScheduleRules,
} from "./schedule";

const h = (from: number, to: number): Span => ({ start: from * 60, end: to * 60 });
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const JAN = monthDayList("2027-01");
const jan = (...days: number[]) => new Set(days.map((d) => `2027-01-${String(d).padStart(2, "0")}`));

const RULES: ScheduleRules = {
  normalDayMinutes: 480,
  breakMinutes: 0,
  breakAfterMinutes: 300,
  capWeekMinutes: 36 * 60,
  maxRun: 6,
  requirePharmacist: false,
  slots: [],
};

const month = (open: (day: string) => Span | null = () => h(8, 21)): ScheduleDay[] =>
  JAN.map((day) => ({ day, open: open(day), publicHoliday: day === "2027-01-01", others: [] }));

const person = (id: string, more: Partial<SchedulePerson> = {}): SchedulePerson => ({
  id,
  pharmacist: false,
  positions: [],
  pref: "any",
  otDays: EVERY_DAY,
  wishes: new Set(),
  leave: new Set(),
  away: new Set(),
  notEmployed: new Set(),
  weeklyDayOff: null,
  runBefore: 0,
  daysOff: 6,
  extraBefore: new Map(),
  ...more,
});

/** The people and wishes of the client's example. */
const EXAMPLE = [
  person("K", { pref: "morning", otDays: [0, 1, 2, 3, 4, 5], wishes: jan(12, 22), leave: jan(14, 15) }),
  person("A", { pref: "evening", otDays: [1, 2, 3, 4, 5, 6], wishes: jan(3, 14, 20, 30), runBefore: 3 }),
];

const asWork = (plan: SchedulePlan, rules = RULES) =>
  new Map(
    [...plan].map(([id, days]) => [
      id,
      new Map(
        [...days].map(([day, s]) => [day, [{ ...s, work: s.end - s.start - (s.end - s.start > rules.breakAfterMinutes ? rules.breakMinutes : 0) }]]),
      ),
    ]),
  );
const text = (span: Span | undefined) => (span ? `${span.start / 60}-${span.end / 60}` : "off");
const openHoursMissed = (days: ScheduleDay[], plan: SchedulePlan) =>
  days.filter(({ day, open }) => {
    if (!open) return false;
    const shifts = [...plan.values()].flatMap((p) => p.get(day) ?? []).sort((a, b) => a.start - b.start);
    let at = open.start;
    for (const s of shifts) if (s.start <= at) at = Math.max(at, s.end);
    return at < open.end;
  }).length;

test("the client's example: covered all month, six days off each, only the impossible wish refused", () => {
  const days = month();
  const plan = buildSchedule(days, EXAMPLE, RULES);
  assert.equal(openHoursMissed(days, plan), 0);
  assert.deepEqual(personProblems(days, EXAMPLE, RULES, asWork(plan)), []);
  const [k, a] = EXAMPLE;
  for (const p of EXAMPLE) assert.equal(daysOffOf(p, days, (d) => plan.get(p.id)!.has(d)).length, 6);
  for (const day of k.leave) assert.equal(plan.get("K")!.has(day), false);
  for (const day of k.wishes) assert.equal(plan.get("K")!.has(day), false);
  assert.deepEqual([...a.wishes].filter((d) => plan.get("A")!.has(d)), ["2027-01-14", "2027-01-30"]);
  const why = wishReasons(days, EXAMPLE, RULES, asWork(plan));
  assert.deepEqual(why("A", "2027-01-14"), { why: "leave", ids: ["K"] });
  // K said no to overtime on Saturdays.
  assert.deepEqual(why("A", "2027-01-30"), { why: "noOvertime", ids: ["K"] });
});

test("both at work: morning and evening of 8 h; one alone: the whole opening time", () => {
  const days = month();
  const plan = buildSchedule(days, EXAMPLE, RULES);
  for (const { day } of days) {
    const pair = [text(plan.get("K")!.get(day)), text(plan.get("A")!.get(day))].join(" ");
    assert.ok(["8-16 13-21", "8-21 off", "off 8-21"].includes(pair), `${day}: ${pair}`);
  }
});

test("the same input gives the same schedule", () => {
  assert.deepEqual(buildSchedule(month(), EXAMPLE, RULES), buildSchedule(month(), EXAMPLE, RULES));
});

test("nobody gets overtime on a day they did not agree to", () => {
  const people = [person("a", { otDays: [] }), person("b", { otDays: [1, 2] })];
  const days = month();
  const plan = buildSchedule(days, people, RULES);
  for (const p of people) {
    for (const [day, span] of plan.get(p.id)!) if (span.end - span.start > 480) assert.ok(agreedOvertime(p, day), `${p.id} ${day}`);
    assert.equal(daysOffOf(p, days, (d) => plan.get(p.id)!.has(d)).length, 6);
  }
  // a's days off fall where b can stay all day.
  for (const day of daysOffOf(people[0], days, (d) => plan.get("a")!.has(d))) assert.ok([1, 2].includes(weekdayOf(day)), day);
});

test("the same preferred shift: they take turns", () => {
  const days = month();
  const people = [person("a", { pref: "morning" }), person("b", { pref: "morning" })];
  const sums = summarise(days, people, RULES, asWork(buildSchedule(days, people, RULES)));
  const [a, b] = [sums.get("a")!.shiftWishes!, sums.get("b")!.shiftWishes!];
  assert.ok(Math.abs(a.got - b.got) <= 1);
  assert.equal(a.got + b.got, a.of);
});

test("each day's own opening hours: short days, closed days and holidays", () => {
  // Closed on Sundays, 09:00–14:00 on Saturdays.
  const days = month((day) => (weekdayOf(day) === 0 ? null : weekdayOf(day) === 6 ? h(9, 14) : h(9, 20)));
  const people = [person("a"), person("b")];
  const plan = buildSchedule(days, people, RULES);
  assert.equal(openHoursMissed(days, plan), 0);
  for (const p of people) {
    // Five Sundays closed: one more day off makes six.
    assert.equal(daysOffExpected(p, days), 6);
    assert.equal(daysOffOf(p, days, (d) => plan.get(p.id)!.has(d)).length, 6);
    assert.equal([...plan.get(p.id)!.keys()].some((d) => weekdayOf(d) === 0), false);
  }
  assert.equal(text([...plan.values()].flatMap((p) => p.get("2027-01-09") ?? [])[0]), "9-14");
});

test("the unpaid break makes shifts longer, not the work", () => {
  const rules = { ...RULES, breakMinutes: 60 };
  const times = shiftTimes(h(8, 21), rules);
  assert.deepEqual(times, { morning: h(8, 17), evening: h(12, 21), full: h(8, 21) });
  assert.equal(shiftNameOf(h(12, 21), times), "evening");
  assert.equal(shiftNameOf(h(10, 21), times), null);
});

test("a larger team: covered, rules kept, one pharmacist always there", () => {
  const people = Array.from({ length: 5 }, (_, i) =>
    person(`p${i}`, {
      pharmacist: i < 3,
      pref: (["morning", "evening", "any"] as const)[i % 3],
      otDays: i === 4 ? [] : EVERY_DAY,
      wishes: jan(5 + i, 12 + i, 20 + i),
      runBefore: i,
    }),
  );
  const days = month();
  const rules = { ...RULES, requirePharmacist: true };
  const plan = buildSchedule(days, people, rules);
  assert.equal(openHoursMissed(days, plan), 0);
  assert.deepEqual(personProblems(days, people, rules, asWork(plan)), []);
  const pharmacists = new Map([...plan].filter(([id]) => people.find((p) => p.id === id)!.pharmacist));
  assert.equal(openHoursMissed(days, pharmacists), 0);
  const sums = summarise(days, people, rules, asWork(plan));
  const got = [...sums.values()].reduce((n, s) => n + s.dayWishes!.got, 0);
  assert.ok(got >= 13, `only ${got} of 15 day-off wishes`);
});

test("staffing rules are kept where the team allows it", () => {
  const twoAtNoon: SlotRule = {
    weekdays: EVERY_DAY,
    slotStart: "10:00",
    slotEnd: "12:00",
    minPeople: 2,
    maxPeople: null,
    pharmacists: 0,
    assistants: 0,
    cashiers: 0,
  };
  const people = [person("a"), person("b"), person("c"), person("d")];
  const plan = buildSchedule(month(), people, { ...RULES, slots: [twoAtNoon] });
  for (const day of JAN) {
    const there = people.filter((p) => (plan.get(p.id)!.get(day)?.start ?? 9999) <= 600);
    assert.ok(there.length >= 2, `${day}: ${there.length}`);
  }
});

test("the weekly limit is never passed: the empty hours show instead", () => {
  // Alone for a week that has a public holiday on every day but one.
  const days = month().map((d) => ({ ...d, publicHoliday: d.day >= "2027-01-04" && d.day <= "2027-01-07" }));
  const people = [person("a"), person("b", { leave: jan(4, 5, 6, 7, 8, 9, 10) })];
  const plan = buildSchedule(days, people, RULES);
  assert.equal(personProblems(days, people, RULES, asWork(plan)).some((p) => p.problem === "cap"), false);
  assert.ok(openHoursMissed(days, plan) > 0);
});

test("overtime already rostered elsewhere counts in its week", () => {
  const people = [person("a", { extraBefore: new Map([["2027-01-04", 36 * 60]]) }), person("b")];
  const plan = buildSchedule(month(), people, RULES);
  const week = [...plan.get("a")!].filter(([day]) => weekStartOf(day) === "2027-01-04");
  assert.ok(week.every(([, s]) => s.end - s.start <= 480));
});

test("problems after changes by hand", () => {
  const days = month();
  const [k, a] = EXAMPLE;
  const plan = new Map([
    ["K", new Map(JAN.slice(0, 15).map((day) => [day, [{ ...h(8, 21), work: 780 }]]))],
    ["A", new Map<string, (Span & { work: number })[]>()],
  ]);
  const found = personProblems(days, [k, a], RULES, plan);
  const of = (problem: string) => found.find((p) => p.id === "K" && p.problem === problem);
  assert.deepEqual(of("run"), { problem: "run", id: "K", days: 15 });
  assert.deepEqual(of("leave"), { problem: "leave", id: "K", days: ["2027-01-14", "2027-01-15"] });
  assert.deepEqual(of("overtime"), { problem: "overtime", id: "K", days: ["2027-01-02", "2027-01-09"] });
  assert.deepEqual(of("daysOff"), { problem: "daysOff", id: "K", count: 16, expected: 6 });
});

test("limits a changed shift would break", () => {
  const days = month();
  const works = (...at: number[]) => new Map([...jan(...at)].map((day) => [day, [{ ...h(8, 16), work: 480 }]]));
  const plan = new Map([["a", works(1, 2, 3, 5, 6, 7)]]);
  const people = [person("a", { runBefore: 2 })];
  const change = (day: string, shift: Span | null) => changeProblems(days, people, RULES, plan, { id: "a", day, shift });
  // 2 days in December, then 1 to 7 January.
  assert.deepEqual(change("2027-01-04", h(8, 16)), [{ problem: "run", id: "a", days: 9 }]);
  assert.deepEqual(change("2027-01-08", h(8, 16)), []);
  assert.deepEqual(change("2027-01-05", null), []);
  // Too long already, and the change does not make it longer.
  const long = new Map([["a", works(1, 2, 3, 4, 5, 6, 7)]]);
  assert.deepEqual(changeProblems(days, people, RULES, long, { id: "a", day: "2027-01-07", shift: h(13, 21) }), []);
});

test("choices in the dialog", () => {
  const times = shiftTimes(h(8, 21), RULES);
  assert.deepEqual(choiceSpan("evening", times, "", ""), h(13, 21));
  assert.equal(choiceSpan("off", times, "", ""), null);
  assert.deepEqual(choiceSpan("other", null, "10:00", "18:30"), { start: 600, end: 1110 });
  assert.equal(choiceSpan("other", times, "", "18:00"), "invalid");
  assert.equal(choiceSpan("morning", null, "", ""), "invalid");
  assert.deepEqual(clockTexts(h(16, 24)), { startsAt: "16:00", endsAt: "00:00" });
  assert.equal(nextMonthOf("2026-12-26"), "2027-01");
  assert.deepEqual(usualOpening([{ open: h(8, 21) }, { open: null }, { open: h(8, 21) }]), { open: h(8, 21), everyDay: false });
});
