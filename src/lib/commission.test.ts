// Tests for staff commission (Module 4, phase A): npm test.
// Figures from Oil's spec (StockYaa Module 4, section 8 and acceptance test 5).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { commissionOf, isMonth, monthDays, ownSalesLines, shiftMonth, splitByHours, type BaseTotals } from "./commission";

const totals = (entries: [string | null, number][]) =>
  new Map<string | null, BaseTotals>(entries.map(([k, amount]) => [k, { amount, count: 1 }]));

describe("own-sales commission", () => {
  it("matches the worked example: 1% of 128,400 incl. VAT less 1,070 refunded = 1,190.00", () => {
    // 7% VAT included: 128,400 = 120,000 + 8,400 VAT; 1,070 = 1,000 + 70 VAT.
    const [line] = ownSalesLines(totals([["a", 120_000]]), totals([["a", 1_000]]), () => 1);
    assert.equal(line.base, 119_000);
    assert.equal(line.commission, 1_190);
  });

  // Acceptance test 5: a refund lowers commission in the month of the refund.
  it("takes a refund off in the month it happens, not the month of the sale", () => {
    const january = ownSalesLines(totals([["a", 10_000]]), totals([]), () => 1);
    const february = ownSalesLines(totals([["a", 5_000]]), totals([["a", 2_000]]), () => 1);
    assert.equal(january[0].commission, 100);
    assert.equal(february[0].base, 3_000);
    assert.equal(february[0].commission, 30);
  });

  it("gives a negative line when only refunds fall in the month", () => {
    const [line] = ownSalesLines(totals([]), totals([["a", 500]]), () => 2);
    assert.equal(line.base, -500);
    assert.equal(line.commission, -10);
  });

  it("uses each person's own percent", () => {
    const lines = ownSalesLines(totals([["a", 1_000], ["b", 1_000]]), totals([]), (id) => (id === "b" ? 4 : 1));
    assert.deepEqual(
      lines.map((l) => [l.userId, l.commission]),
      [
        ["a", 10],
        ["b", 40],
      ],
    );
  });

  it("pays nothing on sales with no seller", () => {
    const [line] = ownSalesLines(totals([[null, 1_000]]), totals([]), () => 1);
    assert.equal(line.pct, null);
    assert.equal(line.commission, 0);
  });

  it("rounds to the satang", () => {
    assert.equal(commissionOf(333.33, 1.5), 5);
    assert.equal(commissionOf(1234.56, 2.5), 30.86);
  });
});

describe("splitByHours", () => {
  it("shares in proportion to hours and adds up to the pool exactly", () => {
    const shares = splitByHours(100, new Map([["a", 1], ["b", 1], ["c", 1]]));
    const sum = [...shares.values()].reduce((s, v) => s + v, 0);
    assert.equal(Math.round(sum * 100), 10_000);
    assert.deepEqual([...shares.values()].sort(), [33.33, 33.33, 33.34]);
  });
  it("splits 2:1", () => {
    const shares = splitByHours(900, new Map([["a", 160], ["b", 80]]));
    assert.equal(shares.get("a"), 600);
    assert.equal(shares.get("b"), 300);
  });
  it("shares nothing when nobody worked", () => {
    assert.equal(splitByHours(500, new Map([["a", 0]])).size, 0);
  });
});

describe("months", () => {
  it("knows the length of each month", () => {
    assert.deepEqual(monthDays("2027-02"), { from: "2027-02-01", to: "2027-02-28" });
    assert.deepEqual(monthDays("2028-02"), { from: "2028-02-01", to: "2028-02-29" });
    assert.deepEqual(monthDays("2026-12"), { from: "2026-12-01", to: "2026-12-31" });
  });
  it("moves across years", () => {
    assert.equal(shiftMonth("2026-12", 1), "2027-01");
    assert.equal(shiftMonth("2027-01", -1), "2026-12");
    assert.equal(shiftMonth("2026-12", -12), "2025-12");
  });
  it("accepts only YYYY-MM", () => {
    assert.equal(isMonth("2026-12"), true);
    assert.equal(isMonth("2026-13"), false);
    assert.equal(isMonth("26-12"), false);
    assert.equal(isMonth(undefined), false);
  });
});
