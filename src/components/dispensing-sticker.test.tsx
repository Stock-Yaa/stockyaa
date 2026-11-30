// What the dispensing sticker prints, rendered to HTML: npm test.
// The client's changes of 30 November 2026: every section always prints, an
// empty field prints its caption and a line, the boxes always print on the
// standard label, and a blank label for handwriting. Whether the text fits
// a sticker needs a browser and is measured on the label pages themselves.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { LABEL_TEMPLATES } from "@/db/schema";
import { createTranslator, getMessages } from "@/i18n/messages";
import {
  PRESET_SPECS,
  defaultSlots,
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
  directions: "Take 1 tablet\n3 times a day, after food",
  slots: { morning: "1", noon: "1", evening: "1", bedtime: null },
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

/** The captions of the empty fields, in the order printed. */
const blanks = (html: string) =>
  [...html.matchAll(/<span class="fill" data-blank="true">(?:<span class="cap">([^<]*)<\/span>)?<span class="line">/g)].map(
    (m) => m[1] ?? "",
  );
const boxes = (html: string) => [...html.matchAll(/data-slot="(\w+)"/g)].map((m) => m[1]);

describe("a complete label", () => {
  it("prints no blank lines, and the boxes as before", () => {
    const html = render(content);
    assert.deepEqual(blanks(html), []);
    assert.deepEqual(boxes(html), ["used", "used", "used", "off"]);
    assert.match(html, /Pharma-Sea/);
    assert.match(html, /Somchai/);
  });
});

describe("empty fields print a caption and a line", () => {
  it("sale with no patient name and no indication: blank lines, the rest printed", () => {
    const html = render({ ...content, patientName: "", indication: "" });
    assert.deepEqual(blanks(html), ["Name", "Used for"]);
    assert.match(html, /Paracetamol 500 mg/);
    assert.match(html, /Take 1 tablet/);
  });
  it("pharmacy address empty: a blank address line, the phone printed", () => {
    const html = render({ ...content, pharmacyAddress: "" });
    assert.deepEqual(blanks(html), ["Address"]);
    assert.match(html, /076-000-000/);
  });
  it("no pharmacist chosen: name and licence blank before the signature line", () => {
    const html = render({ ...content, pharmacistName: "", pharmacistLicense: "" });
    assert.deepEqual(blanks(html), ["Pharmacist", "Lic."]);
    assert.match(html, /Signature/);
  });
  it("no warnings: the warnings section still prints, blank", () => {
    assert.deepEqual(blanks(render({ ...content, warnings: [] })), ["Warnings"]);
  });
  it("strength missing: the medicine printed, the strength blank", () => {
    const html = render({ ...content, strength: "" });
    assert.deepEqual(blanks(html), ["Strength"]);
    assert.match(html, /Paracetamol/);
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
      directions: "",
      slots: null,
      warnings: [],
      pharmacistName: "",
      pharmacistLicense: "",
    };
    assert.deepEqual(blanks(render(empty)), [
      "ร้านยา",
      "ที่อยู่",
      "โทร.",
      "ชื่อ",
      "วันที่",
      "ชื่อยา/ความแรง",
      "จำนวน",
      "ใช้สำหรับ",
      "วิธีใช้",
      "คำเตือน",
      "เภสัชกร",
      "ภ.",
    ]);
    assert.deepEqual(boxes(render(empty)), ["empty", "empty", "empty", "empty"]);
  });
});

describe("time-of-day boxes on the standard label", () => {
  it('"every 6 hours": four empty boxes and the directions as text', () => {
    const every6h = { ...content, directions: "Take 1 tablet\nevery 6 hours", slots: defaultSlots(null) };
    const html = render(every6h);
    assert.deepEqual(boxes(html), ["empty", "empty", "empty", "empty"]);
    assert.match(html, /every 6 hours/);
  });
  it("the compact sticker prints all four too (it used to print only the used ones)", () => {
    assert.deepEqual(boxes(render(content, { layout: "compact" })), ["used", "used", "used", "off"]);
    assert.deepEqual(boxes(render({ ...content, slots: null }, { layout: "compact" })), [
      "empty",
      "empty",
      "empty",
      "empty",
    ]);
  });
});

describe("templates on the same label data", () => {
  it("text only: no boxes, the directions printed", () => {
    const html = render(content, { template: "textOnly" });
    assert.deepEqual(boxes(html), []);
    assert.match(html, /3 times a day, after food/);
  });
  it("text only with no directions: two lines to write them on", () => {
    assert.deepEqual(blanks(render({ ...content, directions: "" }, { template: "textOnly" })), ["Directions", ""]);
  });
  for (const language of ["th", "en"] as LabelLanguage[]) {
    for (const layout of Object.keys(PRESET_SPECS) as LayoutPreset[]) {
      it(`blank, ${language}, ${layout}: header, date and pharmacist printed; the rest blank with four empty boxes`, () => {
        const html = render({ ...content, language }, { template: "blank", layout });
        const w = words[language];
        assert.deepEqual(blanks(html), [
          w.fields.patient,
          w.fields.drug,
          w.quantity,
          w.usedFor,
          w.fields.directions,
          "",
          w.fields.warnings,
        ]);
        assert.deepEqual(boxes(html), ["empty", "empty", "empty", "empty"]);
        for (const printed of ["Pharma-Sea", "Phuket", "30 Nov 2026", "Nuttakarn", "12345"]) assert.match(html, new RegExp(printed));
        for (const hidden of ["Somchai", "Paracetamol", "fever", "Take 1", "Do not take"]) assert.doesNotMatch(html, new RegExp(hidden));
      });
    }
  }
  it("blank printed in a batch from Settings: the date is blank too", () => {
    const html = render({ ...content, date: "" }, { template: "blank" });
    assert.equal(blanks(html)[1], "Date");
  });
  it("every template renders on every sticker size", () => {
    for (const template of LABEL_TEMPLATES) {
      for (const layout of Object.keys(PRESET_SPECS) as LayoutPreset[]) {
        assert.match(render(content, { template, layout }), new RegExp(`data-template="${template}"`));
      }
    }
  });
});
