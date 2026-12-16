// Tests for the legal sale limits (Module 5, step E): npm test.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { RegulatoryFlag } from "@/db/schema";
import { formMatches, limitFormOf } from "./legal-class";
import {
  limitMessage,
  limitTotals,
  limitsBroken,
  minimumBuyerAge,
  ruleCovers,
  type LimitForm,
  type LimitLine,
  type LimitRule,
} from "./sale-limits";

// The rules seeded by migration 0027.
const RULES: LimitRule[] = [
  { id: "tram", flag: "limit_tramadol", formGroup: "solid", maxUnits: 20, maxVolumeMl: null, minBuyerAge: 17, messageTh: "tram-th", messageEn: "tram-en" },
  { id: "dxm-solid", flag: "limit_dxm", formGroup: "solid", maxUnits: 20, maxVolumeMl: null, minBuyerAge: null, messageTh: "dxm-s-th", messageEn: "dxm-s-en" },
  { id: "dxm-liquid", flag: "limit_dxm", formGroup: "liquid", maxUnits: 3, maxVolumeMl: 180, minBuyerAge: null, messageTh: "dxm-l-th", messageEn: "dxm-l-en" },
  { id: "ah", flag: "limit_antihistamine_liquid", formGroup: "liquid", maxUnits: 3, maxVolumeMl: 180, minBuyerAge: null, messageTh: "ah-th", messageEn: "ah-en" },
];

const line = (
  productId: string,
  quantity: number,
  flag: RegulatoryFlag,
  form: LimitForm,
  extra: Partial<LimitLine> = {},
): LimitLine => ({ productId, quantity, flags: [flag], form, piecesPerUnit: null, packVolumeMl: null, ...extra });

const broken = (lines: LimitLine[], rules = RULES) => limitsBroken(lines, rules).map((rule) => rule.id);

describe("tramadol", () => {
  it("allows 20 capsules and refuses 21 (acceptance test 13)", () => {
    assert.deepEqual(broken([line("t", 20, "limit_tramadol", "solid")]), []);
    assert.deepEqual(broken([line("t", 21, "limit_tramadol", "solid")]), ["tram"]);
  });
  it("adds lines with the same flag together", () => {
    assert.deepEqual(
      broken([line("t1", 12, "limit_tramadol", "solid"), line("t2", 9, "limit_tramadol", "solid")]),
      ["tram"],
    );
  });
  it("counts tablets per unit: 3 strips of 10 is 30 tablets", () => {
    assert.deepEqual(broken([line("t", 2, "limit_tramadol", "solid", { piecesPerUnit: 10 })]), []);
    assert.deepEqual(broken([line("t", 3, "limit_tramadol", "solid", { piecesPerUnit: 10 })]), ["tram"]);
  });
  it("asks for the buyer's age", () => {
    assert.equal(minimumBuyerAge([line("t", 1, "limit_tramadol", "solid")], RULES), 17);
    assert.equal(minimumBuyerAge([line("d", 1, "limit_dxm", "solid")], RULES), null);
  });
});

describe("antihistamine liquids", () => {
  it("refuses 4 bottles and allows 3 bottles of 60 ml (acceptance test 13)", () => {
    assert.deepEqual(broken([line("a", 4, "limit_antihistamine_liquid", "liquid", { packVolumeMl: 60 })]), ["ah"]);
    assert.deepEqual(broken([line("a", 3, "limit_antihistamine_liquid", "liquid", { packVolumeMl: 60 })]), []);
  });
  it("refuses 3 bottles of 100 ml (300 ml)", () => {
    assert.deepEqual(broken([line("a", 3, "limit_antihistamine_liquid", "liquid", { packVolumeMl: 100 })]), ["ah"]);
  });
  it("counts only bottles when the bottle size is missing, and says so", () => {
    const [total] = limitTotals([line("a", 3, "limit_antihistamine_liquid", "liquid")], RULES);
    assert.equal(total.over, false);
    assert.deepEqual(total.volumeMissing, ["a"]);
    assert.equal(total.volumeMl, 0);
  });
});

describe("dextromethorphan", () => {
  it("allows 20 tablets and 3 bottles in one sale, each limit on its own", () => {
    const cart = [
      line("tab", 20, "limit_dxm", "solid"),
      line("syr", 3, "limit_dxm", "liquid", { packVolumeMl: 60 }),
    ];
    assert.deepEqual(broken(cart), []);
  });
  it("refuses 21 tablets or a fourth bottle", () => {
    assert.deepEqual(broken([line("tab", 21, "limit_dxm", "solid")]), ["dxm-solid"]);
    assert.deepEqual(broken([line("syr", 4, "limit_dxm", "liquid", { packVolumeMl: 30 })]), ["dxm-liquid"]);
  });
  it("applies every limit of the flag when the form is not known", () => {
    assert.deepEqual(broken([line("x", 4, "limit_dxm", null)]), ["dxm-liquid"]);
  });
});

describe("rules as data", () => {
  it("a limit changed from 20 to 10 changes the result (acceptance test 16)", () => {
    const stricter = RULES.map((rule) => (rule.id === "tram" ? { ...rule, maxUnits: 10 } : rule));
    assert.deepEqual(broken([line("t", 11, "limit_tramadol", "solid")]), []);
    assert.deepEqual(broken([line("t", 11, "limit_tramadol", "solid")], stricter), ["tram"]);
  });
  it("ignores products without the flag", () => {
    assert.equal(ruleCovers(RULES[0], line("p", 99, "ky11", "solid")), false);
    assert.deepEqual(broken([line("p", 99, "ky11", "solid")]), []);
  });
  it("gives the message in the reader's language", () => {
    assert.equal(limitMessage(RULES[0], "th"), "tram-th");
    assert.equal(limitMessage(RULES[0], "en"), "tram-en");
  });
});

describe("solid or liquid", () => {
  const liquids = ["syrup", "oral solution", "oral suspension", "ยาน้ำ"];
  it("reads the dosage form", () => {
    assert.equal(limitFormOf("film-coated tablet", null, liquids), "solid");
    assert.equal(limitFormOf("hard capsule", null, liquids), "solid");
    assert.equal(limitFormOf("syrup", null, liquids), "liquid");
    assert.equal(formMatches("liquid", "oral solution", liquids), true);
  });
  it("treats a product with a bottle size as liquid when the form says nothing", () => {
    assert.equal(limitFormOf(null, 60, liquids), "liquid");
    assert.equal(limitFormOf(null, null, liquids), null);
  });
});
