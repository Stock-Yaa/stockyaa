"use client";

import { Button } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/form";
import { useFormAction } from "@/components/ui/use-form-action";
import { useT } from "@/i18n/client";
import { updateLiquidDosageForms } from "./actions";

/** The dosage form words that count as liquid, one per line. */
export function LiquidFormsForm({ words }: { words: string[] }) {
  const t = useT();
  const { onSubmit, onChange, pending, errors } = useFormAction(updateLiquidDosageForms);
  return (
    <form onSubmit={onSubmit} onChange={onChange} className="grid max-w-xl gap-4">
      <Field
        label={t("legalClass.liquidForms")}
        htmlFor="liquidDosageForms"
        error={errors.liquidDosageForms}
        hint={t("legalClass.liquidFormsHint")}
        required
      >
        <Textarea id="liquidDosageForms" name="liquidDosageForms" rows={8} defaultValue={words.join("\n")} />
      </Field>
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? t("common.saving") : t("common.save")}
        </Button>
      </div>
    </form>
  );
}
