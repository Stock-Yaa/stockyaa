// Tests for the label design rules: npm test.
// Cases from the client's stockyaa-label-design-spec.md (17 November 2026)
// and her changes of 30 November 2026 (fixed layout, blank label, templates).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTranslator, getMessages } from "@/i18n/messages";
import type { Directions, LabelSuggestion } from "./dosing";
import { buildLabelForm } from "./drug-label";
import {
  EMPTY_DOSE,
  blankItems,
  blankLabelContent,
  defaultSlots,
  labelDate,
  labelSize,
  placeWarnings,
  slotBoxes,
  titleCaseIngredients,
  type LabelContent,
} from "./label-layout";

function directions(patch: Partial<Directions>): Directions {
  return {
    source: "dosing",
    sheetRow: 2,
    indicationEn: null,
    indicationTh: null,
    amountLow: 1,
    amountHigh: 1,
    amountUnit: "capsule",
    timesPerDayMax: 3,
    intervalHoursMin: null,
    asNeeded: false,
    timing: "after food",
    maxPerDay: null,
    maxPerDayUnit: null,
    maxDays: null,
    noteEn: null,
    noteTh: null,
    cappedAtDailyMax: false,
    calculation: null,
    ...patch,
  };
}

const content: LabelContent = {
  language: "th",
  pharmacyName: "ร้านยา ฟาร์มา-ซี",
  pharmacyAddress: "ภูเก็ต",
  pharmacyPhone: "076-000-000",
  logo: null,
  patientName: "คุณสมชาย",
  date: "17 พ.ย. 2569",
  drugName: "Amoxicillin",
  strength: "500 mg",
  noStrength: false,
  thaiName: "อะม็อกซีซิลลิน",
  quantity: "20 แคปซูล",
  indication: "ฆ่าเชื้อแบคทีเรีย",
  dose: { ...EMPTY_DOSE, amount: "1 แคปซูล", timesPerDay: "3", afterMeals: true },
  checks: ["finishCourse"],
  directions: "รับประทานครั้งละ 1 แคปซูล\nวันละ 3 ครั้ง หลังอาหาร",
  slots: null,
  warnings: [],
  pharmacistName: "ภญ. ตัวอย่าง",
  pharmacistLicense: "12345",
};

describe("time-of-day boxes", () => {
  it("amoxicillin 3 times a day: morning, noon, evening; bedtime empty", () => {
    assert.deepEqual(defaultSlots(directions({})), { morning: "1", noon: "1", evening: "1", bedtime: null });
  });
  it("once a day at bedtime: only the bedtime box", () => {
    assert.deepEqual(defaultSlots(directions({ timesPerDayMax: 1, timing: "at bedtime" })), {
      morning: null,
      noon: null,
      evening: null,
      bedtime: "1",
    });
  });
  it("twice a day, a range: morning and evening, 1–2 each", () => {
    assert.deepEqual(defaultSlots(directions({ timesPerDayMax: 2, amountLow: 1, amountHigh: 2 })), {
      morning: "1–2",
      noon: null,
      evening: "1–2",
      bedtime: null,
    });
  });
  it("every 6 hours (no times a day): no boxes", () => {
    assert.equal(defaultSlots(directions({ timesPerDayMax: null, intervalHoursMin: 6 })), null);
  });
  it("when needed, at most 4 times a day: no boxes", () => {
    assert.equal(defaultSlots(directions({ asNeeded: true, timesPerDayMax: 4 })), null);
  });
  it("more than 4 times a day: no boxes", () => {
    assert.equal(defaultSlots(directions({ timesPerDayMax: 6 })), null);
  });
  it("nothing suggested: no boxes", () => {
    assert.equal(defaultSlots(null), null);
  });
});

describe("the four boxes on each template", () => {
  const known = defaultSlots(directions({}));
  const states = (boxes: ReturnType<typeof slotBoxes>) => boxes.map((b) => `${b.slot}:${b.state}:${b.amount ?? ""}`);
  it("standard, schedule known: used slots with the amount, unused ones print –", () => {
    assert.deepEqual(states(slotBoxes("standard", known)), [
      "morning:used:1",
      "noon:used:1",
      "evening:used:1",
      "bedtime:off:",
    ]);
  });
  it('"every 6 hours" on standard: four empty boxes (the directions are text)', () => {
    const every6h = defaultSlots(directions({ timesPerDayMax: null, intervalHoursMin: 6 }));
    assert.deepEqual(states(slotBoxes("standard", every6h)), [
      "morning:empty:",
      "noon:empty:",
      "evening:empty:",
      "bedtime:empty:",
    ]);
  });
  it("when needed or weekly on standard: four empty boxes, never hidden", () => {
    const whenNeeded = defaultSlots(directions({ asNeeded: true, timesPerDayMax: 4 }));
    assert.equal(slotBoxes("standard", whenNeeded).length, 4);
    assert.ok(slotBoxes("standard", whenNeeded).every((b) => b.state === "empty"));
    assert.ok(slotBoxes("standard", null).every((b) => b.state === "empty"));
  });
  it("boxes typed empty by the pharmacist count as no schedule", () => {
    const typedEmpty = { morning: "", noon: null, evening: " ", bedtime: null };
    assert.ok(slotBoxes("standard", typedEmpty).every((b) => b.state === "empty"));
  });
  it("text only: no boxes, even with a schedule", () => {
    assert.deepEqual(slotBoxes("textOnly", known), []);
  });
  it("blank: four empty boxes, even with a schedule", () => {
    assert.ok(slotBoxes("blank", known).every((b) => b.state === "empty"));
    assert.equal(slotBoxes("blank", known).length, 4);
  });
});

describe("blank fields: printed with a line, never blocking (Thai GPP items)", () => {
  it("a complete label has nothing blank", () => {
    assert.deepEqual(blankItems(content), []);
  });
  it("sale with no patient name and no indication: both reported blank", () => {
    assert.deepEqual(blankItems({ ...content, patientName: "", indication: "" }), ["patientName", "indication"]);
  });
  it("pharmacy address empty: reported blank, naming the field", () => {
    assert.deepEqual(blankItems({ ...content, pharmacyAddress: " " }), ["pharmacyAddress"]);
  });
  it("no pharmacist chosen: name and licence reported blank", () => {
    assert.deepEqual(blankItems({ ...content, pharmacistName: "", pharmacistLicense: "" }), [
      "pharmacistName",
      "pharmacistLicense",
    ]);
  });
  it("strength empty is fine only for a product with no strength", () => {
    assert.deepEqual(blankItems({ ...content, strength: "" }), ["strength"]);
    assert.deepEqual(blankItems({ ...content, strength: "", noStrength: true }), []);
  });
  it("directions: the form's fields on the standard label, the text on text only", () => {
    const noDose = { ...content, dose: EMPTY_DOSE, slots: null };
    assert.deepEqual(blankItems(noDose), ["directions"]);
    assert.deepEqual(blankItems(noDose, "textOnly"), []);
    assert.deepEqual(blankItems({ ...content, directions: "" }, "textOnly"), ["directions"]);
    assert.deepEqual(blankItems({ ...noDose, dose: { ...EMPTY_DOSE, whenNeeded: true } }), []);
  });
});

describe("blank label content", () => {
  const full = { ...content, slots: defaultSlots(directions({})), warnings: [{ text: "A", mustPrint: true }] };
  const blank = blankLabelContent(full);
  it("keeps the pharmacy header, the date and the pharmacist", () => {
    for (const key of ["pharmacyName", "pharmacyAddress", "pharmacyPhone", "date", "pharmacistName", "pharmacistLicense"] as const) {
      assert.equal(blank[key], full[key], key);
    }
  });
  it("leaves patient, medicine, quantity, use, directions, warnings and boxes to write by hand", () => {
    for (const key of ["patientName", "drugName", "strength", "quantity", "indication", "directions"] as const) {
      assert.equal(blank[key], "", key);
    }
    assert.equal(blank.thaiName, null);
    assert.equal(blank.slots, null);
    assert.deepEqual(blank.dose, EMPTY_DOSE);
    assert.deepEqual(blank.checks, []);
    assert.deepEqual(blank.warnings, []);
  });
});

describe("warnings", () => {
  const a = { text: "A", mustPrint: false };
  const b = { text: "B", mustPrint: false };
  const must = { text: "MUST", mustPrint: true };
  it("two warnings on a compact sticker: one printed, the other reported", () => {
    const placed = placeWarnings([a, b], 1);
    assert.deepEqual(placed.onLabel, [a]);
    assert.deepEqual(placed.dropped, [b]);
    assert.deepEqual(placed.secondSticker, []);
  });
  it("a must-print warning is printed first", () => {
    assert.deepEqual(placeWarnings([a, must], 1).onLabel, [must]);
  });
  it("a must-print warning that does not fit goes on a second sticker", () => {
    const placed = placeWarnings([must, { ...must, text: "MUST 2" }, a], 1);
    assert.deepEqual(placed.secondSticker.map((w) => w.text), ["MUST 2"]);
    assert.deepEqual(placed.dropped, [a]);
  });
});

describe("sizes, dates and names", () => {
  it("presets keep their size; a custom size takes the nearest layout", () => {
    assert.deepEqual(labelSize({ labelPreset: "compact", labelWidthMm: null, labelHeightMm: null, labelRotate: false }), {
      preset: "compact",
      layout: "compact",
      widthMm: 70,
      heightMm: 50,
      rotate: false,
    });
    const custom = labelSize({ labelPreset: "custom", labelWidthMm: 75, labelHeightMm: 50, labelRotate: true });
    assert.equal(custom.layout, "compact");
    assert.equal(custom.widthMm, 75);
    assert.equal(custom.rotate, true);
    assert.equal(labelSize({ labelPreset: "custom", labelWidthMm: 98, labelHeightMm: 76, labelRotate: false }).layout, "xl");
  });
  it("Thai labels use the Buddhist year, English labels the Gregorian one", () => {
    const date = new Date("2026-11-17T05:00:00Z");
    assert.equal(labelDate(date, "th", "Asia/Bangkok"), "17 พ.ย. 2569");
    assert.equal(labelDate(date, "en", "Asia/Bangkok"), "17 Nov 2026");
  });
  it("generic names are capitalised, ingredient by ingredient", () => {
    assert.equal(titleCaseIngredients("amoxicillin"), "Amoxicillin");
    assert.equal(titleCaseIngredients("paracetamol + caffeine"), "Paracetamol + Caffeine");
  });
});

describe("licence number", () => {
  it("a typed prefix is not printed twice", async () => {
    const { licenseNumber } = await import("./label-layout");
    assert.equal(licenseNumber("ภ.12345"), "12345");
    assert.equal(licenseNumber(" ภ 12345 "), "12345");
    assert.equal(licenseNumber("Lic. 12345"), "12345");
    assert.equal(licenseNumber("12345"), "12345");
  });
});

describe("halves in the boxes", () => {
  it("prints ½ and 1½", () => {
    assert.deepEqual(defaultSlots(directions({ timesPerDayMax: 2, amountLow: 0.5, amountHigh: 0.5, amountUnit: "tablet" })), {
      morning: "½",
      noon: null,
      evening: "½",
      bedtime: null,
    });
    assert.equal(defaultSlots(directions({ timesPerDayMax: 1, amountLow: 1.5, amountHigh: 1.5 }))?.morning, "1½");
  });
});

describe("directions on the form (6 December 2026)", () => {
  const en = createTranslator(getMessages("en"));
  const th = createTranslator(getMessages("th"));
  const form = (patch: Partial<Directions>, t = en) => {
    const d = directions(patch);
    return buildLabelForm({ directions: d } as LabelSuggestion, t, defaultSlots(d));
  };
  it("amoxicillin 3 times a day after food: amount, times, After meals ticked", () => {
    const f = form({});
    assert.deepEqual(f.dose, { ...EMPTY_DOSE, amount: "1 capsule", timesPerDay: "3", afterMeals: true });
    assert.deepEqual(f.extra, []);
  });
  it("in Thai: ครั้งละ 1 แคปซูล วันละ 3 ครั้ง", () => {
    assert.equal(form({}, th).dose.amount, "1 แคปซูล");
    assert.equal(form({}, th).dose.timesPerDay, "3");
  });
  it("before food ticks Before meals, after food After meals", () => {
    assert.equal(form({ timing: "before food" }).dose.beforeMeals, true);
    assert.equal(form({ timing: "after food" }).dose.afterMeals, true);
  });
  it("with food ticks nothing: the timing in words (the box comes from W003 only)", () => {
    const withFood = form({ timing: "with food" });
    assert.equal(withFood.dose.afterMeals, false);
    assert.equal(withFood.dose.beforeMeals, false);
    assert.deepEqual(withFood.extra, ["with food"]);
    const eveningMeal = form({ timesPerDayMax: 1, timing: "with the evening meal" });
    assert.equal(eveningMeal.dose.afterMeals, false);
    assert.deepEqual(eveningMeal.extra, ["with the evening meal"]);
  });
  it("when needed, every 6 hours, at most 4 times a day", () => {
    const f = form({ asNeeded: true, intervalHoursMin: 6, timesPerDayMax: 4, timing: null });
    assert.deepEqual(f.dose, { ...EMPTY_DOSE, amount: "1 capsule", timesPerDay: "at most 4", everyHours: "6", whenNeeded: true });
    assert.equal(form({ asNeeded: true, timesPerDayMax: 4, timing: null }, th).dose.timesPerDay, "ไม่เกิน 4");
  });
  it("every 6 hours with no times a day: Every 6 hours ticked, no times", () => {
    const f = form({ timesPerDayMax: null, intervalHoursMin: 6, timing: null });
    assert.equal(f.dose.everyHours, "6");
    assert.equal(f.dose.timesPerDay, "");
  });
  it("3 times a day at least 4 hours apart: the gap in words, not ticked as Every 4 hours", () => {
    const f = form({ intervalHoursMin: 4 });
    assert.equal(f.dose.everyHours, "");
    assert.deepEqual(f.extra, ["at least 4 hours apart"]);
  });
  it("daily and day limits go with the warnings", () => {
    const f = form({ asNeeded: true, timesPerDayMax: null, maxPerDay: 8, maxPerDayUnit: "tablet", amountUnit: "tablet", maxDays: 3, timing: null });
    assert.deepEqual(f.extra, ["No more than 8 tablets a day", "If not better after 3 days, see a doctor or pharmacist"]);
  });
  it("a time of day the fields cannot show is printed in words", () => {
    // Once a day at bedtime: the Bedtime field shows it.
    assert.deepEqual(form({ timesPerDayMax: 1, timing: "at bedtime" }).extra, []);
    // When needed at bedtime: no fields, so in words.
    assert.deepEqual(form({ asNeeded: true, timesPerDayMax: null, timing: "at bedtime" }).extra, ["at bedtime"]);
    assert.deepEqual(form({ timing: "at the same time each day" }).extra, ["at the same time each day"]);
  });
  it("nothing suggested: an empty form", () => {
    assert.deepEqual(buildLabelForm({ directions: null } as unknown as LabelSuggestion, en, null), {
      dose: EMPTY_DOSE,
      extra: [],
    });
  });
});
