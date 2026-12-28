"use client";

import { Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { usePharmacy } from "@/components/pharmacy-context";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Field, Input } from "@/components/ui/form";
import { useFormAction } from "@/components/ui/use-form-action";
import { useT } from "@/i18n/client";
import type { ActionState } from "@/lib/action";
import { WEEKDAY_LABEL } from "@/lib/staff-labels";
import {
  saveOpeningHours,
  saveScheduleSettings,
  saveSpecialDate,
  saveStaffingRule,
  saveTemplate,
  setRequirePharmacist,
} from "./actions";

// Monday first, as the roster shows the week.
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

export type WeekHours = Record<number, { opensAt: string | null; closesAt: string | null } | undefined>;

export function OpeningHoursForm({ hours }: { hours: WeekHours }) {
  const t = useT();
  const [closed, setClosed] = useState<Record<number, boolean>>(() =>
    Object.fromEntries(WEEK_ORDER.map((d) => [d, hours[d] ? !hours[d]!.opensAt : false])),
  );
  const { onSubmit, pending, errors } = useFormAction(saveOpeningHours);
  return (
    <form onSubmit={onSubmit} className="grid gap-2">
      {WEEK_ORDER.map((d) => (
        <div key={d} className="grid grid-cols-2 items-center gap-x-3 gap-y-1.5 py-1 sm:grid-cols-[7rem_1fr_1fr_auto] sm:py-0" data-hours-day={d}>
          <span className="order-1 text-sm font-medium">{t(WEEKDAY_LABEL[d])}</span>
          <Input
            name={`opens_${d}`}
            type="time"
            aria-label={`${t("roster.opens")} ${t(WEEKDAY_LABEL[d])}`}
            defaultValue={hours[d]?.opensAt ?? "09:00"}
            disabled={closed[d]}
            className="order-3 sm:order-2"
          />
          <Input
            name={`closes_${d}`}
            type="time"
            aria-label={`${t("roster.closes")} ${t(WEEKDAY_LABEL[d])}`}
            defaultValue={hours[d]?.closesAt ?? "21:00"}
            disabled={closed[d]}
            className="order-4 sm:order-3"
          />
          <label className="order-2 flex items-center gap-2 text-sm sm:order-4">
            <input
              type="checkbox"
              name={`closed_${d}`}
              className="size-4 accent-primary"
              checked={closed[d]}
              onChange={(e) => setClosed((c) => ({ ...c, [d]: e.target.checked }))}
            />
            {t("roster.closedDay")}
          </label>
          {errors[`opens_${d}`] && <p className="order-last col-span-full text-sm text-destructive">{errors[`opens_${d}`]}</p>}
        </div>
      ))}
      <div className="mt-2">
        <Button type="submit" disabled={pending}>
          {t("common.save")}
        </Button>
      </div>
    </form>
  );
}

export function ScheduleSettingsForm({
  daysOff,
  maxRun,
  breakMinutes,
  normalHours,
}: {
  daysOff: number;
  maxRun: number;
  breakMinutes: number;
  normalHours: number;
}) {
  const t = useT();
  const { onSubmit, onChange, pending, errors } = useFormAction(saveScheduleSettings);
  return (
    <form onSubmit={onSubmit} onChange={onChange} className="grid items-start gap-4 sm:grid-cols-3">
      <Field
        label={t("schedule.settingsDaysOff")}
        hint={t("schedule.settingsDaysOffHint")}
        htmlFor="schedule-days-off"
        error={errors.scheduleDaysOff}
      >
        <Input id="schedule-days-off" name="scheduleDaysOff" type="number" min={4} max={15} defaultValue={daysOff} required />
      </Field>
      <Field label={t("schedule.settingsMaxRun")} htmlFor="schedule-max-run" error={errors.scheduleMaxRun}>
        <Input id="schedule-max-run" name="scheduleMaxRun" type="number" min={1} max={6} defaultValue={maxRun} required />
      </Field>
      <Field
        label={t("schedule.settingsBreak")}
        hint={t("schedule.settingsBreakHint", { hours: normalHours })}
        htmlFor="schedule-break"
        error={errors.scheduleBreakMinutes}
      >
        <Input id="schedule-break" name="scheduleBreakMinutes" type="number" min={0} max={240} step={5} defaultValue={breakMinutes} required />
      </Field>
      <div>
        <Button type="submit" disabled={pending}>
          {t("common.save")}
        </Button>
      </div>
    </form>
  );
}

export function SpecialDateForm() {
  const t = useT();
  const [round, setRound] = useState(0);
  const [closed, setClosed] = useState(false);
  const { onSubmit, pending, errors } = useFormAction(saveSpecialDate, {
    onSuccess: () => {
      setRound((r) => r + 1);
      setClosed(false);
    },
  });
  return (
    <form key={round} onSubmit={onSubmit} className="grid items-end gap-3 sm:grid-cols-[10rem_7rem_7rem_auto_1fr_auto]">
      <Field label={t("roster.day")} htmlFor="special-day" error={errors.day} required>
        <Input id="special-day" name="day" type="date" required />
      </Field>
      <Field label={t("roster.opens")} htmlFor="special-opens" error={errors.opensAt}>
        <Input id="special-opens" name="opensAt" type="time" defaultValue="09:00" disabled={closed} />
      </Field>
      <Field label={t("roster.closes")} htmlFor="special-closes">
        <Input id="special-closes" name="closesAt" type="time" defaultValue="17:00" disabled={closed} />
      </Field>
      <label className="flex h-10 items-center gap-2 text-sm">
        <input type="checkbox" name="closed" className="size-4 accent-primary" checked={closed} onChange={(e) => setClosed(e.target.checked)} />
        {t("roster.closedDay")}
      </label>
      <Field label={t("roster.note")} htmlFor="special-note">
        <Input id="special-note" name="note" maxLength={200} />
      </Field>
      <Button type="submit" variant="outline" disabled={pending}>
        <Plus />
        {t("roster.addSpecialDate")}
      </Button>
    </form>
  );
}

/** `breakMinutes`: payroll's unpaid break, which a new template starts with. */
export function TemplateForm({ breakMinutes }: { breakMinutes: number }) {
  const t = useT();
  const [round, setRound] = useState(0);
  const { onSubmit, pending, errors } = useFormAction(saveTemplate, { onSuccess: () => setRound((r) => r + 1) });
  return (
    <form key={round} onSubmit={onSubmit} className="grid items-end gap-3 sm:grid-cols-[1fr_7rem_7rem_7rem_auto]">
      <Field label={t("roster.templateName")} htmlFor="template-name" error={errors.name} required>
        <Input id="template-name" name="name" maxLength={60} placeholder="Morning" required />
      </Field>
      <Field label={t("roster.startsAt")} htmlFor="template-start" error={errors.startsAt}>
        <Input id="template-start" name="startsAt" type="time" defaultValue="09:00" required />
      </Field>
      <Field label={t("roster.endsAt")} htmlFor="template-end" error={errors.endsAt}>
        <Input id="template-end" name="endsAt" type="time" defaultValue="18:00" required />
      </Field>
      <Field label={t("roster.breakMinutes")} htmlFor="template-break" error={errors.breakMinutes}>
        <Input id="template-break" name="breakMinutes" type="number" min={0} step={5} defaultValue={breakMinutes} />
      </Field>
      <Button type="submit" variant="outline" disabled={pending}>
        <Plus />
        {t("roster.addTemplate")}
      </Button>
    </form>
  );
}

export function StaffingRuleForm() {
  const t = useT();
  const [round, setRound] = useState(0);
  const { onSubmit, pending, errors } = useFormAction(saveStaffingRule, { onSuccess: () => setRound((r) => r + 1) });
  return (
    <form key={round} onSubmit={onSubmit} className="grid gap-3">
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">{t("roster.weekdays")}</legend>
        <div className="flex flex-wrap gap-3">
          {WEEK_ORDER.map((d) => (
            <label key={d} className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" name="weekdays" value={d} defaultChecked className="size-4 accent-primary" />
              {t(WEEKDAY_LABEL[d])}
            </label>
          ))}
        </div>
        {errors.weekdays && <p className="mt-1 text-sm text-destructive">{errors.weekdays}</p>}
      </fieldset>
      <div className="grid items-end gap-3 sm:grid-cols-4 lg:grid-cols-7">
        <Field label={t("roster.slotStart")} htmlFor="rule-start" error={errors.slotStart}>
          <Input id="rule-start" name="slotStart" type="time" defaultValue="09:00" required />
        </Field>
        <Field label={t("roster.slotEnd")} htmlFor="rule-end">
          <Input id="rule-end" name="slotEnd" type="time" defaultValue="21:00" required />
        </Field>
        <Field label={t("roster.minPeople")} htmlFor="rule-min" error={errors.minPeople}>
          <Input id="rule-min" name="minPeople" type="number" min={1} defaultValue={1} />
        </Field>
        <Field label={t("roster.maxPeople")} htmlFor="rule-max" error={errors.maxPeople} hint={t("roster.maxPeopleHint")}>
          <Input id="rule-max" name="maxPeople" type="number" min={1} />
        </Field>
        <Field label={t("roster.needPharmacists")} htmlFor="rule-pharmacists" error={errors.pharmacists}>
          <Input id="rule-pharmacists" name="pharmacists" type="number" min={0} defaultValue={1} />
        </Field>
        <Field label={t("roster.needAssistants")} htmlFor="rule-assistants" error={errors.assistants}>
          <Input id="rule-assistants" name="assistants" type="number" min={0} defaultValue={0} />
        </Field>
        <Field label={t("roster.needCashiers")} htmlFor="rule-cashiers" error={errors.cashiers}>
          <Input id="rule-cashiers" name="cashiers" type="number" min={0} defaultValue={0} />
        </Field>
      </div>
      <div>
        <Button type="submit" variant="outline" disabled={pending}>
          <Plus />
          {t("roster.addRule")}
        </Button>
      </div>
    </form>
  );
}

/** A trash icon that removes a row after confirming. */
export function DeleteRowButton({ action }: { action: () => Promise<ActionState> }) {
  const t = useT();
  return (
    <ConfirmButton variant="ghost" size="icon" aria-label={t("common.delete")} action={action}>
      <Trash2 />
    </ConfirmButton>
  );
}

/** The pharmacist rule: switching it off asks first, with the legal warning. */
export function PharmacistRuleToggle({ on }: { on: boolean }) {
  const t = useT();
  const router = useRouter();
  const { branch } = usePharmacy();
  const [pending, startTransition] = useTransition();
  if (on) {
    return (
      <ConfirmButton
        variant="outline"
        action={() => setRequirePharmacist(branch.id, false)}
        title={t("roster.pharmacistRuleWarnTitle")}
        body={t("roster.pharmacistRuleWarnBody")}
        confirmLabel={t("roster.pharmacistRuleSwitchOff")}
      >
        {t("roster.pharmacistRuleSwitchOff")}
      </ConfirmButton>
    );
  }
  return (
    <Button
      variant="outline"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await setRequirePharmacist(branch.id, true);
          if (result?.ok) {
            toast.success(result.message);
            router.refresh();
          } else toast.error(result?.message ?? t("common.somethingWrong"));
        })
      }
    >
      {t("roster.pharmacistRuleSwitchOn")}
    </Button>
  );
}
