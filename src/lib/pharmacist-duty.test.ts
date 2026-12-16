// Tests for the pharmacist-on-duty lock (Module 5, step C): npm test.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkDuty, isLockedClass, isPharmacist } from "./pharmacist-duty";

const dangerous = { name: "Amoxicillin", legalClass: "dangerous" as const };
const household = { name: "Paracetamol", legalClass: "household" as const };
const unclassified = { name: "New item", legalClass: "unclassified" as const };

describe("who is a pharmacist", () => {
  it("needs a licence number (acceptance test 6 / 7)", () => {
    assert.equal(isPharmacist({ pharmacistLicense: "ภ.12345" }), true);
    assert.equal(isPharmacist({ pharmacistLicense: null }), false);
    assert.equal(isPharmacist({ pharmacistLicense: "  " }), false);
  });
});

describe("locked classes", () => {
  it("locks dangerous, specially controlled, psychotropic and narcotic drugs", () => {
    for (const c of ["dangerous", "special_controlled", "psychotropic", "narcotic_3"] as const) {
      assert.equal(isLockedClass(c), true, c);
    }
  });
  it("never locks household, packaged, non-drug or unclassified", () => {
    for (const c of ["household", "packaged", "non_drug", "unclassified"] as const) {
      assert.equal(isLockedClass(c), false, c);
    }
  });
});

describe("checking a sale", () => {
  it("refuses a dangerous drug with the lock on and nobody on duty (test 6)", () => {
    assert.deepEqual(checkDuty({ lockOn: true, onDuty: [], lines: [dangerous, household] }), {
      ok: false,
      blocked: ["Amoxicillin"],
    });
  });
  it("sells household and unclassified with nobody on duty", () => {
    assert.deepEqual(checkDuty({ lockOn: true, onDuty: [], lines: [household, unclassified] }), {
      ok: true,
      pharmacistId: null,
    });
  });
  it("sells everything with the lock off, recording no pharmacist (test 7b)", () => {
    assert.deepEqual(checkDuty({ lockOn: false, onDuty: [], lines: [dangerous] }), {
      ok: true,
      pharmacistId: null,
    });
  });
  it("records the pharmacist on duty, whoever is at the till (test 7a)", () => {
    assert.deepEqual(checkDuty({ lockOn: true, onDuty: [{ userId: "p1" }], lines: [dangerous] }), {
      ok: true,
      pharmacistId: "p1",
    });
  });
  it("uses the chosen pharmacist when several are on duty", () => {
    const onDuty = [{ userId: "recent" }, { userId: "earlier" }];
    assert.deepEqual(checkDuty({ lockOn: true, onDuty, lines: [dangerous], chosen: "earlier" }), {
      ok: true,
      pharmacistId: "earlier",
    });
  });
  it("falls back to the most recent when the chosen one is not on duty", () => {
    const onDuty = [{ userId: "recent" }, { userId: "earlier" }];
    assert.deepEqual(checkDuty({ lockOn: true, onDuty, lines: [dangerous], chosen: "gone" }), {
      ok: true,
      pharmacistId: "recent",
    });
  });
});
