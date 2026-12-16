"use client";

import { useState } from "react";
import { useFormat } from "@/components/pharmacy-context";
import { Badge } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/form";
import { LEGAL_CLASSES, REGULATORY_FLAGS, type LegalClass } from "@/db/schema";
import { useT } from "@/i18n/client";
import { addDays } from "@/lib/dates";
import { FLAG_LABEL, LEGAL_CLASS_LABEL, LEGAL_CLASS_TONE } from "@/lib/legal-class-labels";
import type { ClassHistoryRow, ProductFlags } from "@/lib/legal-class";

/** What the product form needs to show a product's legal class. */
export type LegalClassInfo = {
  history: ClassHistoryRow[];
  flags: ProductFlags;
  /** Linked to a TMT product, so flags can be worked out from its ingredients. */
  hasTmt: boolean;
};

const NO_FLAGS: ProductFlags = { flags: [], automatic: {}, overrides: {} };

/**
 * The legal class, regulatory flags and class history inside the product
 * form. An admin can change them; everyone else sees them read-only.
 */
export function LegalClassFields({
  info,
  canEdit,
  today,
  errors,
}: {
  /** Null for a new product. */
  info: LegalClassInfo | null;
  canEdit: boolean;
  /** Today in the pharmacy's time zone, the default start of a new class. */
  today: string;
  errors: Record<string, string>;
}) {
  const t = useT();
  const f = useFormat();
  const history = info?.history ?? [];
  const flags = info?.flags ?? NO_FLAGS;
  // The open history row is the newest: the class the product has, or is heading for.
  const latest: LegalClass = history[0]?.legalClass ?? "unclassified";
  const [selected, setSelected] = useState<LegalClass>(latest);
  const changing = selected !== latest;

  return (
    <fieldset className="grid gap-4 rounded-lg border border-border p-4 sm:col-span-2 sm:grid-cols-2">
      <legend className="px-1 text-sm font-medium">{t("legalClass.section")}</legend>

      {canEdit ? (
        <Field
          label={t("legalClass.field")}
          htmlFor="legalClass"
          error={errors.legalClass}
          hint={t("legalClass.fieldHint")}
          required
          className="sm:col-span-2"
        >
          <Select
            id="legalClass"
            name="legalClass"
            value={selected}
            onChange={(event) => setSelected(event.target.value as LegalClass)}
          >
            {LEGAL_CLASSES.map((value) => (
              <option key={value} value={value}>
                {t(LEGAL_CLASS_LABEL[value])}
              </option>
            ))}
          </Select>
        </Field>
      ) : (
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
          <Badge tone={LEGAL_CLASS_TONE[latest]}>{t(LEGAL_CLASS_LABEL[latest])}</Badge>
          <span className="text-xs text-muted-foreground">{t("legalClass.adminOnly")}</span>
        </div>
      )}

      {canEdit && changing && (
        <>
          <Field
            label={t("legalClass.validFrom")}
            htmlFor="legalClassFrom"
            error={errors.legalClassFrom}
            hint={t("legalClass.validFromHint")}
            required
          >
            <Input
              id="legalClassFrom"
              name="legalClassFrom"
              type="date"
              defaultValue={today}
              min={history[0]?.validFrom}
              required
            />
          </Field>
          <Field label={t("legalClass.note")} htmlFor="legalClassNote" error={errors.legalClassNote}>
            <Input id="legalClassNote" name="legalClassNote" placeholder={t("legalClass.notePlaceholder")} />
          </Field>
        </>
      )}

      <div className="sm:col-span-2">
        <p className="text-sm font-medium">{t("legalClass.flags")}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {info && !info.hasTmt ? t("legalClass.flagsNoTmt") : t("legalClass.flagsHint")}
        </p>
        {canEdit ? (
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {REGULATORY_FLAGS.map((flag) => {
              const auto = flags.automatic[flag];
              return (
                <Field key={flag} label={t(FLAG_LABEL[flag])} htmlFor={`flag_${flag}`} error={errors[`flag_${flag}`]}>
                  <Select id={`flag_${flag}`} name={`flag_${flag}`} defaultValue={flags.overrides[flag] ?? "auto"}>
                    <option value="auto">
                      {auto ? t("legalClass.flagAutoOn") : t("legalClass.flagAutoOff")}
                    </option>
                    <option value="add">{t("legalClass.flagAdd")}</option>
                    <option value="remove">{t("legalClass.flagRemove")}</option>
                  </Select>
                  {auto && (
                    <span className="text-xs text-muted-foreground">
                      {t("legalClass.flagFromIngredient", { ingredient: auto })}
                    </span>
                  )}
                </Field>
              );
            })}
          </div>
        ) : (
          <div className="mt-2 flex flex-wrap gap-1">
            {flags.flags.length === 0 ? (
              <span className="text-sm text-muted-foreground">—</span>
            ) : (
              flags.flags.map((flag) => (
                <Badge
                  key={flag}
                  tone="info"
                  title={
                    flags.overrides[flag]
                      ? t("legalClass.flagOverridden")
                      : t("legalClass.flagFromIngredient", { ingredient: flags.automatic[flag] ?? "" })
                  }
                >
                  {t(FLAG_LABEL[flag])}
                </Badge>
              ))
            )}
          </div>
        )}
      </div>

      {info && (
        <div className="sm:col-span-2">
          <p className="text-sm font-medium">{t("legalClass.history")}</p>
          {history.length === 0 ? (
            <p className="mt-1 text-xs text-muted-foreground">{t("legalClass.historyEmpty")}</p>
          ) : (
            <ul className="mt-1 divide-y divide-border text-sm">
              {history.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5">
                  <Badge tone={LEGAL_CLASS_TONE[row.legalClass]}>{t(LEGAL_CLASS_LABEL[row.legalClass])}</Badge>
                  <span className="tabular-nums">{t("legalClass.historyFrom", { date: f.day(row.validFrom) })}</span>
                  <HistoryStatus row={row} today={today} />
                  <span className="text-xs text-muted-foreground">
                    {[row.setByName && t("legalClass.historyBy", { name: row.setByName }), row.note]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </fieldset>
  );
}

/** Whether a history row is in effect, scheduled, ended or was replaced on its first day. */
function HistoryStatus({ row, today }: { row: ClassHistoryRow; today: string }) {
  const t = useT();
  const f = useFormat();
  if (row.validTo !== null && row.validTo <= row.validFrom) {
    return <span className="text-xs text-muted-foreground">{t("legalClass.historyReplaced")}</span>;
  }
  if (row.validFrom > today) return <Badge tone="info">{t("legalClass.historyScheduled")}</Badge>;
  if (row.validTo === null || row.validTo > today) {
    return <Badge tone="success">{t("legalClass.historyCurrent")}</Badge>;
  }
  // valid_to is the first day of the next class; the last day of this one is the day before.
  return (
    <span className="text-xs text-muted-foreground tabular-nums">
      {t("legalClass.historyEnded", { date: f.day(addDays(row.validTo, -1)) })}
    </span>
  );
}
