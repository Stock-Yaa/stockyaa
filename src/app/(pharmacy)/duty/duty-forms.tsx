"use client";

import { LogIn, LogOut, ShieldCheck, ShieldOff, UserX } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { usePharmacy } from "@/components/pharmacy-context";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Field, Select } from "@/components/ui/form";
import { useFormAction } from "@/components/ui/use-form-action";
import { useT } from "@/i18n/client";
import { PinInput } from "../cash-drawer/cash-inputs";
import { dutyWithPin, endDutyAsManager, switchPharmacistLock } from "./actions";

export type DutyPharmacist = { id: string; name: string; hasPin: boolean; onDuty: boolean };

/**
 * Start or end duty: the pharmacist picks their name and types their PIN.
 * Ending can also clock them out (the default), or only step out.
 */
export function DutyPinForm({ pharmacists }: { pharmacists: DutyPharmacist[] }) {
  const t = useT();
  // Remounting clears the PIN after each use.
  const [round, setRound] = useState(0);
  const [person, setPerson] = useState("");
  const { onSubmit, onChange, pending, errors } = useFormAction(dutyWithPin, {
    onSuccess: () => {
      setRound((r) => r + 1);
      setPerson("");
    },
  });
  const chosen = pharmacists.find((p) => p.id === person);
  const ending = chosen?.onDuty ?? false;

  return (
    <form key={round} onSubmit={onSubmit} onChange={onChange} className="grid gap-4 border-t border-border pt-4">
      <input type="hidden" name="mode" value={ending ? "end" : "start"} />
      <Field label={t("duty.pharmacist")} htmlFor="duty-person" error={errors.person} required>
        <Select id="duty-person" name="person" value={person} onChange={(e) => setPerson(e.target.value)} required>
          <option value="" disabled>
            {t("duty.choosePharmacist")}
          </option>
          {pharmacists.map((p) => (
            <option key={p.id} value={p.id} disabled={!p.hasPin}>
              {!p.hasPin
                ? t("cashDrawer.noPinOption", { name: p.name })
                : p.onDuty
                  ? t("duty.personOnDuty", { name: p.name })
                  : p.name}
            </option>
          ))}
        </Select>
      </Field>
      <PinInput label={t("cashDrawer.pin")} error={errors.pin} />
      {ending && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="clockOut" value="true" defaultChecked className="mt-0.5 size-4 accent-primary" />
          <span>
            {t("duty.clockOutToo")}
            <span className="block text-xs text-muted-foreground">{t("duty.clockOutTooHint")}</span>
          </span>
        </label>
      )}
      <Button type="submit" size="lg" variant={ending ? "outline" : "primary"} disabled={pending || !person}>
        {ending ? <LogOut /> : <LogIn />}
        {ending ? t("duty.endDuty") : t("duty.startDuty")}
      </Button>
    </form>
  );
}

/** A manager ends someone's duty (they forgot to, or left). */
export function EndDutyButton({ userId, name }: { userId: string; name: string }) {
  const t = useT();
  const { branch } = usePharmacy();
  return (
    <ConfirmButton
      action={endDutyAsManager.bind(null, userId, branch.id)}
      title={t("duty.endForTitle", { name })}
      body={t("duty.endForBody")}
      confirmLabel={t("duty.endDuty")}
      cancelLabel={t("common.cancel")}
      variant="outline"
      size="sm"
    >
      <UserX />
      {t("duty.endDuty")}
    </ConfirmButton>
  );
}

/** One tap switches the lock on; switching it off asks once, with the reminder. */
export function LockSwitch({ on }: { on: boolean }) {
  const t = useT();
  const router = useRouter();
  const { branch } = usePharmacy();
  const [pending, startTransition] = useTransition();

  if (on) {
    return (
      <ConfirmButton
        action={switchPharmacistLock.bind(null, branch.id, false)}
        title={t("duty.lockOffTitle")}
        body={t("duty.lockOffBody")}
        confirmLabel={t("duty.switchOff")}
        cancelLabel={t("common.cancel")}
        variant="outline"
      >
        <ShieldOff />
        {t("duty.switchOff")}
      </ConfirmButton>
    );
  }
  return (
    <Button
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await switchPharmacistLock(branch.id, true);
          if (result?.ok) toast.success(result.message);
          else toast.error(result?.message ?? t("common.somethingWrong"));
          router.refresh();
        })
      }
    >
      <ShieldCheck />
      {t("duty.switchOn")}
    </Button>
  );
}
