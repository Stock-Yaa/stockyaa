// Tests for month-end pay (Module 4, phase D), with the spec's worked examples: npm test.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { baseLines, buildSlip, leaveLines, ssoContribution, workLines, type PayLine, type PayRow } from "./payroll";
import { DEFAULT_PAYROLL_RULES, type PayrollRules } from "./payroll-rules";
import { round2 } from "./utils";

const rules = DEFAULT_PAYROLL_RULES;
const thirty: PayrollRules = { ...rules, dailyRateMethod: "thirty" };
const JAN = { from: "2027-01-01", to: "2027-01-31" };
const FEB = { from: "2027-02-01", to: "2027-02-28" };
const JUN = { from: "2027-06-01", to: "2027-06-30" };
const monthly = (amount: number, from = "2020-01-01"): PayRow => ({ payType: "monthly", amount, from });
const total = (lines: PayLine[]) => round2(lines.reduce((sum, l) => sum + l.amount, 0));

describe("base salary", () => {
  it("starts on 10 Jan at 10,000, ÷ calendar days: 7,096.77, then a full February (test 9)", () => {
    const periods = [{ start: "2027-01-10", end: null }];
    const jan = baseLines(periods, [monthly(10000, "2027-01-10")], JAN, rules);
    assert.equal(total(jan), 7096.77);
    assert.equal(jan[0].quantity, 22);
    assert.equal(total(baseLines(periods, [monthly(10000, "2027-01-10")], FEB, rules)), 10000);
  });

  it("÷ 30: 7,333.33 for 22 days; a full 31-day month is exactly the salary (test 10)", () => {
    const periods = [{ start: "2027-01-10", end: null }];
    assert.equal(total(baseLines(periods, [monthly(10000)], JAN, thirty)), 7333.33);
    assert.equal(total(baseLines([{ start: "2026-01-01", end: null }], [monthly(10000)], JAN, thirty)), 10000);
    assert.equal(total(baseLines([{ start: "2026-01-01", end: null }], [monthly(10000)], FEB, thirty)), 10000);
  });

  it("÷ 30 caps a partial month that would pay more than the salary", () => {
    // Employed 1–31 Jan except a gap: 30 days ÷ 30 = the salary, never more.
    const periods = [
      { start: "2026-01-01", end: "2027-01-01" },
      { start: "2027-01-03", end: null },
    ];
    assert.equal(total(baseLines(periods, [monthly(10000)], JAN, thirty)), 10000);
  });

  it("last day 15 Jun at 10,000: 5,000.00 (test 11)", () => {
    assert.equal(total(baseLines([{ start: "2026-01-01", end: "2027-06-15" }], [monthly(10000)], JUN, rules)), 5000);
  });

  it("10,000 then 12,000 from 16 Jan: 11,032.26 (test 12)", () => {
    const pay = [monthly(10000), monthly(12000, "2027-01-16")];
    const lines = baseLines([{ start: "2026-01-01", end: null }], pay, JAN, rules);
    assert.equal(lines.length, 2);
    assert.equal(total(lines), 11032.26);
  });

  it("starts and leaves in the same month", () => {
    assert.equal(total(baseLines([{ start: "2027-01-05", end: "2027-01-14" }], [monthly(31000)], JAN, rules)), 10000);
  });

  it("hourly staff have no base salary", () => {
    assert.equal(baseLines([{ start: "2026-01-01", end: null }], [{ payType: "hourly", amount: 60, from: "2026-01-01" }], JAN, rules).length, 0);
  });
});

describe("hours worked", () => {
  it("monthly: overtime 1.5×, holiday hours +1×, holiday overtime 3×", () => {
    const lines = workLines(
      [
        { day: "2027-01-04", holiday: false, regular: 480, overtime: 600 },
        { day: "2027-01-01", holiday: true, regular: 480, overtime: 60 },
      ],
      [monthly(15000)],
      rules,
    );
    const by = (kind: string) => lines.find((l) => l.kind === kind)!;
    assert.equal(by("ot").amount, 937.5);
    assert.equal(by("holiday").amount, 500);
    assert.equal(by("holiday_ot").amount, 187.5);
    assert.equal(lines.find((l) => l.kind === "hourly"), undefined);
  });

  it("hourly: every hour paid, 2× on a holiday; work beyond a normal day is overtime", () => {
    const lines = workLines(
      [
        { day: "2027-01-04", holiday: false, regular: 600, overtime: 0 },
        { day: "2027-01-01", holiday: true, regular: 240, overtime: 0 },
      ],
      [{ payType: "hourly", amount: 50, from: "2026-01-01" }],
      rules,
    );
    const by = (kind: string) => lines.find((l) => l.kind === kind)!;
    assert.equal(by("hourly").amount, 400);
    assert.equal(by("ot").amount, 150);
    assert.equal(by("holiday").amount, 400);
  });

  it("fixed overtime rate: 10 h × 160 = 1,600; without one still 1.5×", () => {
    const day = [{ day: "2027-01-04", holiday: false, regular: 480, overtime: 600 }];
    const fixed = [{ mode: "fixed" as const, rate: 160, holidayRate: null, from: "2027-01-01" }];
    const [line] = workLines(day, [monthly(24000)], rules, fixed);
    assert.deepEqual([line.quantity, line.rate, line.multiplier, line.amount], [10, 160, null, 1600]);
    const [standard] = workLines(day, [monthly(24000)], rules);
    assert.deepEqual([standard.rate, standard.multiplier, standard.amount], [100, 1.5, 1500]);
  });

  it("a new overtime rate applies from its date, and can go back to the multiple", () => {
    const work = (day: string) => ({ day, holiday: false, regular: 480, overtime: 60 });
    const rates = [
      { mode: "fixed" as const, rate: 160, holidayRate: null, from: "2027-01-10" },
      { mode: "multiplier" as const, rate: null, holidayRate: null, from: "2027-01-20" },
    ];
    const lines = workLines([work("2027-01-09"), work("2027-01-10"), work("2027-01-19"), work("2027-01-20")], [monthly(24000)], rules, rates);
    assert.deepEqual(lines.map((l) => [l.quantity, l.rate, l.multiplier, l.amount]), [[2, 100, 1.5, 300], [2, 160, null, 320]]);
  });

  it("overtime on a day off: its own fixed rate, or 3× when blank; normal hours that day are unchanged", () => {
    const day = [{ day: "2027-01-01", holiday: true, regular: 480, overtime: 60 }];
    const row = { mode: "fixed" as const, rate: 160, holidayRate: 320, from: "2027-01-01" };
    const amounts = (ot: (typeof row | { mode: "fixed"; rate: number; holidayRate: null; from: string })[]) =>
      workLines(day, [monthly(24000)], rules, ot).map((l) => l.amount);
    assert.deepEqual(amounts([row]), [800, 320]);
    assert.deepEqual(amounts([{ ...row, holidayRate: null }]), [800, 300]);
  });

  it("changing the overtime rate setting changes the pay (test 7)", () => {
    const day = [{ day: "2027-01-04", holiday: false, regular: 480, overtime: 600 }];
    assert.equal(workLines(day, [monthly(15000)], { ...rules, otRate: 2 })[0].amount, 1250);
  });
});

describe("leave", () => {
  it("monthly staff lose unpaid days at the daily rate", () => {
    const lines = leaveLines(
      [{ kind: "personal", start: "2027-01-11", end: "2027-01-14", days: 4, paidDays: 3 }],
      [{ start: "2026-01-01", end: null }],
      [monthly(31000)],
      JAN,
      rules,
    );
    assert.equal(lines.length, 1);
    assert.equal(lines[0].amount, -1000);
  });

  it("a leave across two months counts in proportion", () => {
    const lines = leaveLines(
      [{ kind: "unpaid", start: "2027-01-30", end: "2027-02-02", days: 4, paidDays: 0 }],
      [{ start: "2026-01-01", end: null }],
      [monthly(31000)],
      JAN,
      rules,
    );
    assert.equal(lines[0].quantity, 2);
    assert.equal(lines[0].amount, -2000);
  });

  it("hourly staff are paid their paid leave days", () => {
    const lines = leaveLines(
      [{ kind: "sick", start: "2027-01-11", end: "2027-01-11", days: 1, paidDays: 1 }],
      [{ start: "2026-01-01", end: null }],
      [{ payType: "hourly", amount: 50, from: "2026-01-01" }],
      JAN,
      rules,
    );
    assert.equal(lines[0].kind, "paid_leave");
    assert.equal(lines[0].amount, 400);
  });
});

describe("social security", () => {
  it("5% within the ceiling, rounded to whole baht", () => {
    assert.deepEqual(ssoContribution(17627.5, 5, rules), { wage: 17500, amount: 875 });
    assert.deepEqual(ssoContribution(9010, 5, rules), { wage: 9010, amount: 451 });
    assert.deepEqual(ssoContribution(1000, 5, rules), { wage: 1650, amount: 83 });
    assert.deepEqual(ssoContribution(0, 5, rules), { wage: 0, amount: 0 });
  });
});

describe("the worked example (test 1)", () => {
  it("nets 14,752.50 with 875.00 employer social security", () => {
    const base = baseLines([{ start: "2026-01-01", end: null }], [monthly(15000)], JAN, rules);
    const work = workLines(
      [
        { day: "2027-01-04", holiday: false, regular: 480, overtime: 600 },
        { day: "2027-01-01", holiday: true, regular: 480, overtime: 0 },
      ],
      [monthly(15000)],
      rules,
    );
    // Own sales 128,400 incl. VAT with 1,070 refunded: 119,000 ex VAT and refunds, at 1%.
    const commission: PayLine = {
      kind: "commission",
      fromDay: null,
      toDay: null,
      quantity: 119000,
      rate: 1,
      multiplier: null,
      amount: 1190,
      note: "own",
    };
    const slip = buildSlip(
      {
        lines: [...base, ...work, commission],
        manual: [],
        advances: [{ id: "a", day: "2027-01-15", amount: 2000, note: null }],
        inSso: true,
        whtType: "none",
        whtValue: null,
      },
      rules,
    );
    assert.equal(slip.totals.gross, 17627.5);
    assert.equal(slip.totals.ssoEmployee, 875);
    assert.equal(slip.totals.ssoEmployer, 875);
    assert.equal(slip.totals.net, 14752.5);
    assert.equal(slip.totals.otPay, 1437.5);
  });

  it("withholding tax and other lines", () => {
    const slip = buildSlip(
      {
        lines: baseLines([{ start: "2026-01-01", end: null }], [monthly(20000)], JAN, rules),
        manual: [
          { kind: "addition", fromDay: null, toDay: null, quantity: null, rate: null, multiplier: null, amount: 1000, note: "Bonus" },
          { kind: "deduction", fromDay: null, toDay: null, quantity: null, rate: null, multiplier: null, amount: -300, note: "Uniform" },
        ],
        advances: [],
        inSso: false,
        whtType: "percent",
        whtValue: 3,
      },
      rules,
    );
    assert.equal(slip.totals.gross, 21000);
    assert.equal(slip.totals.ssoEmployee, 0);
    // 3% of 21,000 = 630, plus the 300 deduction.
    assert.equal(slip.totals.deductions, 930);
    assert.equal(slip.totals.net, 20070);
  });

  it("leaves overtime out of the social security wage when the setting says so", () => {
    const lines = [
      ...baseLines([{ start: "2026-01-01", end: null }], [monthly(10000)], JAN, rules),
      ...workLines([{ day: "2027-01-04", holiday: false, regular: 480, overtime: 600 }], [monthly(10000)], rules),
    ];
    const input = { lines, manual: [], advances: [], inSso: true, whtType: "none" as const, whtValue: null };
    assert.equal(buildSlip(input, rules).totals.ssoWage, 10625);
    assert.equal(buildSlip(input, { ...rules, ssoIncludeOt: false }).totals.ssoWage, 10000);
  });
});
