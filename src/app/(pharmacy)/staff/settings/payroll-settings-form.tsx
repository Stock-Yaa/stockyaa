"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/form";
import { useFormAction } from "@/components/ui/use-form-action";
import { useT } from "@/i18n/client";
import type { MessageKey } from "@/i18n/messages";
import { DEFAULT_PAYROLL_RULES, type PayrollRules } from "@/lib/payroll-rules";
import { savePayrollSettings } from "./actions";

type NumberKey = {
  [K in keyof PayrollRules]: PayrollRules[K] extends number ? K : never;
}[keyof PayrollRules];

/** A number setting: label, unit hint and step. */
type NumberField = { name: NumberKey; label: MessageKey; hint?: MessageKey; step: string; suffix?: MessageKey };

const WORK: NumberField[] = [
  { name: "normalHoursDay", label: "staffSettings.normalHoursDay", step: "0.5", suffix: "staffSettings.hours" },
  { name: "normalHoursWeek", label: "staffSettings.normalHoursWeek", step: "0.5", suffix: "staffSettings.hours" },
  { name: "breakAfterHours", label: "staffSettings.breakAfterHours", step: "0.5", suffix: "staffSettings.hours" },
  {
    name: "breakMinutes",
    label: "staffSettings.breakMinutes",
    hint: "staffSettings.breakMinutesHint",
    step: "1",
    suffix: "staffSettings.minutes",
  },
  {
    name: "hourlyRateDays",
    label: "staffSettings.hourlyRateDays",
    hint: "staffSettings.hourlyRateDaysHint",
    step: "1",
    suffix: "staffSettings.days",
  },
  {
    name: "graceMinutes",
    label: "staffSettings.graceMinutes",
    hint: "staffSettings.graceMinutesHint",
    step: "1",
    suffix: "staffSettings.minutes",
  },
];

const OT: NumberField[] = [
  { name: "otRate", label: "staffSettings.otRate", step: "0.05", suffix: "staffSettings.times" },
  {
    name: "holidayRateMonthly",
    label: "staffSettings.holidayRateMonthly",
    hint: "staffSettings.holidayRateMonthlyHint",
    step: "0.05",
    suffix: "staffSettings.times",
  },
  {
    name: "holidayRateHourly",
    label: "staffSettings.holidayRateHourly",
    step: "0.05",
    suffix: "staffSettings.times",
  },
  { name: "holidayOtRate", label: "staffSettings.holidayOtRate", step: "0.05", suffix: "staffSettings.times" },
  {
    name: "otCapWeek",
    label: "staffSettings.otCapWeek",
    hint: "staffSettings.otCapWeekHint",
    step: "0.5",
    suffix: "staffSettings.hours",
  },
];

const SSO: NumberField[] = [
  { name: "ssoEmployeePct", label: "staffSettings.ssoEmployeePct", step: "0.01", suffix: "staffSettings.percent" },
  { name: "ssoEmployerPct", label: "staffSettings.ssoEmployerPct", step: "0.01", suffix: "staffSettings.percent" },
  { name: "ssoCeiling", label: "staffSettings.ssoCeiling", hint: "staffSettings.ssoCeilingHint", step: "0.01" },
  { name: "ssoFloor", label: "staffSettings.ssoFloor", hint: "staffSettings.ssoFloorHint", step: "0.01" },
];

export function PayrollSettingsForm({ rules, canEdit }: { rules: PayrollRules; canEdit: boolean }) {
  const t = useT();
  const { onSubmit, onChange, pending, errors } = useFormAction(savePayrollSettings);

  const numbers = (fields: NumberField[]) => (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {fields.map((field) => (
        <Field
          key={field.name}
          label={t(field.label)}
          htmlFor={field.name}
          error={errors[field.name]}
          hint={
            [
              field.hint ? t(field.hint) : null,
              t("staffSettings.defaultIs", { value: String(DEFAULT_PAYROLL_RULES[field.name]) }),
            ]
              .filter(Boolean)
              .join(" ")
          }
          required
        >
          <div className="flex items-center gap-2">
            <Input
              id={field.name}
              name={field.name}
              type="number"
              inputMode="decimal"
              step={field.step}
              min={0}
              defaultValue={rules[field.name]}
              disabled={!canEdit}
              required
            />
            {field.suffix && <span className="shrink-0 text-sm text-muted-foreground">{t(field.suffix)}</span>}
          </div>
        </Field>
      ))}
    </div>
  );

  const section = (title: MessageKey, hint: MessageKey | null, body: React.ReactNode) => (
    <Card className="grid gap-4 p-5">
      <div>
        <h2 className="font-semibold">{t(title)}</h2>
        {hint && <p className="mt-0.5 text-sm text-muted-foreground">{t(hint)}</p>}
      </div>
      {body}
    </Card>
  );

  return (
    <form onSubmit={onSubmit} onChange={onChange} className="grid gap-4">
      {section("staffSettings.sectionWork", null, numbers(WORK))}
      {section("staffSettings.sectionOt", "staffSettings.sectionOtHint", numbers(OT))}
      {section(
        "staffSettings.sectionDayOff",
        "staffSettings.sectionDayOffHint",
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label={t("staffSettings.dayOffCount")} htmlFor="dayOffCount" error={errors.dayOffCount} required>
            <Input
              id="dayOffCount"
              name="dayOffCount"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              defaultValue={rules.dayOffCount}
              disabled={!canEdit}
              required
            />
          </Field>
          <Field label={t("staffSettings.dayOffPeriod")} htmlFor="dayOffPeriod" error={errors.dayOffPeriod}>
            <Select id="dayOffPeriod" name="dayOffPeriod" defaultValue={rules.dayOffPeriod} disabled={!canEdit}>
              <option value="week">{t("staffSettings.perWeek")}</option>
              <option value="month">{t("staffSettings.perMonth")}</option>
            </Select>
          </Field>
        </div>,
      )}
      {section(
        "staffSettings.sectionSso",
        "staffSettings.sectionSsoHint",
        <>
          {numbers(SSO)}
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">{t("staffSettings.ssoBase")}</legend>
            <p className="text-xs text-muted-foreground">{t("staffSettings.ssoBaseHint")}</p>
            {(
              [
                ["ssoIncludeOt", "staffSettings.ssoIncludeOt"],
                ["ssoIncludeHoliday", "staffSettings.ssoIncludeHoliday"],
                ["ssoIncludeCommission", "staffSettings.ssoIncludeCommission"],
              ] as const
            ).map(([name, label]) => (
              <label key={name} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name={name}
                  defaultChecked={rules[name]}
                  disabled={!canEdit}
                  className="size-4 accent-primary"
                />
                {t(label)}
              </label>
            ))}
          </fieldset>
        </>,
      )}
      {section(
        "staffSettings.sectionPartial",
        "staffSettings.sectionPartialHint",
        <fieldset className="grid gap-2">
          {(
            [
              ["calendar", "staffSettings.dailyCalendar", "staffSettings.dailyCalendarHint"],
              ["thirty", "staffSettings.dailyThirty", "staffSettings.dailyThirtyHint"],
            ] as const
          ).map(([value, label, hint]) => (
            <label key={value} className="flex items-start gap-2 rounded-lg border border-border p-3 text-sm">
              <input
                type="radio"
                name="dailyRateMethod"
                value={value}
                defaultChecked={rules.dailyRateMethod === value}
                disabled={!canEdit}
                className="mt-0.5 size-4 accent-primary"
              />
              <span>
                <span className="font-medium">{t(label)}</span>
                <span className="block text-xs text-muted-foreground">{t(hint)}</span>
              </span>
            </label>
          ))}
        </fieldset>,
      )}
      {canEdit && (
        <div className="flex justify-end">
          <Button type="submit" disabled={pending}>
            {pending ? t("common.saving") : t("common.save")}
          </Button>
        </div>
      )}
    </form>
  );
}
