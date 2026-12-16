"use client";

import { Pencil, UserPlus } from "lucide-react";
import { useState } from "react";
import { useFormat } from "@/components/pharmacy-context";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { useFormAction } from "@/components/ui/use-form-action";
import { PAY_TYPES, STAFF_POSITIONS, WHT_TYPES, type PayType, type WhtType } from "@/db/schema";
import { useT } from "@/i18n/client";
import { PAY_LABEL, POSITION_LABEL, WEEKDAY_LABEL, WHT_LABEL } from "@/lib/staff-labels";
import { saveStaffProfile } from "./actions";

export type StaffFormValues = {
  /** "u:<user id>", "p:<profile id>" or "new". */
  person: string;
  name: string;
  /** True for a user (name and branch come from Users). */
  hasLogin: boolean;
  branchId: string | null;
  positions: string[];
  weeklyDayOff: number | null;
  startDate: string;
  endDate: string;
  /** The latest period has ended: offer a new one. */
  ended: boolean;
  periods: { startDate: string; endDate: string | null }[];
  payType: PayType;
  payAmount: number | null;
  rates: { payType: PayType; amount: number; effectiveFrom: string }[];
  inSso: boolean;
  nationalId: string;
  whtType: WhtType;
  whtValue: number | null;
  bankName: string;
  bankAccount: string;
  hasPin: boolean;
};

/** Pencil (or "Add person without login") opening the staff profile form. Admins only. */
export function StaffFormButton({
  values,
  branches,
  today,
}: {
  values: StaffFormValues;
  branches: { id: string; name: string }[];
  today: string;
}) {
  const t = useT();
  const f = useFormat();
  const [open, setOpen] = useState(false);
  const [newPeriod, setNewPeriod] = useState(false);
  const [whtType, setWhtType] = useState<WhtType>(values.whtType);
  const { onSubmit, onChange, pending, errors } = useFormAction(saveStaffProfile, { onSuccess: () => setOpen(false) });
  const isNew = values.person === "new";
  const title = isNew ? t("staff.addTitle") : t("staff.editTitle", { name: values.name });
  const hasRates = values.rates.length > 0;

  return (
    <>
      {isNew ? (
        <Button onClick={() => setOpen(true)}>
          <UserPlus />
          {t("staff.addNoLogin")}
        </Button>
      ) : (
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("staff.edit")}
          title={t("staff.edit")}
          onClick={() => {
            setNewPeriod(false);
            setWhtType(values.whtType);
            setOpen(true);
          }}
        >
          <Pencil />
        </Button>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={title} size="lg">
        <form onSubmit={onSubmit} onChange={onChange} className="grid gap-5">
          <input type="hidden" name="person" value={values.person} />

          <fieldset className="grid gap-4">
            <legend className="mb-1 text-sm font-semibold">{t("staff.sectionJob")}</legend>
            {values.hasLogin ? (
              <p className="text-sm text-muted-foreground">{t("staff.loginHint")}</p>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("staff.name")} htmlFor="staff-name" error={errors.name} required>
                  <Input id="staff-name" name="name" defaultValue={values.name} maxLength={120} required />
                </Field>
                <Field label={t("staff.branch")} htmlFor="staff-branch" error={errors.branchId}>
                  <Select id="staff-branch" name="branchId" defaultValue={values.branchId ?? ""}>
                    <option value="">{t("staff.anyBranch")}</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
            )}
            <div>
              <p className="mb-1.5 text-sm font-medium">{t("staff.positions")}</p>
              <div className="flex flex-wrap gap-3">
                {STAFF_POSITIONS.map((p) => (
                  <label key={p} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="positions"
                      value={p}
                      defaultChecked={values.positions.includes(p)}
                      className="size-4 accent-primary"
                    />
                    {t(POSITION_LABEL[p])}
                  </label>
                ))}
              </div>
            </div>
            <Field label={t("staff.weeklyDayOff")} htmlFor="staff-dayoff" error={errors.weeklyDayOff}>
              <Select id="staff-dayoff" name="weeklyDayOff" defaultValue={values.weeklyDayOff ?? ""}>
                <option value="">{t("staff.noDayOff")}</option>
                {WEEKDAY_LABEL.map((key, i) => (
                  <option key={key} value={i}>
                    {t(key)}
                  </option>
                ))}
              </Select>
            </Field>
            {!values.hasLogin && (
              <Field
                label={values.hasPin ? t("staff.changePin") : t("staff.setPin")}
                htmlFor="staff-pin"
                error={errors.pin}
                hint={t("staff.pinHint")}
              >
                <Input
                  id="staff-pin"
                  name="pin"
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  maxLength={6}
                  pattern="\d{4,6}"
                />
              </Field>
            )}
          </fieldset>

          <fieldset className="grid gap-4">
            <legend className="mb-1 text-sm font-semibold">{t("staff.sectionEmployment")}</legend>
            {values.ended && (
              <label className="flex items-start gap-2 rounded-lg border border-border p-3 text-sm">
                <input
                  type="checkbox"
                  name="newPeriod"
                  checked={newPeriod}
                  onChange={(e) => setNewPeriod(e.target.checked)}
                  className="mt-0.5 size-4 accent-primary"
                />
                <span>
                  <span className="font-medium">{t("staff.rejoined")}</span>
                  <span className="block text-xs text-muted-foreground">{t("staff.rejoinedHint")}</span>
                </span>
              </label>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("staff.startDate")} htmlFor="staff-start" error={errors.startDate} required>
                <Input
                  key={newPeriod ? "new" : "current"}
                  id="staff-start"
                  name="startDate"
                  type="date"
                  defaultValue={newPeriod ? today : values.startDate}
                  required
                />
              </Field>
              <Field label={t("staff.endDate")} htmlFor="staff-end" error={errors.endDate} hint={t("staff.endHint")}>
                <Input
                  key={newPeriod ? "new" : "current"}
                  id="staff-end"
                  name="endDate"
                  type="date"
                  defaultValue={newPeriod ? "" : values.endDate}
                />
              </Field>
            </div>
            {values.periods.length > 1 && (
              <ul className="text-xs text-muted-foreground">
                {values.periods.map((p) => (
                  <li key={p.startDate}>
                    {t("staff.period", { from: f.day(p.startDate), to: p.endDate ? f.day(p.endDate) : t("staff.now") })}
                  </li>
                ))}
              </ul>
            )}
          </fieldset>

          <fieldset className="grid gap-4">
            <legend className="mb-1 text-sm font-semibold">{t("staff.sectionPay")}</legend>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label={t("staff.payType")} htmlFor="staff-paytype" error={errors.payType} required>
                <Select id="staff-paytype" name="payType" defaultValue={values.payType}>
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
                  defaultValue={values.payAmount ?? ""}
                />
              </Field>
              <Field
                label={t("staff.payFrom")}
                htmlFor="staff-payfrom"
                error={errors.payFrom}
                hint={hasRates ? t("staff.payFromHint") : t("staff.payFromFirstHint")}
              >
                <Input id="staff-payfrom" name="payFrom" type="date" defaultValue={hasRates ? today : ""} />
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
            <legend className="mb-1 text-sm font-semibold">{t("staff.sectionTax")}</legend>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="inSso" defaultChecked={values.inSso} className="size-4 accent-primary" />
              {t("staff.inSso")}
            </label>
            <Field
              label={t("staff.nationalId")}
              htmlFor="staff-nationalid"
              error={errors.nationalId}
              hint={t("staff.nationalIdHint")}
            >
              <Input
                id="staff-nationalid"
                name="nationalId"
                inputMode="numeric"
                autoComplete="off"
                defaultValue={values.nationalId}
                maxLength={20}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("staff.wht")} htmlFor="staff-whttype" error={errors.whtType}>
                <Select
                  id="staff-whttype"
                  name="whtType"
                  value={whtType}
                  onChange={(e) => setWhtType(e.target.value as WhtType)}
                >
                  {WHT_TYPES.map((w) => (
                    <option key={w} value={w}>
                      {t(WHT_LABEL[w])}
                    </option>
                  ))}
                </Select>
              </Field>
              {whtType !== "none" && (
                <Field
                  label={whtType === "percent" ? t("staff.whtPercentValue") : t("staff.whtFixedValue")}
                  htmlFor="staff-whtvalue"
                  error={errors.whtValue}
                  required
                >
                  <Input
                    id="staff-whtvalue"
                    name="whtValue"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={whtType === "percent" ? 100 : undefined}
                    step="0.01"
                    defaultValue={values.whtValue ?? ""}
                    required
                  />
                </Field>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("staff.bankName")} htmlFor="staff-bank" error={errors.bankName}>
                <Input id="staff-bank" name="bankName" defaultValue={values.bankName} maxLength={100} />
              </Field>
              <Field label={t("staff.bankAccount")} htmlFor="staff-account" error={errors.bankAccount}>
                <Input id="staff-account" name="bankAccount" defaultValue={values.bankAccount} maxLength={50} />
              </Field>
            </div>
          </fieldset>

          <ModalFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? t("common.saving") : t("common.save")}
            </Button>
          </ModalFooter>
        </form>
      </Modal>
    </>
  );
}
