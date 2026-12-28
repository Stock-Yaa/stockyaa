// Tests for the time clock (Module 4, phase B): npm test.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { shopSplitShares } from "./commission";
import { localDateTime, zonedDateTime } from "./dates";
import { DEFAULT_PAYROLL_RULES } from "./payroll-rules";
import { entryMinutes, needsFix, paidMinutes, parsePersonKey } from "./time-clock";

const rules = DEFAULT_PAYROLL_RULES; // 60 min break after 5 h

describe("paid minutes and the break rule", () => {
  it("takes the 1 h break off a 09:00–18:00 shift: 8 h paid", () => {
    assert.equal(paidMinutes(9 * 60, null, rules), 8 * 60);
  });
  it("takes no break off 5 h or less", () => {
    assert.equal(paidMinutes(5 * 60, null, rules), 5 * 60);
    assert.equal(paidMinutes(3 * 60 + 20, null, rules), 200);
  });
  it("never pays less than 5 h for a span just over 5 h", () => {
    assert.equal(paidMinutes(5 * 60 + 30, null, rules), 5 * 60);
  });
  it("uses the break a manager entered instead of the rule", () => {
    assert.equal(paidMinutes(9 * 60, 30, rules), 8 * 60 + 30);
    assert.equal(paidMinutes(9 * 60, 0, rules), 9 * 60);
  });
  it("follows a changed break setting", () => {
    assert.equal(paidMinutes(9 * 60, null, { breakAfterHours: 4, breakMinutes: 45 }), 9 * 60 - 45);
  });
  it("pays all 13 h of 08:00–21:00 when breaks are paid (setting 0), unless a real break is entered", () => {
    const paid = { ...rules, breakMinutes: 0 };
    assert.equal(paidMinutes(13 * 60, null, paid), 13 * 60);
    assert.equal(paidMinutes(13 * 60, null, rules), 12 * 60);
    assert.equal(paidMinutes(13 * 60, 60, paid), 12 * 60);
  });
  it("pays a shift that crosses midnight: 20:00–06:00 = 9 h", () => {
    const clockIn = zonedDateTime("2026-12-11T20:00", "Asia/Bangkok")!;
    const clockOut = zonedDateTime("2026-12-12T06:00", "Asia/Bangkok")!;
    assert.equal(entryMinutes({ clockIn, clockOut, breakMinutes: null }, rules), 9 * 60);
  });
  it("pays nothing while an entry is open", () => {
    assert.equal(entryMinutes({ clockIn: new Date(), clockOut: null, breakMinutes: null }, rules), 0);
  });
});

describe("entries to fix", () => {
  const todayStart = zonedDateTime("2026-12-12T00:00", "Asia/Bangkok")!;
  it("flags an entry left open from an earlier day", () => {
    const clockIn = zonedDateTime("2026-12-11T09:00", "Asia/Bangkok")!;
    assert.equal(needsFix({ clockIn, clockOut: null, outSource: null }, todayStart), true);
  });
  it("does not flag today's open entry", () => {
    const clockIn = zonedDateTime("2026-12-12T09:00", "Asia/Bangkok")!;
    assert.equal(needsFix({ clockIn, clockOut: null, outSource: null }, todayStart), false);
  });
  it("flags an entry the app closed until a manager fixes it", () => {
    const clockIn = zonedDateTime("2026-12-10T09:00", "Asia/Bangkok")!;
    assert.equal(needsFix({ clockIn, clockOut: clockIn, outSource: "auto" }, todayStart), true);
    assert.equal(needsFix({ clockIn, clockOut: clockIn, outSource: "manager" }, todayStart), false);
  });
});

describe("wall-clock times in the pharmacy's time zone", () => {
  it("turns 09:00 in Bangkok into 02:00 UTC and back", () => {
    const at = zonedDateTime("2026-12-12T09:00", "Asia/Bangkok")!;
    assert.equal(at.toISOString(), "2026-12-12T02:00:00.000Z");
    assert.equal(localDateTime(at, "Asia/Bangkok"), "2026-12-12T09:00");
  });
  it("rejects what is not a time", () => {
    assert.equal(zonedDateTime("2026-02-30T09:00", "Asia/Bangkok"), null);
    assert.equal(zonedDateTime("2026-12-12T24:00", "Asia/Bangkok"), null);
    assert.equal(zonedDateTime("", "Asia/Bangkok"), null);
  });
});

describe("person keys", () => {
  it("reads a user and a person without a login", () => {
    const id = "123e4567-e89b-12d3-a456-426614174000";
    assert.deepEqual(parsePersonKey(`u:${id}`), { kind: "user", id });
    assert.deepEqual(parsePersonKey(`p:${id}`), { kind: "profile", id });
    assert.equal(parsePersonKey("x:1"), null);
    assert.equal(parsePersonKey(null), null);
  });
});

describe("shop total split by hours", () => {
  it("shares each branch pool by the hours worked there", () => {
    const shares = shopSplitShares(
      [
        { branchId: "A", pool: 1000 },
        { branchId: "B", pool: 300 },
      ],
      [
        { profileId: "anna", branchId: "A", minutes: 120 * 60 },
        { profileId: "ben", branchId: "A", minutes: 40 * 60 },
        // Ben also worked in branch B, alone.
        { profileId: "ben", branchId: "B", minutes: 10 * 60 },
      ],
    );
    const of = (id: string) => shares.find((s) => s.profileId === id)!;
    assert.equal(of("anna").amount, 750);
    assert.equal(of("ben").amount, 550);
    assert.equal(of("ben").minutes, 50 * 60);
  });
  it("adds up to the pool exactly", () => {
    const shares = shopSplitShares(
      [{ branchId: "A", pool: 100 }],
      [
        { profileId: "a", branchId: "A", minutes: 60 },
        { profileId: "b", branchId: "A", minutes: 60 },
        { profileId: "c", branchId: "A", minutes: 60 },
      ],
    );
    assert.equal(Math.round(shares.reduce((s, x) => s + x.amount, 0) * 100), 10000);
  });
  it("shares a negative pool (refunds outweigh sales) the same way", () => {
    const shares = shopSplitShares(
      [{ branchId: "A", pool: -50 }],
      [
        { profileId: "a", branchId: "A", minutes: 60 },
        { profileId: "b", branchId: "A", minutes: 180 },
      ],
    );
    assert.deepEqual(
      shares.map((s) => s.amount),
      [-12.5, -37.5],
    );
  });
});
