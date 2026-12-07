"use client";

import { Info, PenLine, Printer, TriangleAlert } from "lucide-react";
import { useCallback, useMemo, useState, useTransition } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import {
  DispensingSticker,
  MeasureSticker,
  Rotated,
  STICKER_CSS,
  fitFrom,
  type DropLevel,
  type Fit,
  type FitResults,
} from "@/components/dispensing-sticker";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { LABEL_TEMPLATES } from "@/db/schema";
import { useT } from "@/i18n/client";
import type { MessageKey } from "@/i18n/messages";
import {
  EMPTY_DOSE,
  LABEL_TEMPLATE_KEYS,
  PRESET_SPECS,
  SLOTS,
  WARNING_CHECKS,
  blankItems,
  blankLabelContent,
  doseSummary,
  hasSlots,
  placeWarnings,
  type LabelDose,
  type LabelContent,
  type LabelLanguage,
  type LabelSize,
  type LabelTemplate,
  type LabelWarning,
  type RequiredItem,
  type Slots,
  type StickerWords,
  type WarningCheck,
} from "@/lib/label-layout";
import { cn } from "@/lib/utils";
import { recordPrintedLabels, type PrintedLabelsPayload } from "./actions";
import type { LabelDraft } from "./build";

/** What every label of the page shares: pharmacy, patient, date, pharmacist. */
export type LabelCommon = {
  language: LabelLanguage;
  pharmacyName: string;
  pharmacyAddress: string;
  pharmacyPhone: string;
  logo: string | null;
  patientName: string;
  date: string;
  pharmacistId: string | null;
  pharmacistName: string;
  pharmacistLicense: string;
};

type EditState = {
  include: boolean;
  template: LabelTemplate;
  drugName: string;
  strength: string;
  noStrength: boolean;
  quantity: string;
  indication: string;
  dose: LabelDose;
  directions: string;
  slots: Slots | null;
  checks: WarningCheck[];
  /** Warnings printed after "Other". */
  warnings: LabelWarning[];
  /** The pharmacist edited the warnings: texts missing in this language are their call now. */
  warningsEdited: boolean;
};

/** Shown on screen for each required item that prints blank. */
const BLANK_KEYS: Record<RequiredItem, MessageKey> = {
  pharmacyName: "dispensing.blankPharmacyName",
  pharmacyAddress: "dispensing.blankPharmacyAddress",
  pharmacyPhone: "dispensing.blankPharmacyPhone",
  patientName: "dispensing.blankPatientName",
  drugName: "dispensing.blankDrugName",
  strength: "dispensing.blankStrength",
  quantity: "dispensing.blankQuantity",
  indication: "dispensing.blankIndication",
  directions: "dispensing.blankDirections",
  pharmacistName: "dispensing.blankPharmacist",
  pharmacistLicense: "dispensing.blankLicense",
};

const SLOT_KEYS: Record<(typeof SLOTS)[number], MessageKey> = {
  morning: "dispensing.slotMorning",
  noon: "dispensing.slotNoon",
  evening: "dispensing.slotEvening",
  bedtime: "dispensing.slotBedtime",
};

const EMPTY_SLOTS: Slots = { morning: null, noon: null, evening: null, bedtime: null };
const BLANK_KEY = "__blank";
const MAX_COPIES = 100;

/** One label, worked out: its content, the warnings that did not fit, what prints blank. */
type Worked = {
  draft: LabelDraft;
  edit: EditState;
  content: LabelContent;
  fit: Fit | null;
  secondSticker: LabelWarning[];
  /** Required items that print blank, to be written by hand. */
  blanks: string[];
  notices: string[];
};

export function LabelWorkspace({
  drafts,
  common,
  size,
  words,
  defaultTemplate,
  record,
}: {
  drafts: LabelDraft[];
  common: LabelCommon;
  size: LabelSize;
  words: StickerWords;
  /** The pharmacy's template (Settings); each label can be changed before printing. */
  defaultTemplate: LabelTemplate;
  record: { branchId: string; saleId: string | null };
}) {
  const t = useT();
  const spec = PRESET_SPECS[size.layout];
  const [edits, setEdits] = useState<Record<string, EditState>>(() =>
    Object.fromEntries(
      drafts.map((d) => [
        d.key,
        {
          include: d.include,
          template: defaultTemplate,
          drugName: d.drugName,
          strength: d.strength,
          noStrength: d.noStrength,
          quantity: d.quantity,
          indication: d.indication,
          dose: d.dose,
          directions: d.directions,
          slots: d.slots,
          checks: d.checks,
          warnings: d.warnings,
          warningsEdited: false,
        },
      ]),
    ),
  );
  const [fits, setFits] = useState<Record<string, FitResults>>({});
  const [copies, setCopies] = useState("1");
  // What the printer gets: the ticked labels, or copies of the blank label.
  const [job, setJob] = useState<{ kind: "labels" } | { kind: "blank"; copies: number }>({ kind: "labels" });
  const [printing, startPrinting] = useTransition();

  const update = (key: string, patch: Partial<EditState>) =>
    setEdits((all) => ({ ...all, [key]: { ...all[key], ...patch } }));
  const onMeasure = useCallback(
    (key: string) => (level: DropLevel, overflow: boolean) =>
      setFits((all) => (all[key]?.[level] === overflow ? all : { ...all, [key]: { ...all[key], [level]: overflow } })),
    [],
  );
  // One stable callback per label, so the measured copies are not re-attached on every render.
  const measureCallbacks = useMemo(
    () => Object.fromEntries([...drafts.map((d) => d.key), BLANK_KEY].map((key) => [key, onMeasure(key)])),
    [drafts, onMeasure],
  );

  const commonContent = {
    language: common.language,
    pharmacyName: common.pharmacyName,
    pharmacyAddress: common.pharmacyAddress,
    pharmacyPhone: common.pharmacyPhone,
    logo: common.logo,
    patientName: common.patientName,
    date: common.date,
    pharmacistName: common.pharmacistName,
    pharmacistLicense: common.pharmacistLicense,
  };

  const worked: Worked[] = drafts.map((draft) => {
    const edit = edits[draft.key];
    const placed = placeWarnings(
      edit.warnings.filter((w) => w.text.trim() !== "").map((w) => ({ ...w, text: w.text.trim() })),
      spec.warnings,
    );
    const filled: LabelContent = {
      ...commonContent,
      drugName: edit.drugName,
      strength: edit.strength,
      noStrength: edit.noStrength,
      thaiName: draft.thaiName,
      quantity: edit.quantity,
      indication: edit.indication,
      dose: edit.dose,
      directions: edit.directions,
      slots: hasSlots(edit.slots) ? edit.slots : null,
      checks: edit.checks,
      warnings: placed.onLabel,
    };
    const blank = edit.template === "blank";
    // A blank label is recorded as printed: without the medicine's details.
    const content = blank ? blankLabelContent(filled) : filled;
    const fit = fitFrom(fits[draft.key]);
    const secondSticker = blank ? [] : [...placed.secondSticker];
    const notices: string[] = [];
    if (!blank) {
      notices.push(...placed.dropped.map((w) => t("dispensing.warningNotPrinted", { text: w.text })));
      if (fit && fit.level >= 2 && spec.thaiName && content.language === "th" && content.thaiName) {
        notices.push(t("dispensing.thaiNameDropped"));
      }
      if (fit && fit.level >= 3 && placed.onLabel.length > 1) {
        // The second warning goes to a sticker of its own if it must be printed.
        for (const w of placed.onLabel.slice(1)) {
          if (w.mustPrint) secondSticker.push(w);
          else notices.push(t("dispensing.warningNotPrinted", { text: w.text }));
        }
      }
      if (secondSticker.length > 0) notices.push(t("dispensing.secondSticker", { count: secondSticker.length }));
      if (draft.missingText.length > 0 && !edit.warningsEdited) {
        notices.push(t("dispensing.missingText", { items: draft.missingText.join(", ") }));
      }
    }
    if (fit && fit.level >= 1 && spec.logo && content.logo) notices.push(t("dispensing.logoDropped"));
    // The blank label is meant to be written on: only the printed parts are reported.
    const blanks = blankItems(content, edit.template)
      .filter((item) => !blank || BLANK_PRINTED.includes(item))
      .map((item) => t(BLANK_KEYS[item]));
    return { draft, edit, content, fit, secondSticker, blanks, notices };
  });
  const chosen = worked.filter((w) => w.edit.include);
  const measuring = chosen.some((w) => w.fit === null);
  const anyBlank = chosen.some((w) => w.blanks.length > 0);

  // The label page's own blank label: printed parts from the page, the rest by hand.
  const blankContent = blankLabelContent({
    ...commonContent,
    drugName: "",
    strength: "",
    noStrength: false,
    thaiName: null,
    quantity: "",
    indication: "",
    dose: EMPTY_DOSE,
    directions: "",
    slots: null,
    checks: [],
    warnings: [],
  });
  const blankFit = fitFrom(fits[BLANK_KEY]);
  const copyCount = Math.min(MAX_COPIES, Math.max(1, Math.trunc(Number(copies)) || 1));

  const base = {
    branchId: record.branchId,
    saleId: record.saleId,
    pharmacistId: common.pharmacistId,
    patientName: common.patientName,
    language: common.language,
    preset: size.preset,
  };

  function send(payload: PrintedLabelsPayload, next: typeof job) {
    startPrinting(async () => {
      const result = await recordPrintedLabels(payload);
      if (!result?.ok) {
        toast.error(result?.message ?? t("common.somethingWrong"));
        return;
      }
      flushSync(() => setJob(next));
      window.print();
    });
  }

  function print() {
    if (measuring || chosen.length === 0) return;
    send(
      {
        ...base,
        labels: chosen.map((w) => ({
          productId: w.draft.productId,
          template: w.edit.template,
          copies: 1,
          drugName: w.content.drugName,
          strength: w.content.noStrength ? "" : w.content.strength,
          quantity: w.content.quantity,
          indication: w.content.indication,
          // The directions as printed: the form's fields in words, or the text.
          directions: w.edit.template === "textOnly" ? w.content.directions : doseSummary(w.content, words),
          dose: w.edit.template === "textOnly" ? null : w.content.dose,
          slots: w.edit.template === "textOnly" ? null : w.content.slots,
          checks: w.content.checks,
          warnings: [
            ...w.content.checks.map((c) => words.checks[c]),
            ...(w.fit && w.fit.level >= 3 ? w.content.warnings.slice(0, 1) : w.content.warnings).map((x) => x.text),
          ],
          secondSticker: w.secondSticker.map((x) => x.text),
          thai: w.edit.template === "blank" ? null : (w.draft.thai ?? null),
        })),
      },
      { kind: "labels" },
    );
  }

  function printBlank() {
    send(
      {
        ...base,
        // Nobody is named on a blank label: the patient is written by hand.
        patientName: "",
        labels: [
          {
            productId: null,
            template: "blank",
            copies: copyCount,
            drugName: "",
            strength: "",
            quantity: "",
            indication: "",
            directions: "",
            dose: null,
            slots: null,
            checks: [],
            warnings: [],
            secondSticker: [],
            thai: null,
          },
        ],
      },
      { kind: "blank", copies: copyCount },
    );
  }

  const page = size.rotate ? `${size.heightMm}mm ${size.widthMm}mm` : `${size.widthMm}mm ${size.heightMm}mm`;
  const stickerCount = chosen.reduce((n, w) => n + 1 + (w.secondSticker.length > 0 ? 1 : 0), 0);
  const flat = { ...size, rotate: false };

  return (
    <>
      <style>{`${STICKER_CSS}\n@page { size: ${page}; margin: 0; }`}</style>

      <div className="grid gap-4 print:hidden">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <p className="max-w-xl text-sm text-muted-foreground">
            {t("dispensing.sizeHintPreset", { width: size.widthMm, height: size.heightMm })}
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t("dispensing.copies")} htmlFor="blank-copies" className="w-24">
              <Input
                id="blank-copies"
                type="number"
                min={1}
                max={MAX_COPIES}
                inputMode="numeric"
                value={copies}
                onChange={(e) => setCopies(e.target.value)}
              />
            </Field>
            <Button variant="outline" onClick={printBlank} disabled={printing || blankFit === null}>
              <PenLine />
              {t("dispensing.printBlank")}
            </Button>
            <Button onClick={print} disabled={measuring || chosen.length === 0 || printing}>
              <Printer />
              {t("dispensing.print", { count: stickerCount })}
            </Button>
          </div>
        </div>
        {chosen.length === 0 && <p className="text-sm text-warning">{t("dispensing.nothingToPrint")}</p>}
        {anyBlank && <p className="text-sm text-warning">{t("dispensing.blanksHint")}</p>}

        {worked.map((w) => (
          <LabelCard
            key={w.draft.key}
            worked={w}
            size={size}
            words={words}
            onMeasure={measureCallbacks[w.draft.key]}
            update={(patch) => update(w.draft.key, patch)}
          />
        ))}
        <MeasureSticker
          content={blankContent}
          size={size}
          words={words}
          template="blank"
          onMeasure={measureCallbacks[BLANK_KEY]}
        />
      </div>

      {/* What the printer gets, one sticker per page. */}
      <div className="hidden print:block">
        {job.kind === "blank"
          ? Array.from({ length: job.copies }, (_, i) => (
              <div key={`blank-${i}`} className="break-before-page first:break-before-auto">
                <Rotated size={size}>
                  <DispensingSticker
                    content={blankContent}
                    size={flat}
                    words={words}
                    template="blank"
                    level={blankFit?.level ?? 0}
                  />
                </Rotated>
              </div>
            ))
          : chosen.flatMap((w) => {
              const pages = [
                <div key={`${w.draft.key}-main`} className="break-before-page first:break-before-auto">
                  <Rotated size={size}>
                    <DispensingSticker
                      content={w.content}
                      size={flat}
                      words={words}
                      template={w.edit.template}
                      level={w.fit?.level ?? 0}
                    />
                  </Rotated>
                </div>,
              ];
              if (w.secondSticker.length > 0) {
                pages.push(
                  <div key={`${w.draft.key}-warnings`} className="break-before-page">
                    <Rotated size={size}>
                      <DispensingSticker
                        content={{ ...w.content, warnings: w.secondSticker }}
                        size={flat}
                        words={words}
                        level={2}
                        warningsOnly
                      />
                    </Rotated>
                  </div>,
                );
              }
              return pages;
            })}
      </div>
    </>
  );
}

/** On a blank label these are printed, so a missing one is still reported. */
const BLANK_PRINTED: RequiredItem[] = [
  "pharmacyName",
  "pharmacyAddress",
  "pharmacyPhone",
  "pharmacistName",
  "pharmacistLicense",
];

function LabelCard({
  worked,
  size,
  words,
  onMeasure,
  update,
}: {
  worked: Worked;
  size: LabelSize;
  words: StickerWords;
  onMeasure: (level: DropLevel, overflow: boolean) => void;
  update: (patch: Partial<EditState>) => void;
}) {
  const t = useT();
  const { draft, edit, content, fit, blanks, notices } = worked;
  const id = (name: string) => `${name}-${draft.key}`;
  const blank = edit.template === "blank";
  const flat = { ...size, rotate: false };

  return (
    <Card className={cn(!edit.include && "opacity-70")}>
      <CardContent className="grid gap-5 lg:grid-cols-[1fr_auto]">
        <div className="grid content-start gap-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={edit.include}
                onChange={(e) => update({ include: e.target.checked })}
                className="size-4 accent-primary"
              />
              {t("dispensing.include")}
            </label>
            <Field label={t("dispensing.template")} htmlFor={id("t")} className="w-64">
              <Select
                id={id("t")}
                value={edit.template}
                onChange={(e) => update({ template: e.target.value as LabelTemplate })}
              >
                {LABEL_TEMPLATES.map((key) => (
                  <option key={key} value={key}>
                    {t(LABEL_TEMPLATE_KEYS[key])}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {blank ? (
            <p className="flex items-start gap-2 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
              <PenLine className="mt-0.5 size-4 shrink-0" />
              {t("dispensing.blankTemplateNotice")}
            </p>
          ) : (
            <p
              className={cn(
                "flex items-start gap-2 rounded-md px-3 py-2 text-sm",
                draft.suggested ? "bg-success/15 text-success" : "bg-muted text-muted-foreground",
              )}
            >
              {draft.suggested ? (
                <Info className="mt-0.5 size-4 shrink-0" />
              ) : (
                <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              )}
              {draft.status}
            </p>
          )}
          {!blank && draft.notice && (
            <p className="flex items-start gap-2 rounded-md bg-warning/15 px-3 py-2 text-sm text-warning">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              {draft.notice}
            </p>
          )}
          {!blank && draft.note && (
            <p className="rounded-md border border-border px-3 py-2 text-sm">
              <span className="font-medium">{t("dispensing.pharmacistNote")}: </span>
              {draft.note}
            </p>
          )}
          {!blank && draft.choices}
          {edit.include && fit?.overflow && (
            <p className="rounded-md bg-destructive/15 px-3 py-2 text-sm text-destructive">{t("dispensing.doesNotFit")}</p>
          )}
          {edit.include && blanks.length > 0 && (
            <ul className="grid gap-1 rounded-md bg-warning/15 px-3 py-2 text-sm text-warning">
              {blanks.map((b, i) => (
                <li key={i}>• {b}</li>
              ))}
            </ul>
          )}
          {edit.include && notices.length > 0 && (
            <ul className="grid gap-1 rounded-md bg-warning/15 px-3 py-2 text-sm text-warning">
              {notices.map((n, i) => (
                <li key={i}>• {n}</li>
              ))}
            </ul>
          )}
          {!blank && (
            <>
              <div className="grid gap-3 sm:grid-cols-[1fr_9rem_9rem]">
                <Field label={t("dispensing.medicine")} htmlFor={id("m")}>
                  <Input id={id("m")} value={edit.drugName} onChange={(e) => update({ drugName: e.target.value })} />
                </Field>
                <Field label={t("dispensing.strength")} htmlFor={id("s")}>
                  <Input
                    id={id("s")}
                    value={edit.strength}
                    disabled={edit.noStrength}
                    onChange={(e) => update({ strength: e.target.value })}
                  />
                </Field>
                <Field label={t("dispensing.quantity")} htmlFor={id("q")}>
                  <Input id={id("q")} value={edit.quantity} onChange={(e) => update({ quantity: e.target.value })} />
                </Field>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={edit.noStrength}
                  onChange={(e) => update({ noStrength: e.target.checked })}
                  className="size-4 accent-primary"
                />
                {t("dispensing.noStrength")}
              </label>
              <Field label={t("dispensing.indication")} htmlFor={id("i")}>
                <Input id={id("i")} value={edit.indication} onChange={(e) => update({ indication: e.target.value })} />
              </Field>
              {edit.template === "textOnly" ? (
                <Field label={t("dispensing.directions")} htmlFor={id("d")} hint={t("dispensing.directionsHint")}>
                  <Textarea
                    id={id("d")}
                    rows={3}
                    value={edit.directions}
                    onChange={(e) => update({ directions: e.target.value })}
                  />
                </Field>
              ) : (
                <fieldset className="grid gap-3">
                  <legend className="mb-1 text-sm font-medium">{t("dispensing.directions")}</legend>
                  <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
                    <Field label={t("dispensing.doseAmount")} htmlFor={id("a")}>
                      <Input
                        id={id("a")}
                        value={edit.dose.amount}
                        onChange={(e) => update({ dose: { ...edit.dose, amount: e.target.value } })}
                      />
                    </Field>
                    <Field label={t("dispensing.doseTimes")} htmlFor={id("n")}>
                      <Input
                        id={id("n")}
                        value={edit.dose.timesPerDay}
                        onChange={(e) => update({ dose: { ...edit.dose, timesPerDay: e.target.value } })}
                      />
                    </Field>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
                    <CheckBox
                      checked={edit.dose.beforeMeals}
                      onChange={(v) => update({ dose: { ...edit.dose, beforeMeals: v } })}
                      label={t("dispensing.beforeMeals")}
                    />
                    <CheckBox
                      checked={edit.dose.afterMeals}
                      onChange={(v) => update({ dose: { ...edit.dose, afterMeals: v } })}
                      label={t("dispensing.afterMeals")}
                    />
                    <label className="flex items-center gap-2" htmlFor={id("h")}>
                      {t("dispensing.everyHoursBefore")}
                      <Input
                        id={id("h")}
                        className="h-8 w-16"
                        inputMode="decimal"
                        value={edit.dose.everyHours}
                        onChange={(e) => update({ dose: { ...edit.dose, everyHours: e.target.value } })}
                      />
                      {t("dispensing.everyHoursAfter")}
                    </label>
                    <CheckBox
                      checked={edit.dose.whenNeeded}
                      onChange={(v) => update({ dose: { ...edit.dose, whenNeeded: v } })}
                      label={t("dispensing.whenNeeded")}
                    />
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {SLOTS.map((slot) => (
                      <Field key={slot} label={t(SLOT_KEYS[slot])} htmlFor={id(slot)}>
                        <Input
                          id={id(slot)}
                          value={edit.slots?.[slot] ?? ""}
                          placeholder={hasSlots(edit.slots) ? "–" : ""}
                          onChange={(e) =>
                            update({ slots: { ...(edit.slots ?? EMPTY_SLOTS), [slot]: e.target.value.trim() || null } })
                          }
                        />
                      </Field>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">{t("dispensing.slotsHint")}</p>
                </fieldset>
              )}
              <fieldset className="grid gap-2">
                <legend className="mb-1 text-sm font-medium">{t("dispensing.warnings")}</legend>
                <div className="grid gap-x-5 gap-y-2 text-sm sm:grid-cols-2">
                  {WARNING_CHECKS.map((check) => (
                    <CheckBox
                      key={check}
                      checked={edit.checks.includes(check)}
                      onChange={(v) =>
                        update({ checks: v ? [...edit.checks, check] : edit.checks.filter((c) => c !== check) })
                      }
                      label={words.checks[check]}
                    />
                  ))}
                </div>
                <Field label={words.other} htmlFor={id("w")} hint={t("dispensing.warningsHint")}>
                  <Textarea
                    id={id("w")}
                    rows={2}
                    value={edit.warnings.map((w) => w.text).join("\n")}
                    onChange={(e) =>
                      update({
                        warningsEdited: true,
                        warnings: e.target.value
                          .split("\n")
                          .map((text, i) => ({ text, mustPrint: edit.warnings[i]?.mustPrint ?? false }))
                          .filter((w, i, all) => w.text.trim() !== "" || i === all.length - 1),
                      })
                    }
                  />
                </Field>
              </fieldset>
            </>
          )}
          {draft.info && (
            <details>
              <summary className="cursor-pointer text-sm font-medium">{t("dispensing.drugInfo")}</summary>
              <div className="mt-3">{draft.info}</div>
            </details>
          )}
        </div>
        <div className="grid content-start justify-items-center gap-2 overflow-x-auto">
          <p className="text-xs font-medium text-muted-foreground">{t("dispensing.preview")}</p>
          <DispensingSticker content={content} size={flat} words={words} template={edit.template} level={fit?.level ?? 0} />
          {worked.secondSticker.length > 0 && (
            <DispensingSticker
              content={{ ...content, warnings: worked.secondSticker }}
              size={flat}
              words={words}
              level={2}
              warningsOnly
            />
          )}
          <MeasureSticker content={content} size={size} words={words} template={edit.template} onMeasure={onMeasure} />
        </div>
      </CardContent>
    </Card>
  );
}

function CheckBox({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <label className="flex items-center gap-2">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="size-4 accent-primary"
      />
      {label}
    </label>
  );
}
