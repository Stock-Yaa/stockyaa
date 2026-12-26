"use client";

import { TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useFormat } from "@/components/pharmacy-context";
import { Field, Input, Select } from "@/components/ui/form";
import { OT_MODES, PAY_TYPES, type OtMode, type PayType } from "@/db/schema";
import { useT } from "@/i18n/client";
import { minimumOt, type OtRow, type RateRules } from "@/lib/roster";
import { OT_LABEL, PAY_LABEL } from "@/lib/staff-labels";

export type PayFieldValues = {
  startDate: string;
  payType: PayType;
  payAmount: number | null;
  rates: { payType: PayType; amount: number; effectiveFrom: string }[];
  /** How overtime is paid today. */
  otMode: OtMode;
  otRate: number | null;
  otHolidayRate: number | null;
  /** Every change of the overtime rate, newest first. */
  otRates: OtRow[];
};

/** Pay and overtime rate of a staff member, each from a date on. Mounted afresh whenever the form opens. */
export function PayFields({
  values,
  today,
  rules,
  errors,
}: {
  values: PayFieldValues;
  today: string;
  rules: RateRules;
  errors: Record<string, string>;
}) {
  const t = useT();
  const f = useFormat();
  const hasRates = values.rates.length > 0;
  const [payType, setPayType] = useState(values.payType);
  const [amount, setAmount] = useState(String(values.payAmount ?? ""));
  const [payFrom, setPayFrom] = useState(hasRates ? today : "");
  const [otMode, setOtMode] = useState(values.otMode);
  const [otRate, setOtRate] = useState(String(values.otRate ?? ""));
  const [otHolidayRate, setOtHolidayRate] = useState(String(values.otHolidayRate ?? ""));
  const [otFrom, setOtFrom] = useState(values.startDate ? today : "");

  // The legal minimum on the day the overtime rate starts, with the pay as typed above.
  const typed = amount.trim() === "" ? null : { payType, amount: Number(amount), from: payFrom };
  const pay = [
    ...values.rates.filter((r) => !typed || r.effectiveFrom !== payFrom).map((r) => ({ ...r, from: r.effectiveFrom })),
    ...(typed ? [typed] : []),
  ];
  const minimum = minimumOt(pay, otFrom || values.startDate || today, rules);
  const below = (value: string, least: number | undefined) =>
    otMode === "fixed" && value.trim() !== "" && least !== undefined && Number(value) < least;
  const x = { x: f.number(rules.otRate) };

  return (
    <>
      <fieldset className="grid gap-4">
        <legend className="mb-1 text-sm font-semibold">{t("staff.sectionPay")}</legend>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t("staff.payType")} htmlFor="staff-paytype" error={errors.payType} required>
            <Select id="staff-paytype" name="payType" value={payType} onChange={(e) => setPayType(e.target.value as PayType)}>
              {PAY_TYPES.map((p) => (
                <option key={p} value={p}>
                  {t(PAY_LABEL[p])}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("staff.payAmount")} htmlFor="staff-amount" error={errors.payAmount} hint={t("staff.payAmountHint")}>
            <Input
              id="staff-amount"
              name="payAmount"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          <Field
            label={t("staff.payFrom")}
            htmlFor="staff-payfrom"
            error={errors.payFrom}
            hint={hasRates ? t("staff.payFromHint") : t("staff.payFromFirstHint")}
          >
            <Input id="staff-payfrom" name="payFrom" type="date" value={payFrom} onChange={(e) => setPayFrom(e.target.value)} />
          </Field>
        </div>
        {hasRates && (
          <ul className="grid gap-0.5 text-xs text-muted-foreground">
            {values.rates.map((r) => (
              <li key={r.effectiveFrom}>
                {t("staff.rateLine", {
                  from: f.day(r.effectiveFrom),
                  amount: f.money(r.amount),
                  type: t(PAY_LABEL[r.payType]),
                })}
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      <fieldset className="grid gap-4">
        <legend className="mb-1 text-sm font-semibold">{t("staff.sectionOt")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("staff.otMode")} htmlFor="staff-otmode" error={errors.otMode} required>
            <Select id="staff-otmode" name="otMode" value={otMode} onChange={(e) => setOtMode(e.target.value as OtMode)}>
              {OT_MODES.map((m) => (
                <option key={m} value={m}>
                  {t(OT_LABEL[m], x)}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={t("staff.otFrom")}
            htmlFor="staff-otfrom"
            error={errors.otFrom}
            hint={values.startDate ? t("staff.otFromHint") : t("staff.payFromFirstHint")}
          >
            <Input id="staff-otfrom" name="otFrom" type="date" value={otFrom} onChange={(e) => setOtFrom(e.target.value)} />
          </Field>
          {otMode === "fixed" && (
            <>
              <div>
                <Field label={t("staff.otRate")} htmlFor="staff-otrate" error={errors.otRate} required>
                  <Input
                    id="staff-otrate"
                    name="otRate"
                    type="number"
                    inputMode="decimal"
                    min={0.01}
                    step="0.01"
                    value={otRate}
                    onChange={(e) => setOtRate(e.target.value)}
                    required
                  />
                </Field>
                {below(otRate, minimum?.workday) && <BelowMinimum amount={f.number(minimum!.workday)} />}
              </div>
              <div>
                <Field
                  label={t("staff.otHolidayRate")}
                  htmlFor="staff-otholiday"
                  error={errors.otHolidayRate}
                  hint={t("staff.otHolidayHint", { x: f.number(rules.holidayOtRate) })}
                >
                  <Input
                    id="staff-otholiday"
                    name="otHolidayRate"
                    type="number"
                    inputMode="decimal"
                    min={0.01}
                    step="0.01"
                    value={otHolidayRate}
                    onChange={(e) => setOtHolidayRate(e.target.value)}
                  />
                </Field>
                {below(otHolidayRate, minimum?.holiday) && <BelowMinimum amount={f.number(minimum!.holiday)} />}
              </div>
            </>
          )}
        </div>
        {values.otRates.length > 0 && (
          <ul className="grid gap-0.5 text-xs text-muted-foreground" data-ot-history>
            {values.otRates.map((r) => (
              <li key={r.from}>
                {r.mode === "multiplier"
                  ? t("staff.otLineDefault", { from: f.day(r.from), type: t("staff.otMultiplier", x) })
                  : t(r.holidayRate === null ? "staff.otLineFixed" : "staff.otLineFixedHoliday", {
                      from: f.day(r.from),
                      rate: f.money(r.rate),
                      holiday: f.money(r.holidayRate),
                    })}
              </li>
            ))}
          </ul>
        )}
      </fieldset>
    </>
  );
}

function BelowMinimum({ amount }: { amount: string }) {
  const t = useT();
  return (
    <p role="status" className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-warning" data-ot-warning>
      <TriangleAlert className="mt-px size-3.5 shrink-0" />
      {t("staff.otBelowMinimum", { amount })}
    </p>
  );
}
