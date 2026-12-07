// What the dispensing sticker prints, rendered to HTML: npm test.
// The client's form of 6 December 2026: every field a caption and a dotted
// line, the meal and interval tick boxes, the four time-of-day fields and the
// warnings checklist; every section always prints. Whether the text fits a
// sticker needs a browser and is measured on the label pages themselves.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { LABEL_TEMPLATES } from "@/db/schema";
import { createTranslator, getMessages } from "@/i18n/messages";
import {
  EMPTY_DOSE,
  PRESET_SPECS,
  WARNING_CHECK_CODES,
  stickerWords,
  type LabelContent,
  type LabelLanguage,
  type LabelTemplate,
  type LayoutPreset,
} from "@/lib/label-layout";
import { DispensingSticker } from "./dispensing-sticker";

const words = {
  en: stickerWords(createTranslator(getMessages("en"))),
  th: stickerWords(createTranslator(getMessages("th"))),
};

const content: LabelContent = {
  language: "en",
  pharmacyName: "Pharma-Sea",
  pharmacyAddress: "Phuket",
  pharmacyPhone: "076-000-000",
  logo: null,
  patientName: "Somchai",
  date: "30 Nov 2026",
  drugName: "Paracetamol",
  strength: "500 mg",
  noStrength: false,
  thaiName: null,
  quantity: "20 tablets",
  indication: "fever or pain",
  dose: { ...EMPTY_DOSE, amount: "1 tablet", timesPerDay: "3", afterMeals: true },
  slots: { morning: "1", noon: "1", evening: "1", bedtime: null },
  directions: "Apply a thin layer\ntwice a day",
  checks: ["noAlcohol"],
  warnings: [{ text: "Do not take with other paracetamol", mustPrint: false }],
  pharmacistName: "Nuttakarn",
  pharmacistLicense: "12345",
};

function render(
  c: LabelContent,
  { template = "standard", layout = "standard" }: { template?: LabelTemplate; layout?: LayoutPreset } = {},
) {
  const spec = PRESET_SPECS[layout];
  return renderToStaticMarkup(
    <DispensingSticker
      content={c}
      size={{ preset: layout, layout, widthMm: spec.widthMm, heightMm: spec.heightMm, rotate: false }}
      words={words[c.language]}
      template={template}
    />,
  );
}

/** The captions of the fields left blank, in the order printed ("" for a line without one). */
const blanks = (html: string) =>
  [
    ...html.matchAll(/<span class="f(?: fix)?"(?: style="[^"]*")? data-blank="true">(?:<span class="cap">([^<]*)<\/span>)?/g),
  ].map((m) => m[1] ?? "");
const ticks = (html: string) => [...html.matchAll(/data-check="(on|off)"/g)].map((m) => m[1]).join("");
const slots = (html: string) => [...html.matchAll(/data-slot="(\w+)"/g)].map((m) => m[1]);
// Before meals, After meals, Every … hours, When needed, then the checklist and Other.
const ON = "on";

describe("a complete label", () => {
  it("prints its values on the lines; only the signature and the unused interval stay blank", () => {
    const html = render(content);
    assert.deepEqual(blanks(html), ["Every", "Signature"]);
    assert.deepEqual(slots(html), ["used", "used", "used", "off"]);
    for (const printed of ["Pharma-Sea", "Somchai", "Paracetamol 500 mg", "20 tablets", "fever or pain", "1 tablet", "Nuttakarn Lic. 12345"]) {
      assert.match(html, new RegExp(printed));
    }
  });
  it("ticks After meals, the checklist's boxes and Other", () => {
    // before, after, every, when needed | finish, right after food, drowsy, alcohol, water, shake, external, other
    assert.equal(ticks(render(content)), ["off", ON, "off", "off", "off", "off", "off", ON, "off", "off", "off", ON].join(""));
    assert.match(render(content), /Do not take with other paracetamol/);
  });
});

describe("the header", () => {
  it("no logo: no space kept for one, the pharmacy name starts at the left edge", () => {
    const html = render(content);
    assert.doesNotMatch(html, /class="logo"/);
    assert.match(html, /<div class="hd"><div class="hd-text">/);
  });
  it("with a logo: the logo, then the name", () => {
    assert.match(render({ ...content, logo: "data:image/png;base64,AAAA" }), /<div class="hd"><div class="logo">/);
  });
});

describe("warning codes tick the checklist's boxes (client, 7 December 2026)", () => {
  it("W003 ticks \"Take with or right after food\", W027 \"Drink plenty of water\"", () => {
    assert.equal(WARNING_CHECK_CODES.W003, "withOrAfterFood");
    assert.equal(WARNING_CHECK_CODES.W027, "drinkWater");
    assert.equal(words.en.checks.withOrAfterFood, "Take with or right after food");
    assert.equal(words.th.checks.withOrAfterFood, "ทานพร้อมหรือหลังอาหารทันที");
  });
  it("each box has one code at most", () => {
    const boxes = Object.values(WARNING_CHECK_CODES);
    assert.equal(new Set(boxes).size, boxes.length);
  });
});

describe("empty fields print a caption and a dotted line", () => {
  it("sale with no patient name and no indication: blank lines, the rest printed", () => {
    const html = render({ ...content, patientName: "", indication: "" });
    assert.deepEqual(blanks(html), ["Name", "Used for", "Every", "Signature"]);
    assert.match(html, /Paracetamol 500 mg/);
  });
  it("pharmacy address empty: a blank address line, the phone printed", () => {
    const html = render({ ...content, pharmacyAddress: "" });
    assert.deepEqual(blanks(html)[0], "Address");
    assert.match(html, /076-000-000/);
  });
  it("no pharmacist chosen: the pharmacist line is blank", () => {
    assert.deepEqual(blanks(render({ ...content, pharmacistName: "", pharmacistLicense: "" })).slice(-2), [
      "Pharmacist",
      "Signature",
    ]);
  });
  it("no warnings: the checklist still prints, nothing ticked, Other blank", () => {
    const html = render({ ...content, checks: [], warnings: [] });
    assert.ok(blanks(html).includes("Other"));
    assert.equal(ticks(html).slice(-24), "off".repeat(8));
  });
  it("every field empty: every section prints in Thai", () => {
    const empty: LabelContent = {
      ...content,
      language: "th",
      pharmacyName: "",
      pharmacyAddress: "",
      pharmacyPhone: "",
      patientName: "",
      date: "",
      drugName: "",
      strength: "",
      quantity: "",
      indication: "",
      dose: EMPTY_DOSE,
      slots: null,
      checks: [],
      warnings: [],
      pharmacistName: "",
      pharmacistLicense: "",
    };
    const html = render(empty);
    assert.deepEqual(blanks(html), [
      "ร้านยา",
      "ที่อยู่",
      "โทร.",
      "ชื่อ",
      "วันที่",
      "ยา/ความแรง",
      "จำนวน",
      "ใช้สำหรับ",
      "วิธีใช้ ครั้งละ",
      "วันละ",
      "ทุก",
      "อื่นๆ",
      "เภสัชกร",
      "ลงชื่อ",
    ]);
    assert.deepEqual(slots(html), ["empty", "empty", "empty", "empty"]);
    assert.equal(ticks(html), "off".repeat(12));
  });
});

describe("time-of-day fields on the standard label", () => {
  it('"every 6 hours": the four fields empty, Every 6 hours ticked', () => {
    const every6h = { ...content, dose: { ...EMPTY_DOSE, amount: "1 tablet", everyHours: "6" }, slots: null };
    const html = render(every6h);
    assert.deepEqual(slots(html), ["empty", "empty", "empty", "empty"]);
    assert.ok(ticks(html).startsWith(["off", "off", ON, "off"].join("")));
    assert.match(html, />6</);
  });
  it("the compact sticker prints all four too", () => {
    assert.deepEqual(slots(render(content, { layout: "compact" })), ["used", "used", "used", "off"]);
  });
});

describe("templates on the same label data", () => {
  it("text only: the directions as text, no dose fields", () => {
    const html = render(content, { template: "textOnly" });
    assert.deepEqual(slots(html), []);
    assert.match(html, /Apply a thin layer/);
    assert.match(html, /twice a day/);
    assert.doesNotMatch(html, /times a day/);
  });
  it("text only with no directions: three lines to write them on", () => {
    const html = render({ ...content, directions: "" }, { template: "textOnly" });
    assert.deepEqual(blanks(html).slice(0, 3), ["Directions", "", ""]);
  });
  for (const language of ["th", "en"] as LabelLanguage[]) {
    for (const layout of Object.keys(PRESET_SPECS) as LayoutPreset[]) {
      it(`blank, ${language}, ${layout}: header, date and pharmacist printed; the rest blank, nothing ticked`, () => {
        const html = render({ ...content, language }, { template: "blank", layout });
        const w = words[language];
        assert.deepEqual(blanks(html), [w.name, w.medicine, w.quantity, w.usedFor, w.take, w.timesBefore || "", w.every, w.other, w.signature]);
        assert.deepEqual(slots(html), ["empty", "empty", "empty", "empty"]);
        assert.equal(ticks(html), "off".repeat(12));
        for (const printed of ["Pharma-Sea", "Phuket", "30 Nov 2026", "Nuttakarn", "12345"]) assert.match(html, new RegExp(printed));
        for (const hidden of ["Somchai", "Paracetamol", "fever", "1 tablet", "Do not take"]) assert.doesNotMatch(html, new RegExp(hidden));
      });
    }
  }
  it("blank printed in a batch from Settings: the date is blank too", () => {
    assert.deepEqual(blanks(render({ ...content, date: "" }, { template: "blank" })).slice(0, 2), ["Name", "Date"]);
  });
  it("every template renders on every sticker size", () => {
    for (const template of LABEL_TEMPLATES) {
      for (const layout of Object.keys(PRESET_SPECS) as LayoutPreset[]) {
        assert.match(render(content, { template, layout }), new RegExp(`data-template="${template}"`));
      }
    }
  });
});
