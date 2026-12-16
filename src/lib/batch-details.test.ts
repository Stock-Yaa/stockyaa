// Tests for the batch details rule (Module 5, step B): npm test.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { missingBatchDetails, pickManufacturer } from "./batch-details";
import { isDrugClass } from "./legal-class-labels";

describe("lot number and expiry are required for drugs", () => {
  it("refuses a drug line without a batch number", () => {
    assert.deepEqual(missingBatchDetails(true, { batchNumber: null, expiryDate: "2027-05-01" }), [
      "batchNumber",
    ]);
  });
  it("refuses a drug line without an expiry date", () => {
    assert.deepEqual(missingBatchDetails(true, { batchNumber: "L123", expiryDate: null }), [
      "expiryDate",
    ]);
  });
  it("treats a blank batch number as missing", () => {
    assert.deepEqual(missingBatchDetails(true, { batchNumber: "  ", expiryDate: null }), [
      "batchNumber",
      "expiryDate",
    ]);
  });
  it("accepts a drug line with both", () => {
    assert.deepEqual(missingBatchDetails(true, { batchNumber: "L123", expiryDate: "2027-05-01" }), []);
  });
  it("accepts a non-drug line without either", () => {
    assert.deepEqual(missingBatchDetails(false, {}), []);
  });
  it("counts every class except non_drug as a drug, including unclassified", () => {
    assert.equal(isDrugClass("unclassified"), true);
    assert.equal(isDrugClass("household"), true);
    assert.equal(isDrugClass("dangerous"), true);
    assert.equal(isDrugClass("non_drug"), false);
  });
});

describe("manufacturer to pre-fill", () => {
  it("prefers the TMT manufacturer", () => {
    assert.equal(pickManufacturer("GPO", "Other Co."), "GPO");
  });
  it("falls back to the product's manufacturer", () => {
    assert.equal(pickManufacturer(null, " Other Co. "), "Other Co.");
    assert.equal(pickManufacturer("  ", "Other Co."), "Other Co.");
  });
  it("is empty when neither is known", () => {
    assert.equal(pickManufacturer(null, null), null);
  });
});
