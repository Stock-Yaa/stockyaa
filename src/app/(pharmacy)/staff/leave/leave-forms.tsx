"use client";

import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { useFormAction } from "@/components/ui/use-form-action";
import { LEAVE_KINDS, type LeaveKind } from "@/db/schema";
import { useT } from "@/i18n/client";
import { LEAVE_LABEL } from "@/lib/staff-labels";
import { deleteLeave, recordLeave, saveLeavePolicies } from "./actions";

/** Calendar days from `from` to `to`, both counted (0 when not a valid range). */
function spanDays(from: string, to: string): number {
  if (!from || !to || to < from) return 0;
  const ms = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
  return Math.round((ms(to) - ms(from)) / 86_400_000) + 1;
}

export function RecordLeaveButton({ people, today }: { people: { key: string; name: string }[]; today: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const { onSubmit, pending, errors } = useFormAction(recordLeave, { onSuccess: () => setOpen(false) });
  const span = spanDays(from, to);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus />
        {t("leave.record")}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={t("leave.record")}>
        <form onSubmit={onSubmit} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("leave.person")} htmlFor="leave-person" error={errors.person} required>
              <Select id="leave-person" name="person" defaultValue="" required>
                <option value="" disabled>
                  {t("cashDrawer.chooseStaff")}
                </option>
                {people.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("leave.kind")} htmlFor="leave-kind" error={errors.kind} required>
              <Select id="leave-kind" name="kind" defaultValue="sick" required>
                {LEAVE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(LEAVE_LABEL[k])}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("leave.from")} htmlFor="leave-from" error={errors.startDate} required>
              <Input id="leave-from" name="startDate" type="date" value={from} onChange={(e) => setFrom(e.target.value)} required />
            </Field>
            <Field label={t("leave.to")} htmlFor="leave-to" error={errors.endDate} required>
              <Input id="leave-to" name="endDate" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} required />
            </Field>
          </div>
          <Field label={t("leave.days")} htmlFor="leave-days" error={errors.days} hint={t("leave.daysHint")}>
            <Input
              id="leave-days"
              name="days"
              type="number"
              inputMode="decimal"
              min={0.5}
              max={span || undefined}
              step={0.5}
              placeholder={span ? String(span) : ""}
            />
          </Field>
          <Field label={t("leave.note")} htmlFor="leave-note" error={errors.note}>
            <Textarea id="leave-note" name="note" rows={2} maxLength={300} />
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

export function DeleteLeaveButton({ id }: { id: string }) {
  const t = useT();
  return (
    <ConfirmButton
      variant="ghost"
      size="icon"
      aria-label={t("common.delete")}
      body={t("leave.deleteBody")}
      destructive
      action={() => deleteLeave(id)}
    >
      <Trash2 />
    </ConfirmButton>
  );
}

export type PolicyRow = { kind: LeaveKind; allowanceDays: number | null; paidDays: number; minServiceMonths: number };

/** Days a year of each kind of leave (unpaid leave has no entitlement). */
export function LeavePoliciesForm({ policies }: { policies: PolicyRow[] }) {
  const t = useT();
  const { onSubmit, pending, errors } = useFormAction(saveLeavePolicies);
  return (
    <form onSubmit={onSubmit} className="grid gap-3">
      <div className="hidden grid-cols-[1fr_8rem_8rem_8rem] gap-3 text-sm font-medium text-muted-foreground sm:grid">
        <span />
        <span>{t("leave.allowance")}</span>
        <span>{t("leave.paidDays")}</span>
        <span>{t("leave.minService")}</span>
      </div>
      {policies
        .filter((p) => p.kind !== "unpaid")
        .map((p) => (
          <div key={p.kind} className="grid items-start gap-3 sm:grid-cols-[1fr_8rem_8rem_8rem]" data-leave-policy={p.kind}>
            <span className="pt-2 text-sm font-medium">{t(LEAVE_LABEL[p.kind])}</span>
            <div>
              <Input
                name={`allowance_${p.kind}`}
                type="number"
                min={0}
                step={0.5}
                aria-label={`${t(LEAVE_LABEL[p.kind])}: ${t("leave.allowance")}`}
                placeholder={t("leave.asNeeded")}
                defaultValue={p.allowanceDays ?? ""}
              />
              {errors[`allowance_${p.kind}`] && <p className="mt-1 text-xs text-destructive">{errors[`allowance_${p.kind}`]}</p>}
            </div>
            <div>
              <Input
                name={`paid_${p.kind}`}
                type="number"
                min={0}
                step={0.5}
                aria-label={`${t(LEAVE_LABEL[p.kind])}: ${t("leave.paidDays")}`}
                defaultValue={p.paidDays}
                required
              />
              {errors[`paid_${p.kind}`] && <p className="mt-1 text-xs text-destructive">{errors[`paid_${p.kind}`]}</p>}
            </div>
            <div>
              <Input
                name={`months_${p.kind}`}
                type="number"
                min={0}
                step={1}
                aria-label={`${t(LEAVE_LABEL[p.kind])}: ${t("leave.minService")}`}
                defaultValue={p.minServiceMonths}
              />
              {errors[`months_${p.kind}`] && <p className="mt-1 text-xs text-destructive">{errors[`months_${p.kind}`]}</p>}
            </div>
          </div>
        ))}
      <p className="text-xs text-muted-foreground">{t("leave.allowanceHint")}</p>
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? t("common.saving") : t("common.save")}
        </Button>
      </div>
    </form>
  );
}
