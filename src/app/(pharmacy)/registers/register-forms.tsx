"use client";

import { BookCheck, CheckCheck, ListChecks } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { useFormAction } from "@/components/ui/use-form-action";
import type { RegisterForm } from "@/db/schema";
import { useT } from "@/i18n/client";
import { PinInput } from "../cash-drawer/cash-inputs";
import { markPrinted, signEntries } from "./actions";

export type RegisterPharmacist = { id: string; name: string; hasPin: boolean };

/**
 * Marks entries as checked: the ticked ones, or every unchecked entry of the
 * period shown. A pharmacist confirms with their PIN.
 */
export function SignEntriesBar({
  branchId,
  form,
  from,
  to,
  sheet,
  unchecked,
  pharmacists,
}: {
  branchId: string;
  form: RegisterForm;
  from: string;
  to: string;
  sheet: string | null;
  unchecked: number;
  pharmacists: RegisterPharmacist[];
}) {
  const t = useT();
  const router = useRouter();
  // null: closed; [] : every unchecked entry of the period; otherwise the ticked ids.
  const [target, setTarget] = useState<string[] | null>(null);
  const { onSubmit, onChange, pending, errors } = useFormAction(signEntries, {
    onSuccess: () => {
      setTarget(null);
      router.refresh();
    },
  });

  function openTicked() {
    const ids = [...document.querySelectorAll<HTMLInputElement>("input[data-register-entry]:checked")].map(
      (input) => input.dataset.registerEntry ?? "",
    );
    if (ids.length === 0) {
      toast.error(t("registers.nothingSelected"));
      return;
    }
    setTarget(ids);
  }

  const all = target !== null && target.length === 0;
  return (
    <>
      <div className="sticky bottom-0 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3 shadow-sm">
        <p className="text-sm text-muted-foreground">
          {t("registers.uncheckedHint", { count: unchecked })}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={openTicked}>
            <ListChecks />
            {t("registers.checkSelected")}
          </Button>
          <Button onClick={() => setTarget([])}>
            <CheckCheck />
            {t("registers.checkAll")}
          </Button>
        </div>
      </div>
      <Modal
        open={target !== null}
        onClose={() => setTarget(null)}
        title={t("registers.checkTitle")}
        description={
          all ? t("registers.checkAllBody", { count: unchecked }) : t("registers.checkSomeBody", { count: target?.length ?? 0 })
        }
      >
        {target !== null && (
          <form onSubmit={onSubmit} onChange={onChange} className="grid gap-4">
            <input type="hidden" name="branchId" value={branchId} />
            <input type="hidden" name="form" value={form} />
            {all ? (
              <>
                <input type="hidden" name="all" value="true" />
                <input type="hidden" name="from" value={from} />
                <input type="hidden" name="to" value={to} />
                {sheet && <input type="hidden" name="sheet" value={sheet} />}
              </>
            ) : (
              <input type="hidden" name="ids" value={target.join(",")} />
            )}
            {pharmacists.length === 0 ? (
              <p className="rounded-lg bg-warning/15 p-3 text-sm text-warning">{t("registers.noPharmacists")}</p>
            ) : (
              <>
                <Field label={t("duty.pharmacist")} htmlFor="sign-person" error={errors.person} required>
                  <Select id="sign-person" name="person" defaultValue="" required>
                    <option value="" disabled>
                      {t("duty.choosePharmacist")}
                    </option>
                    {pharmacists.map((p) => (
                      <option key={p.id} value={p.id} disabled={!p.hasPin}>
                        {p.hasPin ? p.name : t("cashDrawer.noPinOption", { name: p.name })}
                      </option>
                    ))}
                  </Select>
                </Field>
                <PinInput id="sign-pin" label={t("cashDrawer.pin")} error={errors.pin} />
              </>
            )}
            <p className="text-xs text-muted-foreground">{t("registers.handSignatureNote")}</p>
            <ModalFooter>
              <Button variant="outline" onClick={() => setTarget(null)}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={pending || pharmacists.length === 0}>
                <BookCheck />
                {t("registers.confirmCheck")}
              </Button>
            </ModalFooter>
          </form>
        )}
      </Modal>
    </>
  );
}

/** Records that a month of this register was printed and signed on paper. */
export function MarkPrintedButton({
  branchId,
  form,
  month,
  monthLabel,
  today,
}: {
  branchId: string;
  form: RegisterForm;
  /** YYYY-MM */
  month: string;
  monthLabel: string;
  today: string;
}) {
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { onSubmit, onChange, pending, errors } = useFormAction(markPrinted, {
    onSuccess: () => {
      setOpen(false);
      router.refresh();
    },
  });
  // The month is still running: it cannot be signed off yet.
  const current = month === today.slice(0, 7);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)} disabled={current} title={current ? t("registers.monthRunning") : undefined}>
        {current ? t("registers.monthRunningShort") : t("registers.markPrinted")}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={t("registers.markTitle", { month: monthLabel })} description={t("registers.markBody")} size="sm">
        <form onSubmit={onSubmit} onChange={onChange} className="grid gap-4">
          <input type="hidden" name="branchId" value={branchId} />
          <input type="hidden" name="form" value={form} />
          <input type="hidden" name="month" value={month} />
          <Field label={t("registers.signedOnLabel")} htmlFor="signed-on" error={errors.signedOn} required>
            <Input id="signed-on" name="signedOn" type="date" defaultValue={today} min={`${month}-01`} max={today} required />
          </Field>
          <ModalFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {t("registers.markPrinted")}
            </Button>
          </ModalFooter>
        </form>
      </Modal>
    </>
  );
}
