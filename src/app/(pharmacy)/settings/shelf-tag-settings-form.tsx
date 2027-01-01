"use client";

import { useState } from "react";
import { usePharmacy } from "@/components/pharmacy-context";
import { ShelfTag, TAG_CSS } from "@/components/shelf-tag";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { useFormAction } from "@/components/ui/use-form-action";
import { useT } from "@/i18n/client";
import { MAX_TAG_MM, MIN_TAG_MM, sheetLayout, tagDate, tagPrice, type TagSize } from "@/lib/shelf-tags";
import { updateShelfTagSettings } from "./actions";

const SIDES = [
  { side: "widthMm", name: "shelfTagWidthMm", label: "shelfTags.width" },
  { side: "heightMm", name: "shelfTagHeightMm", label: "shelfTags.height" },
] as const;

/** The shelf price tag's size, with a sample tag at that size. */
export function ShelfTagSettingsForm({
  saved,
  unitLines,
  today,
}: {
  saved: TagSize;
  /** "ต่อกล่อง", "per box", for the sample. */
  unitLines: string[];
  today: string;
}) {
  const t = useT();
  const { currency } = usePharmacy();
  const [typed, setTyped] = useState({ widthMm: String(saved.widthMm), heightMm: String(saved.heightMm) });
  const { onSubmit, onChange, pending, errors } = useFormAction(updateShelfTagSettings);

  // The sample keeps the saved side while the typed one is out of range.
  const side = (key: keyof TagSize) => {
    const mm = Number(typed[key]);
    return Number.isInteger(mm) && mm >= MIN_TAG_MM[key] && mm <= MAX_TAG_MM[key] ? mm : saved[key];
  };
  const size: TagSize = { widthMm: side("widthMm"), heightMm: side("heightMm") };

  return (
    <form onSubmit={onSubmit} onChange={onChange} className="grid gap-5 lg:grid-cols-[1fr_auto]">
      <style>{TAG_CSS}</style>
      <div className="grid content-start gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          {SIDES.map(({ side: key, name, label }) => (
            <Field key={key} label={t(label)} htmlFor={name} error={errors[name]}>
              <Input
                id={name}
                name={name}
                type="number"
                inputMode="numeric"
                min={MIN_TAG_MM[key]}
                max={MAX_TAG_MM[key]}
                value={typed[key]}
                onChange={(e) => setTyped({ ...typed, [key]: e.target.value })}
                required
              />
            </Field>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{t("shelfTags.perPage", { count: sheetLayout(size).perPage })}</p>
        <div>
          <Button type="submit" disabled={pending}>
            {pending ? t("common.saving") : t("common.save")}
          </Button>
        </div>
      </div>
      <div className="overflow-x-auto p-px">
        <ShelfTag
          size={size}
          printer="a4"
          cut
          tag={{
            name: t("shelfTags.sampleName"),
            price: tagPrice(15, currency),
            unitLines,
            barcode: "5901234123457",
            date: tagDate(today),
          }}
        />
      </div>
    </form>
  );
}
