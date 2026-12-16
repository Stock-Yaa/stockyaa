// Tests for which ข.ย. register a line goes into, and how registers print (Module 5, step D): npm test.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  balanceNote,
  needsBuyerName,
  needsPrescription,
  registerProductName,
  reversalNote,
  saleRegisterForms,
  thaiDate,
  thaiLongDate,
  transferSource,
} from "./register-rules";
import { parseSheetParam, sheetParam } from "./register-queries";

const line = (legalClass: Parameters<typeof saleRegisterForms>[0]["legalClass"], flags: ("ky11" | "limit_dxm")[] = []) => ({
  legalClass,
  flags,
});

describe("registers of a sold line", () => {
  it("puts a specially controlled drug in ข.ย.10", () => {
    assert.deepEqual(saleRegisterForms(line("special_controlled"), false), ["ky10"]);
  });

  it("puts a ky11-flagged drug in ข.ย.11", () => {
    assert.deepEqual(saleRegisterForms(line("dangerous", ["ky11", "limit_dxm"]), false), ["ky11"]);
  });

  it("puts nothing for an ordinary dangerous drug without a prescription", () => {
    assert.deepEqual(saleRegisterForms(line("dangerous"), false), []);
  });

  it("puts every drug sold on prescription in ข.ย.12, but not a non-drug", () => {
    assert.deepEqual(saleRegisterForms(line("household"), true), ["ky12"]);
    assert.deepEqual(saleRegisterForms(line("unclassified"), true), ["ky12"]);
    assert.deepEqual(saleRegisterForms(line("non_drug"), true), []);
  });

  it("can put one line in two registers (ข.ย.10 and ข.ย.12)", () => {
    assert.deepEqual(saleRegisterForms(line("special_controlled"), true), ["ky10", "ky12"]);
  });
});

describe("buyer name and prescription", () => {
  it("needs the buyer's name for ข.ย.10 and ข.ย.11 lines only", () => {
    assert.equal(needsBuyerName(line("special_controlled")), true);
    assert.equal(needsBuyerName(line("household", ["ky11"])), true);
    assert.equal(needsBuyerName(line("dangerous")), false);
  });

  it("needs a prescription for specially controlled drugs only", () => {
    assert.equal(needsPrescription({ legalClass: "special_controlled" }), true);
    assert.equal(needsPrescription({ legalClass: "dangerous" }), false);
  });
});

describe("printing", () => {
  it("writes dates with the Buddhist year, as the forms do", () => {
    assert.equal(thaiDate("2014-07-26"), "26/7/2557");
    assert.equal(thaiDate("2026-12-13"), "13/12/2569");
    assert.equal(thaiLongDate("2027-01-01"), "1 มกราคม 2570");
  });

  it("adds the strength to the drug name when the name lacks it", () => {
    assert.equal(registerProductName("Tramadol", "50 mg"), "Tramadol 50 mg");
    assert.equal(registerProductName("Tramadol 50 mg capsule", "50 MG"), "Tramadol 50 mg capsule");
    assert.equal(registerProductName("Tramadol", null), "Tramadol");
  });

  it("writes the notes the official examples use", () => {
    assert.equal(balanceNote(250, "เม็ด"), "เหลือ 250 เม็ด");
    assert.equal(reversalNote("INV-000123"), "คืนยา / ยกเลิก บิล INV-000123");
    assert.equal(transferSource("สาขา 2"), "รับโอนจากสาขา สาขา 2");
  });
});

describe("sheet parameter", () => {
  const product = "0b6f4b3e-4b8a-4c1e-9a43-6a2f1d0c9e11";
  const batch = "7c2d9e10-1f3a-4b5c-8d6e-9f0a1b2c3d4e";

  it("round-trips a product and lot", () => {
    assert.deepEqual(parseSheetParam(sheetParam({ productId: product, batchId: batch })), {
      productId: product,
      batchId: batch,
    });
    assert.deepEqual(parseSheetParam(sheetParam({ productId: product, batchId: null })), {
      productId: product,
      batchId: null,
    });
  });

  it("rejects anything else", () => {
    assert.equal(parseSheetParam("x~y"), null);
    assert.equal(parseSheetParam(undefined), null);
    assert.equal(parseSheetParam(`${product}~not-a-uuid`), null);
  });
});
