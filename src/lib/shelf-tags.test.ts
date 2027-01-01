// Shelf price tags: npm test. Sizes from the client's sample page of 26 December 2026.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTranslator, getMessages } from "@/i18n/messages";
import { DESIGN_TAG, barWidth, namePt, pagesOf, pricePt, sheetLayout, tagDate, tagPrice, tagStatus } from "./shelf-tags";
import { perUnitLines, unitKeyOf } from "./units";

const th = createTranslator(getMessages("th"));
const en = createTranslator(getMessages("en"));

describe("tagStatus", () => {
  it("compares with the price on the last tag", () => {
    assert.equal(tagStatus(390, null), "never");
    assert.equal(tagStatus(390, 380), "changed");
    assert.equal(tagStatus(390, 390), "current");
  });
  it("never prints a product without a price, even one that had a tag", () => {
    assert.equal(tagStatus(0, null), "noPrice");
    assert.equal(tagStatus(0, 50), "noPrice");
  });
});

describe("sheetLayout", () => {
  it("puts 36 tags of 5 × 3 cm on an A4 page, 5 mm from the sides", () => {
    assert.deepEqual(sheetLayout(DESIGN_TAG), { columns: 4, rows: 9, perPage: 36, leftMm: 5, topMm: 15 });
  });
  it("splits the tags over pages", () => {
    const pages = pagesOf(Array.from({ length: 73 }, (_, i) => i), 36);
    assert.deepEqual(pages.map((p) => p.length), [36, 36, 1]);
    assert.deepEqual(pagesOf([], 36), []);
  });
});

describe("tag text", () => {
  it("prints the price without satang unless there are any", () => {
    assert.deepEqual(tagPrice(1235, "THB"), { symbol: "฿", amount: "1,235" });
    assert.deepEqual(tagPrice(12.5, "THB"), { symbol: "฿", amount: "12.50" });
  });
  it("prints the date as on the sample", () => assert.equal(tagDate("2026-12-26"), "26/12/26"));
  it("keeps the sample's sizes and shrinks long prices and names", () => {
    assert.equal(pricePt("390"), 29);
    assert.equal(pricePt("1,235"), 29);
    assert.ok(pricePt("16,100") < 29);
    assert.equal(namePt("AMMELTZ YOKO YOKO heat patch GOLD Period pain 1P".slice(0, 44)), 9.5);
    assert.ok(namePt("P.O care Aloe Moisturizing Sun Block Aqua Gel SPF50 115ml") < 9);
  });
});

describe("barWidth", () => {
  it("is 0.3 mm on paper and whole dots on a label printer", () => {
    assert.equal(barWidth(95, DESIGN_TAG, "a4"), 0.3);
    assert.equal(barWidth(95, DESIGN_TAG, "sticker"), 0.375);
    assert.equal(barWidth(95, { widthMm: 40, heightMm: 25 }, "sticker"), 0.25);
  });
  it("gives up on a code too long to read", () => {
    assert.equal(barWidth(400, DESIGN_TAG, "a4"), null);
    assert.equal(barWidth(400, DESIGN_TAG, "sticker"), null);
  });
});

describe("units", () => {
  // Every unit the client's products use, with the words of the sample page.
  const SAMPLE: [string, string, string][] = [
    ["ขวด", "ต่อขวด", "per bottle"],
    ["กล่อง", "ต่อกล่อง", "per box"],
    ["ชิ้น", "ต่อชิ้น", "per piece"],
    ["หลอด", "ต่อหลอด", "per tube"],
    ["แผง", "ต่อแผง", "per strip"],
    ["กระปุก", "ต่อกระปุก", "per jar"],
    ["ซอง", "ต่อซอง", "per pack"],
    ["กระป๋อง", "ต่อกระป๋อง", "per can"],
    ["ห่อ", "ต่อห่อ", "per pack"],
    ["ม้วน", "ต่อม้วน", "per roll"],
    ["ตลับ", "ต่อตลับ", "per tin"],
    ["แพ็ค", "ต่อแพ็ค", "per pack"],
    ["เม็ด", "ต่อเม็ด", "per tablet"],
  ];
  for (const [unit, thai, english] of SAMPLE) {
    it(`${english}: ${unit}`, () => assert.deepEqual(perUnitLines(unit, th, en), [thai, english]));
  }
  it("knows units typed in English", () => {
    assert.equal(unitKeyOf(" Pcs. "), "piece");
    assert.deepEqual(perUnitLines("Box", th, en), ["ต่อกล่อง", "per box"]);
  });
  it("prints an unknown unit as typed, in its own language", () => {
    assert.deepEqual(perUnitLines("ลัง", th, en), ["ต่อลัง"]);
    assert.deepEqual(perUnitLines("crate", th, en), ["per crate"]);
    assert.deepEqual(perUnitLines(" ", th, en), []);
  });
});
