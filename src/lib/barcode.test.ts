// Barcode encoder: npm test. Expected bars are worked examples of the GS1 and Code 128 tables.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { barsPath, encodeBarcode, validCheckDigit } from "./barcode";

describe("encodeBarcode", () => {
  it("draws 13 digits as EAN-13", () => {
    const code = encodeBarcode("5901234123457");
    assert.equal(code?.kind, "ean13");
    assert.equal(
      code?.modules,
      "10100010110100111011001100100110111101001110101010110011011011001000010101110010011101000100101",
    );
  });

  it("draws 12 digits as UPC-A, the same bars as EAN-13 with a 0 in front", () => {
    const code = encodeBarcode("079656000078");
    assert.equal(code?.kind, "upca");
    assert.equal(code?.modules, encodeBarcode("0079656000078")?.modules);
    assert.equal(code?.modules.length, 95);
  });

  it("draws 8 digits as EAN-8", () => {
    const code = encodeBarcode("93808682");
    assert.equal(code?.kind, "ean8");
    assert.equal(code?.modules.length, 67);
  });

  it("falls back to Code 128 for a wrong check digit or an in-house code", () => {
    assert.equal(validCheckDigit("5901234123457"), true);
    assert.equal(validCheckDigit("5901234123458"), false);
    assert.equal(encodeBarcode("5901234123458")?.kind, "code128");
    const code = encodeBarcode("PJJ123C");
    assert.equal(code?.kind, "code128");
    // Start B, 7 characters and the check character of 11 modules, and a stop of 13.
    assert.equal(code?.modules.length, 9 * 11 + 13);
    // Check value of "PJJ123C" in set B: 55.
    assert.ok(code?.modules.endsWith("11101000110" + "1100011101011"));
  });

  it("gives nothing for no barcode or letters it cannot draw", () => {
    for (const value of [null, undefined, "", "  ", "ขวด1"]) assert.equal(encodeBarcode(value), null);
  });

  it("turns runs of bars into one path", () => {
    assert.equal(barsPath("1011"), "M0 0h1v1h-1zM2 0h2v1h-2z");
  });
});
