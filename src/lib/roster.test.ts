// Tests for the roster, leave entitlements and actual hours against the roster (Module 4, phase C): npm test.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LEAVE_DEFAULTS, leaveDayCount, monthsBetween, paidPortion } from "./leave";
import {
  capMinutes,
  classifyShift,
  clockSpan,
  dayCoverage,
  daysOffShort,
  extraCost,
  formatClock,
  hourlyRateOf,
  longestRun,
  minimumOt,
  monthDayList,
  openingOn,
  parseClock,
  weekStartOf,
  weekdayOf,
  workMinutes,
  type RosterPerson,
  type SlotRule,
} from "./roster";
import { checkEntry } from "./roster-time";

const RULES = {
  hourlyRateDays: 30,
  normalHoursDay: 8,
  otRate: 1.5,
  holidayRateMonthly: 1,
  holidayRateHourly: 2,
  holidayOtRate: 3,
};

describe("clock times", () => {
  it("reads and writes HH:MM", () => {
    assert.equal(parseClock("09:30"), 570);
    assert.equal(parseClock("24:00"), 1440);
    assert.equal(parseClock("25:00"), null);
    assert.equal(parseClock("9h"), null);
    assert.equal(formatClock(1560), "02:00");
  });
  it("a shift ending before it starts ends the next day", () => {
    assert.deepEqual(clockSpan("22:00", "06:00"), { start: 1320, end: 1800 });
    assert.equal(workMinutes({ startsAt: "09:00", endsAt: "18:00", breakMinutes: 60 }), 480);
  });
  it("weeks start on Monday", () => {
    assert.equal(weekdayOf("2026-12-13"), 0); // Sunday
    assert.equal(weekStartOf("2026-12-13"), "2026-12-07");
    assert.equal(weekStartOf("2026-12-14"), "2026-12-14");
    assert.equal(monthDayList("2027-02").length, 28);
  });
});

const people = new Map<string, RosterPerson>([
  ["ph", { profileId: "ph", name: "Pharmacist", pharmacist: true, positions: ["pharmacist"] }],
  ["ca", { profileId: "ca", name: "Cashier", pharmacist: false, positions: ["cashier"] }],
  ["nolicence", { profileId: "nolicence", name: "No licence", pharmacist: false, positions: ["pharmacist"] }],
]);
const open = { start: 9 * 60, end: 21 * 60 };

describe("coverage", () => {
  it("finds the 3 h gap after a 09:00–18:00 shift when open 09:00–21:00 (spec example)", () => {
    const cover = dayCoverage({
      day: "2026-12-14",
      open,
      shifts: [{ profileId: "ph", day: "2026-12-14", startsAt: "09:00", endsAt: "18:00" }],
      people,
      rules: [],
      requirePharmacist: true,
    });
    assert.equal(cover.openMinutes, 720);
    assert.equal(cover.gapMinutes, 180);
    assert.equal(cover.noPharmacistMinutes, 180);
    assert.deepEqual(
      cover.segments.map((s) => [formatClock(s.start), formatClock(s.end), s.status]),
      [
        ["09:00", "18:00", "ok"],
        ["18:00", "21:00", "under"],
      ],
    );
  });
  it("a person with the pharmacist position but no licence is not a pharmacist (acceptance 6)", () => {
    const cover = dayCoverage({
      day: "2026-12-14",
      open,
      shifts: [{ profileId: "nolicence", day: "2026-12-14", startsAt: "09:00", endsAt: "21:00" }],
      people,
      rules: [],
      requirePharmacist: true,
    });
    assert.equal(cover.noPharmacistMinutes, 720);
    assert.equal(cover.gapMinutes, 0);
  });
  it("checks staffing rules per slot, and one person can hold several positions", () => {
    const rules: SlotRule[] = [
      { weekdays: [1], slotStart: "17:00", slotEnd: "21:00", minPeople: 2, maxPeople: 2, pharmacists: 1, assistants: 0, cashiers: 1 },
    ];
    const cover = dayCoverage({
      day: "2026-12-14", // Monday
      open,
      shifts: [
        { profileId: "ph", day: "2026-12-14", startsAt: "09:00", endsAt: "21:00" },
        { profileId: "ca", day: "2026-12-14", startsAt: "18:00", endsAt: "21:00" },
      ],
      people,
      rules,
      requirePharmacist: true,
    });
    const at = (clock: string) => cover.segments.find((s) => s.start <= parseClock(clock)! && s.end > parseClock(clock)!)!;
    assert.equal(at("10:00").status, "ok");
    assert.deepEqual(at("17:30").problems, ["fewPeople", "fewCashiers"]);
    assert.equal(at("19:00").status, "ok");
  });
  it("flags overstaffing in amber", () => {
    const rules: SlotRule[] = [
      { weekdays: [1], slotStart: "09:00", slotEnd: "21:00", minPeople: 1, maxPeople: 1, pharmacists: 0, assistants: 0, cashiers: 0 },
    ];
    const cover = dayCoverage({
      day: "2026-12-14",
      open,
      shifts: [
        { profileId: "ph", day: "2026-12-14", startsAt: "09:00", endsAt: "21:00" },
        { profileId: "ca", day: "2026-12-14", startsAt: "09:00", endsAt: "12:00" },
      ],
      people,
      rules,
      requirePharmacist: true,
    });
    assert.equal(cover.overMinutes, 180);
  });
  it("counts a night shift from the day before", () => {
    const cover = dayCoverage({
      day: "2026-12-15",
      open: { start: 0, end: 360 },
      shifts: [{ profileId: "ph", day: "2026-12-14", startsAt: "22:00", endsAt: "06:00" }],
      people,
      rules: [],
      requirePharmacist: true,
    });
    assert.equal(cover.underMinutes, 0);
  });
  it("uses a date's special hours over the weekday's", () => {
    const weekly = new Map([[1, { opensAt: "09:00", closesAt: "21:00" }]]);
    const dates = new Map([["2026-12-14", { opensAt: null, closesAt: null }]]);
    assert.equal(openingOn("2026-12-14", weekly, dates), null);
    assert.deepEqual(openingOn("2026-12-21", weekly, dates), open);
  });
});

describe("overtime and holiday work", () => {
  it("prices the spec's example: 10 h of workday OT on 15,000 a month = 937.50", () => {
    const rate = hourlyRateOf("monthly", 15000, RULES);
    assert.equal(rate, 62.5);
    const pay = classifyShift({ kind: "planned_ot", startsAt: "18:00", endsAt: "04:00", breakMinutes: 0 }, 480, false);
    assert.equal(pay.ot, 600);
    assert.equal(extraCost(pay, "monthly", rate, RULES), 937.5);
  });
  it("holiday work: 8 normal hours at +1× for monthly staff = 500, beyond 8 h at 3×", () => {
    const pay = classifyShift({ kind: "holiday", startsAt: "09:00", endsAt: "19:00", breakMinutes: 60 }, 480, true);
    assert.deepEqual(pay, { normal: 0, ot: 0, holiday: 480, holidayOt: 60 });
    assert.equal(extraCost({ ...pay, holidayOt: 0 }, "monthly", 62.5, RULES), 500);
    assert.equal(extraCost({ normal: 0, ot: 0, holiday: 0, holidayOt: 60 }, "monthly", 62.5, RULES), 187.5);
    assert.equal(extraCost({ normal: 0, ot: 0, holiday: 60, holidayOt: 0 }, "hourly", 50, RULES), 100);
  });
  it("a fixed overtime rate replaces the multiple; a day off keeps 3× until it has its own rate", () => {
    const fixed = { mode: "fixed" as const, rate: 160, holidayRate: null, from: "2026-12-01" };
    const ot = { normal: 0, ot: 600, holiday: 0, holidayOt: 0 };
    const dayOff = { normal: 0, ot: 0, holiday: 0, holidayOt: 60 };
    assert.equal(extraCost(ot, "monthly", 100, RULES, fixed), 1600);
    assert.equal(extraCost(ot, "monthly", 100, RULES), 1500);
    assert.equal(extraCost(dayOff, "monthly", 100, RULES, fixed), 300);
    assert.equal(extraCost(dayOff, "monthly", 100, RULES, { ...fixed, holidayRate: 320 }), 320);
  });
  it("legal minimum on 24,000 a month: 150 an hour, 300 on a day off, from the pay in force", () => {
    const pay = [
      { payType: "monthly" as const, amount: 24000, from: "2026-01-01" },
      { payType: "hourly" as const, amount: 120, from: "2027-01-01" },
    ];
    assert.deepEqual(minimumOt(pay, "2026-12-31", RULES), { workday: 150, holiday: 300 });
    assert.deepEqual(minimumOt(pay, "2027-01-01", RULES), { workday: 180, holiday: 360 });
    assert.equal(minimumOt(pay, "2025-12-31", RULES), null);
  });
  it("planned OT on a day off is holiday overtime (3×)", () => {
    const pay = classifyShift({ kind: "planned_ot", startsAt: "09:00", endsAt: "12:00", breakMinutes: 0 }, 480, true);
    assert.equal(pay.holidayOt, 180);
  });
  it("counts OT plus holiday work against the weekly cap: the 37th hour is over 36", () => {
    const week = [
      classifyShift({ kind: "holiday", startsAt: "08:00", endsAt: "20:00", breakMinutes: 0 }, 480, true),
      classifyShift({ kind: "planned_ot", startsAt: "08:00", endsAt: "20:00", breakMinutes: 0 }, 480, false),
      classifyShift({ kind: "planned_ot", startsAt: "08:00", endsAt: "20:00", breakMinutes: 0 }, 480, false),
    ];
    const total = week.reduce((sum, pay) => sum + capMinutes(pay), 0);
    assert.equal(total, 36 * 60);
    const more = capMinutes(classifyShift({ kind: "planned_ot", startsAt: "08:00", endsAt: "09:00", breakMinutes: 0 }, 480, false));
    assert.ok(total + more > 36 * 60);
  });
});

describe("days off", () => {
  const week = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"];
  it("warns about 7 days in a row", () => {
    assert.equal(longestRun(week, new Set(week)), 7);
    assert.equal(longestRun(week, new Set(week.slice(1))), 6);
  });
  it("checks the day-off rule (e.g. 2 a week)", () => {
    assert.equal(daysOffShort(week, new Set(week.slice(1)), 2), 1);
    assert.equal(daysOffShort(week, new Set(week.slice(2)), 2), 0);
  });
});

describe("leave", () => {
  it("has Oil's legal defaults", () => {
    assert.equal(LEAVE_DEFAULTS.sick.paidDays, 30);
    assert.equal(LEAVE_DEFAULTS.annual.minServiceMonths, 12);
    assert.equal(LEAVE_DEFAULTS.maternity.allowanceDays, 120);
    assert.equal(LEAVE_DEFAULTS.maternity.paidDays, 60);
    assert.equal(LEAVE_DEFAULTS.paternity.paidDays, 15);
  });
  it("pays what is left of the year's paid days", () => {
    assert.equal(paidPortion(LEAVE_DEFAULTS.personal, 2, 0, 24), 2);
    assert.equal(paidPortion(LEAVE_DEFAULTS.personal, 2, 2, 24), 1);
    assert.equal(paidPortion(LEAVE_DEFAULTS.maternity, 120, 0, 24), 60);
    assert.equal(paidPortion(LEAVE_DEFAULTS.unpaid, 3, 0, 24), 0);
  });
  it("pays annual leave only after a year of service", () => {
    assert.equal(paidPortion(LEAVE_DEFAULTS.annual, 2, 0, 11), 0);
    assert.equal(paidPortion(LEAVE_DEFAULTS.annual, 2, 0, 12), 2);
    assert.equal(monthsBetween("2026-01-10", "2027-01-09"), 11);
    assert.equal(monthsBetween("2026-01-10", "2027-01-10"), 12);
    assert.equal(leaveDayCount("2026-12-30", "2027-01-02"), 4);
  });
});

describe("actual hours against the roster", () => {
  const tz = "Asia/Bangkok";
  const at = (local: string) => new Date(`${local}:00+07:00`);
  const shift = { day: "2026-12-14", startsAt: "09:00", endsAt: "18:00", kind: "normal" as const };
  it("logs late arrival and early leave past the grace minutes", () => {
    const check = checkEntry({ clockIn: at("2026-12-14T09:12"), clockOut: at("2026-12-14T17:50") }, 458, [shift], tz, 5, 480);
    assert.equal(check.lateMinutes, 12);
    assert.equal(check.earlyMinutes, 10);
    assert.equal(check.extraMinutes, 0);
  });
  it("ignores lateness within the grace minutes", () => {
    const check = checkEntry({ clockIn: at("2026-12-14T09:04"), clockOut: at("2026-12-14T18:00") }, 476, [shift], tz, 5, 480);
    assert.equal(check.lateMinutes, 0);
  });
  it("time beyond the shift is extra, to be approved (acceptance 4)", () => {
    const check = checkEntry({ clockIn: at("2026-12-14T09:00"), clockOut: at("2026-12-14T20:00") }, 600, [shift], tz, 5, 480);
    assert.equal(check.extraMinutes, 120);
  });
  it("time in a planned-OT shift is already approved", () => {
    const ot = { day: "2026-12-14", startsAt: "18:00", endsAt: "21:00", kind: "planned_ot" as const };
    const check = checkEntry({ clockIn: at("2026-12-14T09:00"), clockOut: at("2026-12-14T21:00") }, 660, [shift, ot], tz, 5, 480);
    assert.equal(check.extraMinutes, 0);
    assert.equal(check.plannedOtMinutes, 180);
  });
  it("a day with no shift: only time beyond the normal day is extra", () => {
    const check = checkEntry({ clockIn: at("2026-12-15T09:00"), clockOut: at("2026-12-15T19:00") }, 540, [shift], tz, 5, 480);
    assert.equal(check.rostered, false);
    assert.equal(check.extraMinutes, 60);
  });
});
