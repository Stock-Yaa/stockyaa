// Tests for checking what the AI read off a bill: npm test.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  billPageSchema,
  billTotals,
  expiryProblem,
  invoiceKey,
  isFreeRow,
  lineAmount,
  lineDoesNotAddUp,
  orderPages,
  packSchema,
  pageProblem,
  parsePrintedDate,
  strictJsonSchema,
  unitCost,
  type BillLine,
  type BillPage,
} from "./bill-read";

const TODAY = "2026-12-26";

export const billLine = (change: Partial<BillLine> = {}): BillLine => ({
  code: null,
  barcode: null,
  name: "CANESTEN CREAM 20g",
  quantity: 4,
  free_quantity: null,
  unit: "หลอด",
  unit_price: 143.5,
  discount: null,
  amount: 574,
  is_free: false,
  lot: null,
  expiry: null,
  handwritten: false,
  unclear: false,
  ...change,
});
const page = (change: Partial<BillPage> = {}): BillPage => ({
  is_supplier_bill: true,
  is_credit_note: false,
  is_order_only: false,
  supplier_name: null,
  supplier_tax_id: null,
  invoice_number: null,
  invoice_date: null,
  page_number: null,
  page_count: null,
  lines: [],
  subtotal: null,
  discount: null,
  vat: null,
  other_charges: null,
  total: null,
  ...change,
});

describe("expiry dates as printed", () => {
  const cases: [string, string | null][] = [
    ["30/06/2027", "2027-06-30"],
    ["30/06/27", "2027-06-30"],
    ["30/06/2570", "2027-06-30"],
    ["30/06/70", "2027-06-30"],
    ["06/2027", "2027-06-30"],
    ["02/28", "2028-02-29"],
    ["06.2570", "2027-06-30"],
    ["2027-06-30", "2027-06-30"],
    ["2027/06", "2027-06-30"],
    ["JUN 2027", "2027-06-30"],
    ["15 Jun 27", "2027-06-15"],
    ["30 มิ.ย. 70", "2027-06-30"],
    ["มิถุนายน 2570", "2027-06-30"],
    ["EXP. 06/2027", "2027-06-30"],
    ["Exp Date: 15/06/2027", "2027-06-15"],
    // The month first or the year first, as on imported packs.
    ["JUN 30 2027", "2027-06-30"],
    ["Dec 15, 2028", "2028-12-15"],
    ["JUN 30 27", "2027-06-30"],
    ["30JUN2027", "2027-06-30"],
    ["2027 JUN", "2027-06-30"],
    ["2027 JUN 15", "2027-06-15"],
    ["2027 มิ.ย.", "2027-06-30"],
    ["06/28/2028", "2028-06-28"],
    ["2028.06.30", "2028-06-30"],
    // With the words around them.
    ["หมดอายุ 30/06/70", "2027-06-30"],
    ["วันหมดอายุ 06/2570", "2027-06-30"],
    ["วันสิ้นอายุ 15 มี.ค. พ.ศ. 2571", "2028-03-15"],
    ["EXP:JUN.2027", "2027-06-30"],
    ["EXPJUN2027", "2027-06-30"],
    ["EXPIRY DATE 06/27", "2027-06-30"],
    ["BB 06/2027", "2027-06-30"],
    ["Best before 15/06/2027", "2027-06-15"],
    // Digits run together, when only one reading is likely.
    ["30062027", "2027-06-30"],
    ["20270630", "2027-06-30"],
    ["062027", "2027-06-30"],
    ["300670", "2027-06-30"],
    // Two readings are possible, or something else is printed with it: a person types it.
    ["300627", null],
    ["310128", null],
    ["01/06/2027 (MFG)", null],
    ["MFG JAN 2026 EXP JAN 2028", null],
    ["15 JUN", null],
    ["JUN 31 2027", null],
    ["30/06", null],
    ["28.06.30.12", null],
    // Made on the first day, expires on the second, as staff write it.
    ["10/01/25-10/01/28", "2028-01-10"],
    ["10/01/2568 - 10/01/2571", "2028-01-10"],
    ["10/01/28-10/01/25", null],
    ["31/06/2027", null],
    ["13/2027", null],
    ["A1234", null],
    ["", null],
  ];
  for (const [printed, expected] of cases) {
    it(`"${printed}" is ${expected ?? "not a date"}`, () => {
      assert.equal(parsePrintedDate(printed, TODAY), expected);
    });
  }
  it("null stays null", () => assert.equal(parsePrintedDate(null, TODAY), null));
  it("flags dates that look wrong", () => {
    assert.equal(expiryProblem("2026-12-01", TODAY, 90), "expired");
    assert.equal(expiryProblem("2027-02-01", TODAY, 90), "soon");
    assert.equal(expiryProblem("2047-02-01", TODAY, 90), "far");
    assert.equal(expiryProblem("2028-02-01", TODAY, 90), null);
  });
});

describe("the bill's own total", () => {
  const lines = [billLine(), billLine({ quantity: 2, unit_price: 42, amount: 84 })]; // 658
  it("agrees when prices include VAT, as on a Title Pharma bill", () => {
    const totals = billTotals([page({ lines, vat: 43.05, total: 658 })], false);
    assert.deepEqual([totals.status, totals.costRate], ["ok", 1]);
  });
  it("spreads VAT added at the end over the costs", () => {
    const totals = billTotals([page({ lines, subtotal: 658, vat: 46.06, total: 704.06 })], false);
    assert.equal(totals.status, "ok");
    assert.equal(unitCost(84, totals.costRate, 2), 44.94);
  });
  it("leaves VAT out of the cost for a VAT-registered pharmacy", () => {
    assert.equal(billTotals([page({ lines, vat: 46.06, total: 704.06 })], true).costRate, 1);
    const included = billTotals([page({ lines, vat: 43.05, total: 658 })], true);
    assert.equal(unitCost(658, included.costRate, 1), 614.95);
  });
  it("spreads a discount at the end over the costs", () => {
    const totals = billTotals([page({ lines, discount: 65.8, total: 592.2 })], false);
    assert.equal(totals.status, "ok");
    assert.equal(Math.round(totals.costRate * 1000), 900);
  });
  it("notices a missing or misread row", () => {
    const totals = billTotals([page({ lines: lines.slice(0, 1), total: 658 })], false);
    assert.deepEqual([totals.status, totals.costRate], ["mismatch", 1]);
  });
  it("adds up several pages and uses the last page's total", () => {
    const pages = [page({ lines: [lines[0]], total: null }), page({ lines: [lines[1]], total: 658 })];
    assert.equal(billTotals(pages, false).status, "ok");
  });
  it("says so when no total was printed", () => {
    assert.equal(billTotals([page({ lines })], false).status, "unknown");
  });
});

describe("a delivery charge", () => {
  const lines = [billLine({ quantity: 1, unit_price: 900, amount: 900 })];
  it("belongs to the total and is spread over the costs", () => {
    const totals = billTotals([page({ lines, other_charges: 90, total: 990 })], false);
    assert.deepEqual([totals.status, totals.costRate], ["ok", 1.1]);
  });
  it("may stand on another page than the total, and come with a discount", () => {
    const pages = [page({ lines, other_charges: 90 }), page({ discount: 100, total: 890 })];
    assert.equal(billTotals(pages, false).status, "ok");
  });
  it("does not hide a missing row", () => {
    assert.equal(billTotals([page({ lines, other_charges: 90, total: 1500 })], false).status, "mismatch");
  });
});

describe("discounts on a row", () => {
  const row = (discount: string | null, amount: number | null) =>
    billLine({ quantity: 6, unit_price: 100, discount, amount });
  it("explain the amount, one percentage after the other", () => {
    assert.equal(lineDoesNotAddUp(row("50%,10%", 270)), false);
    assert.equal(lineDoesNotAddUp(row("30+2%", 411.6)), false);
    assert.equal(lineDoesNotAddUp(row("50%,10%", 207)), true);
  });
  it("may be in baht", () => {
    assert.equal(lineDoesNotAddUp(row("60.00", 540)), false);
    assert.equal(lineDoesNotAddUp(row("5", 570)), false);
    assert.equal(lineDoesNotAddUp(row("5", 500)), true);
  });
  it("fill in a missing amount only when they are certain", () => {
    assert.equal(lineAmount(row("50%,10%", null)), 270);
    assert.equal(lineAmount(row("60", null)), null);
  });
});

describe("a row of free goods", () => {
  it("has no price or amount", () => {
    assert.equal(isFreeRow(billLine({ is_free: true, unit_price: null, amount: null })), true);
    assert.equal(isFreeRow(billLine({ unit_price: 0, amount: 0 })), true);
  });
  it("is not one with an amount, or with a price nobody could read", () => {
    assert.equal(isFreeRow(billLine({ is_free: true })), false);
    assert.equal(isFreeRow(billLine({ unit_price: null, amount: null, unclear: true })), false);
  });
});

describe("rows and pages", () => {
  it("notices a row whose numbers do not multiply", () => {
    assert.equal(lineDoesNotAddUp(billLine()), false);
    assert.equal(lineDoesNotAddUp(billLine({ quantity: 1 })), true);
    assert.equal(lineDoesNotAddUp(billLine({ unit_price: null })), false);
  });
  it("puts pages in printed order", () => {
    const pages = orderPages([page({ page_number: 2 }), page({ page_number: 1 })]);
    assert.deepEqual(pages.map((p) => p.page_number), [1, 2]);
  });
  it("notices missing, repeated and mixed pages", () => {
    assert.equal(pageProblem([page({ page_number: 1, page_count: 2 })]), "missing");
    assert.equal(pageProblem([page({ page_number: 1 }), page({ page_number: 1 })]), "repeated");
    assert.equal(pageProblem([page({ invoice_number: "A 1" }), page({ invoice_number: "A2" })]), "mixed");
    assert.equal(pageProblem([page({ invoice_number: "A 1" }), page({ invoice_number: "A1" })]), null);
  });
  it("notices the same page twice without page numbers", () => {
    const lines = [billLine()];
    assert.equal(pageProblem([page({ lines }), page({ lines: [billLine()] })]), "repeated");
    assert.equal(pageProblem([page({ lines }), page({ lines: [billLine({ amount: 1 })] })]), null);
  });
  it("sees one invoice number however it is printed", () => {
    assert.equal(invoiceKey("INV-001 / 2"), invoiceKey("inv 001/2"));
    assert.notEqual(invoiceKey("INV 1"), invoiceKey("INV 2"));
    assert.equal(invoiceKey(" - "), "");
    assert.equal(invoiceKey(null), "");
  });
});

describe("the schema sent to the AI", () => {
  it("is strict: every field required and nothing extra allowed", () => {
    const check = (node: unknown): void => {
      if (typeof node !== "object" || node === null) return;
      const schema = node as Record<string, unknown>;
      if (schema.type === "object") {
        assert.equal(schema.additionalProperties, false);
        assert.deepEqual(schema.required, Object.keys(schema.properties as object));
      }
      Object.values(schema).forEach(check);
    };
    for (const schema of [billPageSchema, packSchema]) {
      const json = strictJsonSchema(schema);
      assert.equal(json.$schema, undefined);
      assert.equal(json.type, "object");
      check(json);
    }
  });
});
