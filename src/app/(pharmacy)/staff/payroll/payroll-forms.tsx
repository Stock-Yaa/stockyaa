"use client";

import { CheckCheck, HandCoins, Lock, Plus, Printer, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { useFormAction } from "@/components/ui/use-form-action";
import { usePharmacy } from "@/components/pharmacy-context";
import { MANUAL_LINE_KINDS, type ManualLineKind } from "@/db/schema";
import { useT } from "@/i18n/client";
import { addPayrollLine, deleteAdvance, deletePayrollLine, lockPayroll, markReviewed, recordAdvance } from "./actions";

export function MarkReviewedButton({ month }: { month: string }) {
  const t = useT();
  const { branch } = usePharmacy();
  return (
    <ConfirmButton
      variant="outline"
      action={() => markReviewed(month, branch.id)}
      title={t("payroll.markReviewed")}
      body={t("payroll.markReviewedBody")}
      confirmLabel={t("payroll.markReviewed")}
    >
      <CheckCheck />
      {t("payroll.markReviewed")}
    </ConfirmButton>
  );
}

export function LockButton({ month, monthLabel }: { month: string; monthLabel: string }) {
  const t = useT();
  return (
    <ConfirmButton
      action={() => lockPayroll(month)}
      title={t("payroll.lockTitle", { month: monthLabel })}
      body={t("payroll.lockBody")}
      confirmLabel={t("payroll.lock")}
    >
      <Lock />
      {t("payroll.lock")}
    </ConfirmButton>
  );
}

export function PrintSlipButton() {
  const t = useT();
  return (
    <Button variant="outline" onClick={() => window.print()}>
      <Printer />
      {t("payroll.print")}
    </Button>
  );
}

const KIND_LABEL = {
  addition: "payroll.kind_addition",
  deduction: "payroll.kind_deduction",
  adjustment: "payroll.kind_adjustment",
} as const;

/** A hand-entered addition, deduction or adjustment on one payslip. */
export function AddLineButton({ month, profileId, name }: { month: string; profileId: string; name: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ManualLineKind>("addition");
  const { onSubmit, pending, errors } = useFormAction(addPayrollLine, { onSuccess: () => setOpen(false) });
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Plus />
        {t("payroll.addLine")}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={t("payroll.addLineTitle", { name })}>
        <form onSubmit={onSubmit} className="grid gap-4">
          <input type="hidden" name="month" value={month} />
          <input type="hidden" name="profileId" value={profileId} />
          <Field label={t("payroll.lineKind")} htmlFor="line-kind" error={errors.kind} required>
            <Select id="line-kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value as ManualLineKind)}>
              {MANUAL_LINE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(KIND_LABEL[k])}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={t("payroll.lineAmount")}
            htmlFor="line-amount"
            error={errors.amount}
            hint={kind === "adjustment" ? t("payroll.adjustmentHint") : undefined}
            required
          >
            <Input
              id="line-amount"
              name="amount"
              type="number"
              inputMode="decimal"
              step="0.01"
              min={kind === "adjustment" ? undefined : 0.01}
              required
            />
          </Field>
          <Field label={t("payroll.lineNote")} htmlFor="line-note" error={errors.note} hint={t("payroll.lineNoteHint")} required>
            <Textarea id="line-note" name="note" rows={2} maxLength={200} required />
          </Field>
          {kind !== "deduction" && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="ssoWage" id="line-sso" className="size-4" />
              {t("payroll.lineSso")}
            </label>
          )}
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

export function DeleteLineButton({ id }: { id: string }) {
  const t = useT();
  const { branch } = usePharmacy();
  return (
    <ConfirmButton
      variant="ghost"
      size="icon"
      aria-label={t("common.delete")}
      body={t("payroll.deleteLineBody")}
      destructive
      action={() => deletePayrollLine(id, branch.id)}
    >
      <Trash2 />
    </ConfirmButton>
  );
}

export function DeleteAdvanceButton({ id }: { id: string }) {
  const t = useT();
  const { branch } = usePharmacy();
  return (
    <ConfirmButton
      variant="ghost"
      size="icon"
      aria-label={t("common.delete")}
      body={t("payroll.deleteAdvanceBody")}
      destructive
      action={() => deleteAdvance(id, branch.id)}
    >
      <Trash2 />
    </ConfirmButton>
  );
}

export function RecordAdvanceButton({
  people,
  today,
  profileId,
}: {
  people: { id: string; name: string }[];
  today: string;
  /** Pre-chosen person (on a payslip). */
  profileId?: string;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const { onSubmit, pending, errors } = useFormAction(recordAdvance, { onSuccess: () => setOpen(false) });
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <HandCoins />
        {t("payroll.recordAdvance")}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={t("payroll.recordAdvance")}>
        <form onSubmit={onSubmit} className="grid gap-4">
          <Field label={t("payroll.advancePerson")} htmlFor="advance-person" error={errors.profileId} required>
            <Select id="advance-person" name="profileId" defaultValue={profileId ?? ""} required>
              <option value="" disabled>
                {t("cashDrawer.chooseStaff")}
              </option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("payroll.advanceDay")} htmlFor="advance-day" error={errors.day} required>
              <Input id="advance-day" name="day" type="date" defaultValue={today} required />
            </Field>
            <Field label={t("payroll.advanceAmount")} htmlFor="advance-amount" error={errors.amount} required>
              <Input id="advance-amount" name="amount" type="number" inputMode="decimal" step="0.01" min={0.01} required />
            </Field>
          </div>
          <Field label={t("payroll.advanceNote")} htmlFor="advance-note" error={errors.note}>
            <Input id="advance-note" name="note" maxLength={200} />
          </Field>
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
