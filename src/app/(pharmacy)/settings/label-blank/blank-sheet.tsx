"use client";

import { useState } from "react";
import { DispensingSticker, MeasureSticker, Rotated, STICKER_CSS, useStickerFit } from "@/components/dispensing-sticker";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/form";
import { useT } from "@/i18n/client";
import { EMPTY_DOSE, blankLabelContent, type LabelLanguage, type LabelSize, type StickerWords } from "@/lib/label-layout";
import { PrintNow } from "../label-test/print-now";

const MAX_COPIES = 100;

/** The language, pharmacist and number of copies of a batch of blank labels, its preview and what prints. */
export function BlankSheet({
  pharmacy,
  pharmacists,
  defaultPharmacistId,
  defaultLanguage,
  size,
  words,
}: {
  pharmacy: { name: string; address: string; phone: string; logo: string | null };
  pharmacists: { id: string; name: string; license: string }[];
  defaultPharmacistId: string;
  defaultLanguage: LabelLanguage;
  size: LabelSize;
  words: Record<LabelLanguage, StickerWords>;
}) {
  const t = useT();
  const [language, setLanguage] = useState<LabelLanguage>(defaultLanguage);
  const [pharmacistId, setPharmacistId] = useState(defaultPharmacistId);
  const [copies, setCopies] = useState("10");
  const { fit, onMeasure } = useStickerFit();
  const pharmacist = pharmacists.find((p) => p.id === pharmacistId);
  const count = Math.min(MAX_COPIES, Math.max(1, Math.trunc(Number(copies)) || 1));

  const content = blankLabelContent({
    language,
    pharmacyName: pharmacy.name,
    pharmacyAddress: pharmacy.address,
    pharmacyPhone: pharmacy.phone,
    logo: pharmacy.logo,
    // Printed in a batch, ahead of the sale: the date is written by hand.
    date: "",
    pharmacistName: pharmacist?.name ?? "",
    pharmacistLicense: pharmacist?.license ?? "",
    patientName: "",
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
  const flat = { ...size, rotate: false };
  const page = size.rotate ? `${size.heightMm}mm ${size.widthMm}mm` : `${size.widthMm}mm ${size.heightMm}mm`;
  const sticker = (
    <DispensingSticker content={content} size={flat} words={words[language]} template="blank" level={fit?.level ?? 0} />
  );

  return (
    <>
      <style>{`${STICKER_CSS}\n@page { size: ${page}; margin: 0; }`}</style>
      <Card className="mb-6 print:hidden">
        <CardContent className="grid items-end gap-4 sm:grid-cols-[10rem_1fr_7rem_auto]">
          <Field label={t("dispensing.labelLanguage")} htmlFor="blank-lang">
            <Select id="blank-lang" value={language} onChange={(e) => setLanguage(e.target.value as LabelLanguage)}>
              <option value="th">{t("dispensing.langTh")}</option>
              <option value="en">{t("dispensing.langEn")}</option>
            </Select>
          </Field>
          <Field
            label={t("dispensing.pharmacist")}
            htmlFor="blank-pharmacist"
            hint={pharmacists.length === 0 ? t("dispensing.noLicensedPharmacist") : undefined}
          >
            <Select id="blank-pharmacist" value={pharmacistId} onChange={(e) => setPharmacistId(e.target.value)}>
              <option value="">{t("dispensing.pharmacistBlank")}</option>
              {pharmacists.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.license}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("dispensing.copies")} htmlFor="blank-copies">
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
          <PrintNow auto={false} />
        </CardContent>
      </Card>

      <div className="grid justify-items-center gap-2 print:hidden">
        <p className="text-xs text-muted-foreground">{t("settings.labelBlankPreview")}</p>
        <Rotated size={size}>{sticker}</Rotated>
        {fit?.overflow && <p className="text-xs text-destructive">{t("dispensing.doesNotFit")}</p>}
        <MeasureSticker content={content} size={size} words={words[language]} template="blank" onMeasure={onMeasure} />
      </div>

      <div className="hidden print:block">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="break-before-page first:break-before-auto">
            <Rotated size={size}>{sticker}</Rotated>
          </div>
        ))}
      </div>
    </>
  );
}
