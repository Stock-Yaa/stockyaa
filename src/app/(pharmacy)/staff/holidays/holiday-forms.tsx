"use client";

import { Copy, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Field, Input } from "@/components/ui/form";
import { useFormAction } from "@/components/ui/use-form-action";
import { useT } from "@/i18n/client";
import { addHoliday, copyHolidayYear, deleteHoliday } from "./actions";

export function HolidayForm({ year }: { year: string }) {
  const t = useT();
  const [round, setRound] = useState(0);
  const { onSubmit, pending, errors } = useFormAction(addHoliday, { onSuccess: () => setRound((r) => r + 1) });
  return (
    <form key={round} onSubmit={onSubmit} className="grid items-end gap-3 sm:grid-cols-[11rem_1fr_auto]">
      <Field label={t("roster.holidayDate")} htmlFor="holiday-day" error={errors.day} required>
        <Input id="holiday-day" name="day" type="date" min={`${year}-01-01`} max={`${year}-12-31`} required />
      </Field>
      <Field label={t("roster.holidayName")} htmlFor="holiday-name" error={errors.name} required>
        <Input id="holiday-name" name="name" maxLength={100} required />
      </Field>
      <Button type="submit" disabled={pending}>
        <Plus />
        {t("roster.addHoliday")}
      </Button>
    </form>
  );
}

export function DeleteHolidayButton({ id }: { id: string }) {
  const t = useT();
  return (
    <ConfirmButton variant="ghost" size="icon" aria-label={t("common.delete")} action={() => deleteHoliday(id)}>
      <Trash2 />
    </ConfirmButton>
  );
}

/** Copies `from`'s holidays into the next year, after a reminder about the lunar holidays. */
export function CopyYearButton({ from }: { from: number }) {
  const t = useT();
  return (
    <ConfirmButton
      variant="outline"
      action={() => copyHolidayYear(from)}
      title={t("roster.copyYear", { year: from })}
      body={t("roster.copyYearBody", { year: from, next: from + 1 })}
      confirmLabel={t("roster.copyYear", { year: from })}
    >
      <Copy />
      {t("roster.copyYear", { year: from })}
    </ConfirmButton>
  );
}
