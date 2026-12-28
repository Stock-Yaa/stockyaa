// Tests for turning a checked bill into purchase items: npm test.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { billTotals, type BillLine, type BillPage } from "./bill-read";
import {
  billWarnings,
  billedTotal,
  buildReview,
  buildReviewInSteps,
  chooseProduct,
  createCatalog,
  itemsOf,
  lineProblems,
  matchInSteps,
  matchesOf,
  oddCost,
  rematchLine,
  type ReviewLine,
  type ReviewProduct,
} from "./bill-review";

const TODAY = "2026-12-26";
const CEPHADOL: ReviewProduct = {
  id: "cephadol", name: "Cephadol 10s", unit: "แผง", strength: "25 mg", barcode: null, salePrice: 40, isDrug: true,
};
const BAG: ReviewProduct = { id: "bag", name: "Paper bag", unit: "ชิ้น", barcode: "8850000000017", salePrice: 0, isDrug: false };
const PRODUCTS = [CEPHADOL, BAG];

const read = (change: Partial<BillLine> = {}): BillLine => ({
  code: "P-2896", barcode: null, name: "CEPHADOL 20x10s", quantity: 1, free_quantity: null, unit: "กล่อง",
  unit_price: 380, discount: null, amount: 380, is_free: false, lot: "A123", expiry: "06/2570", handwritten: false,
  unclear: false, ...change,
});
const review = (line: BillLine, remembered: Parameters<typeof buildReview>[2] = []) =>
  buildReview([line], PRODUCTS, remembered, TODAY)[0];
const confirmed = (line: ReviewLine): ReviewLine => ({ ...line, confirmed: true });

describe("a row of the bill", () => {
  it("becomes strips with the cost of one strip", () => {
    assert.deepEqual(itemsOf([confirmed(review(read()))], 1), [
      { productId: "cephadol", quantity: 20, costPrice: 19, batchNumber: "A123", expiryDate: "2027-06-30" },
    ]);
  });
  it("needs a person to confirm a first match", () => {
    assert.deepEqual(lineProblems(review(read()), true, true, TODAY), ["confirm"]);
  });
  it("is filled in from an earlier bill, but a person still compares it", () => {
    const line = review(read(), [{ itemKey: "code:P-2896", unitKey: "กล่อง", productId: "cephadol", factor: 20 }]);
    assert.deepEqual([line.source, line.productId, line.factor], ["remembered", "cephadol", "20"]);
    assert.deepEqual(lineProblems(line, true, true, TODAY), ["confirm"]);
  });
  it("cannot be received when a lot is expired, only ordered", () => {
    const line = confirmed(review(read({ expiry: "11/2026" })));
    assert.deepEqual(lineProblems(line, true, true, TODAY), ["expired"]);
    assert.deepEqual(lineProblems(line, true, false, TODAY), []);
    line.lots[0].expiryDate = TODAY;
    assert.deepEqual(lineProblems(line, true, true, TODAY), []);
  });
  it("uses our selling price to guess an open pack size, but still asks", () => {
    const gaba: ReviewProduct = { ...CEPHADOL, id: "gaba", name: "GPO Gabapentin 300mg", unit: "ชิ้น", strength: "300 mg", salePrice: 90 };
    const row = read({ name: "GABAPENTIN GPO 300mg 10x10s", code: null, unit_price: 310, amount: 310 });
    const [line] = buildReview([row], [gaba], [], TODAY);
    assert.deepEqual([line.factor, line.packSure, line.confirmed], ["10", false, false]);
    const [strip] = buildReview([row], [{ ...gaba, unit: "แผง" }], [], TODAY);
    assert.deepEqual([strip.factor, strip.packSure], ["10", true]);
  });
  it("is not sure of a pack size that makes the cost impossible", () => {
    const row = read({ name: "ELASTIC BANDAGE 4 นิ้ว", code: null, unit_price: 222, amount: 222 });
    const [line] = buildReview([row], [{ ...CEPHADOL, id: "b", name: "Elastic bandage 4นิ้ว", strength: null, salePrice: 80 }], [], TODAY);
    assert.deepEqual([line.productId, line.packSure], ["b", false]);
  });
  it("does not reuse a box's pack size for a strip", () => {
    const line = review(read({ unit: "แผง" }), [
      { itemKey: "code:P-2896", unitKey: "กล่อง", productId: "cephadol", factor: 20 },
    ]);
    assert.notEqual(line.source, "remembered");
    assert.equal(line.factor, "1");
  });
  it("matches by barcode when the name says nothing", () => {
    const line = review(read({ name: "สินค้า 77", code: null, barcode: "885 0000 000017" }));
    assert.equal(line.productId, "bag");
  });
  it("needs lot and expiry for a drug only when it goes into stock", () => {
    const line = confirmed(review(read({ lot: null, expiry: null })));
    assert.deepEqual(lineProblems(line, true, true, TODAY), ["lotDetails"]);
    assert.deepEqual(lineProblems(line, true, false, TODAY), []);
    assert.deepEqual(lineProblems(line, false, true, TODAY), []);
  });
  it("shares the cost over paid and free goods", () => {
    const items = itemsOf([confirmed(review(read({ quantity: 10, free_quantity: 2, amount: 1000 })))], 1);
    assert.deepEqual(items.map((i) => [i.quantity, i.costPrice]), [[240, 4.17]]);
  });
  it("splits a delivery over two lots at one cost", () => {
    const line = confirmed(review(read({ quantity: 2, free_quantity: 1, amount: 760 })));
    line.lots = [
      { key: 0, quantity: "30", batchNumber: "A", expiryDate: "2027-06-30" },
      { key: 1, quantity: "30", batchNumber: "B", expiryDate: "2028-06-30" },
    ];
    assert.deepEqual(lineProblems(line, true, true, TODAY), []);
    assert.deepEqual(
      itemsOf([line], 1).map((i) => [i.batchNumber, i.quantity, i.costPrice]),
      [["A", 30, 12.67], ["B", 30, 12.67]],
    );
    line.lots[1].quantity = "20";
    assert.deepEqual(lineProblems(line, true, true, TODAY), ["lotSum"]);
  });
  it("is left out when a person says so", () => {
    const line = { ...review(read()), included: false };
    assert.deepEqual(itemsOf([line], 1), []);
    assert.deepEqual(lineProblems(line, true, true, TODAY), []);
    assert.deepEqual(matchesOf([line]), []);
  });
  it("refuses quantities that are not whole", () => {
    const line = confirmed(review(read({ quantity: 0.33 })));
    assert.deepEqual(lineProblems(line, true, false, TODAY), ["units"]);
    assert.deepEqual(itemsOf([line], 1), []);
  });
  it("still needs a person's tick after choosing a product", () => {
    const line = chooseProduct(confirmed(review(read())), CEPHADOL);
    assert.deepEqual([line.confirmed, line.packSure, line.factor], [false, true, "20"]);
  });
  it("is the same when built in steps", async () => {
    const rows = [read(), read({ name: "PAPER BAG", code: null })];
    const inSteps = await buildReviewInSteps(rows, createCatalog(PRODUCTS), [], TODAY);
    assert.deepEqual(inSteps, buildReview(rows, PRODUCTS, [], TODAY));
  });
});

describe("free goods on a row of their own", () => {
  const paid = read({ name: "PAPER BAG", code: "B1", quantity: 12, unit: "ชิ้น", unit_price: 130, amount: 1560, lot: null, expiry: null });
  const free = { ...paid, quantity: 6, unit_price: null, amount: null, is_free: true, name: "PAPER BAG (แถม)", lot: "2404", expiry: "18/6/27" };
  const rowsOf = (lines: BillLine[]) => buildReview(lines, PRODUCTS, [], TODAY);

  it("join the paid row, with the lot written on either", () => {
    const [line, ...others] = rowsOf([paid, free]);
    assert.equal(others.length, 0);
    assert.deepEqual([line.quantity, line.free, line.amount], ["12", "6", "1560"]);
    assert.deepEqual(line.lots, [{ key: 0, quantity: "", batchNumber: "2404", expiryDate: "2027-06-18" }]);
    assert.deepEqual(itemsOf([line], 1).map((i) => [i.quantity, i.costPrice]), [[18, 86.67]]);
    assert.equal(billedTotal([line], 1), 1560);
  });
  it("keep a lot of their own", () => {
    const [line] = rowsOf([{ ...paid, lot: "2401", expiry: "18/3/27" }, free]);
    assert.deepEqual(line.lots.map((l) => [l.quantity, l.batchNumber, l.expiryDate]), [
      ["12", "2401", "2027-03-18"], ["6", "2404", "2027-06-18"],
    ]);
    assert.deepEqual(lineProblems({ ...line, productId: "bag", confirmed: true }, true, true, TODAY), []);
  });
  it("stay apart when the item or the unit is another", () => {
    assert.equal(rowsOf([paid, { ...free, code: "B2" }]).length, 2);
    assert.equal(rowsOf([paid, { ...free, unit: "กล่อง" }]).length, 2);
  });
  it("share the cost when a person picks the same product", () => {
    const rows = rowsOf([paid, { ...free, code: "B2" }]).map((line) => ({ ...line, productId: "bag" }));
    assert.deepEqual(itemsOf(rows, 1).map((i) => [i.quantity, i.costPrice]), [[12, 86.67], [6, 86.67]]);
    assert.equal(billedTotal(rows, 1), 1560);
  });
  it("cost nothing without a paid row, or when that row is left out", () => {
    const [alone] = rowsOf([free]);
    assert.deepEqual([alone.quantity, alone.free, alone.amount], ["0", "6", "0"]);
    assert.deepEqual(itemsOf([{ ...alone, productId: "bag" }], 1).map((i) => [i.quantity, i.costPrice]), [[6, 0]]);
    const rows = rowsOf([paid, { ...free, code: "B2" }]).map((line, i) => ({ ...line, productId: "bag", included: i > 0 }));
    assert.deepEqual(itemsOf(rows, 1).map((i) => [i.quantity, i.costPrice]), [[6, 0]]);
  });
  it("do not mix the costs of two paid rows", () => {
    const rows = rowsOf([paid, { ...paid, code: "B3", amount: 1200 }]).map((line) => ({ ...line, productId: "bag" }));
    assert.deepEqual(itemsOf(rows, 1).map((i) => i.costPrice), [130, 100]);
  });
});

describe("choosing another supplier", () => {
  const catalog = createCatalog(PRODUCTS);
  const asBag = [{ itemKey: "code:P-2896", unitKey: "กล่อง", productId: "bag", factor: 1 }];
  const rematch = async (line: ReviewLine, remembered: Parameters<typeof matchInSteps>[2]) =>
    rematchLine(line, (await matchInSteps([line.read], catalog, remembered))[0]);

  it("drops what the wrong supplier's memory filled in, ticked or not", async () => {
    const wrong = confirmed(review(read(), asBag));
    const line = await rematch(wrong, []);
    assert.deepEqual([line.source, line.productId, line.confirmed], ["likely", "cephadol", false]);
  });
  it("keeps the numbers and lots people typed", async () => {
    const typed = { ...review(read()), quantity: "12", lots: [{ key: 0, quantity: "", batchNumber: "TYPED", expiryDate: "2028-01-31" }] };
    const line = await rematch(typed, asBag);
    assert.deepEqual([line.productId, line.quantity, line.lots[0].batchNumber], ["bag", "12", "TYPED"]);
    assert.equal(line.confirmed, false);
  });
  it("keeps a product a person picked or ticked", async () => {
    const picked = chooseProduct(review(read()), CEPHADOL);
    assert.equal(await rematch(picked, asBag), picked);
    const ticked = confirmed(review(read()));
    assert.equal(await rematch(ticked, asBag), ticked);
  });
});

describe("the bill as a whole", () => {
  const page = (change: Partial<BillPage>): BillPage => ({
    is_supplier_bill: true, is_credit_note: false, is_order_only: false, supplier_name: null, supplier_tax_id: null, invoice_number: null,
    invoice_date: null, page_number: null, page_count: null, lines: [read()], subtotal: null, discount: null, vat: null,
    other_charges: null, total: 380, ...change,
  });
  const warn = (change: Partial<BillPage>, more = {}) =>
    billWarnings({ totals: billTotals([page(change)], false), pageProblem: null, orderOnly: false, invoice: "A1", supplierId: "s", ...more });

  it("has nothing to ask when everything agrees", () => assert.deepEqual(warn({}), []));
  it("asks about totals, pages, and a missing number or supplier", () => {
    assert.deepEqual(warn({ total: 9999 }).map((w) => w.kind), ["totalMismatch"]);
    assert.deepEqual(warn({ total: null }).map((w) => w.kind), ["totalUnknown"]);
    assert.deepEqual(
      warn({}, { pageProblem: "mixed", invoice: " - ", supplierId: "" }).map((w) => w.kind),
      ["mixed", "noInvoice", "noSupplier"],
    );
  });
  it("asks when the paper only confirms an order", () => {
    assert.deepEqual(warn({}, { orderOnly: true }).map((w) => w.kind), ["orderOnly"]);
  });
  it("asks again when the numbers change after an answer", () => {
    assert.notEqual(warn({ total: 9999 })[0].id, warn({ total: 9998 })[0].id);
  });
  it("saves the amount billed, not the sum of rounded unit costs", () => {
    const line = { ...confirmed(review(read({ amount: 100, unit_price: 100 }))), factor: "300" };
    assert.deepEqual(itemsOf([line], 1).map((i) => [i.quantity, i.costPrice]), [[300, 0.33]]);
    assert.equal(billedTotal([line], 1), 100);
    assert.equal(billedTotal([{ ...line, included: false }], 1), 0);
    assert.equal(billedTotal([line], 1.07), 107);
  });
});

describe("remembering and sanity checks", () => {
  it("remembers confirmed rows once per item and unit", () => {
    const line = confirmed(review(read()));
    assert.deepEqual(matchesOf([line, { ...line, key: 1 }, review(read({ code: "X" }))]), [
      { itemKey: "code:P-2896", unitKey: "กล่อง", name: "CEPHADOL 20x10s", productId: "cephadol", factor: 20 },
    ]);
  });
  it("does not remember a row that nothing identifies", () => {
    assert.deepEqual(matchesOf([{ ...confirmed(review(read({ code: null, name: "-" }))), productId: "bag" }]), []);
  });
  it("notices a pack size that cannot be right from the selling price", () => {
    assert.equal(oddCost(380, 40), "high");
    assert.equal(oddCost(1.9, 40), "low");
    assert.equal(oddCost(19, 40), null);
    assert.equal(oddCost(19, 0), null);
  });
});
