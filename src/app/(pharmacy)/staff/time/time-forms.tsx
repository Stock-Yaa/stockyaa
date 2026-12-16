"use client";

import { Clock, LogIn, LogOut, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { usePharmacy } from "@/components/pharmacy-context";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { useFormAction } from "@/components/ui/use-form-action";
import { useT } from "@/i18n/client";
import { PinInput } from "../../cash-drawer/cash-inputs";
import { addTimeEntry, approveOvertime, clockSelf, clockWithPin, deleteTimeEntry, updateTimeEntry } from "./actions";

/** One button: clock in, or clock out when already in today. */
export function SelfClockButton({ clockedIn }: { clockedIn: boolean }) {
  const t = useT();
  const { onSubmit, pending } = useFormAction(clockSelf);
  return (
    <form onSubmit={onSubmit}>
      <Button type="submit" size="lg" variant={clockedIn ? "outline" : "primary"} disabled={pending} className="w-full">
        {clockedIn ? <LogOut /> : <LogIn />}
        {clockedIn ? t("timeClock.clockOut") : t("timeClock.clockIn")}
      </Button>
    </form>
  );
}

export type ClockOption = { key: string; name: string; hasPin: boolean; inSince: string | null };

/**
 * Clocking in or out at the shop's device: pick a name and type the PIN.
 * The same button clocks in or out, depending on the person.
 */
export function PinClockForm({ people, onDone }: { people: ClockOption[]; onDone?: () => void }) {
  const t = useT();
  // Remounting clears the PIN after each use.
  const [round, setRound] = useState(0);
  const [person, setPerson] = useState("");
  const { onSubmit, onChange, pending, errors } = useFormAction(clockWithPin, {
    onSuccess: () => {
      setRound((r) => r + 1);
      setPerson("");
      onDone?.();
    },
  });
  const chosen = people.find((p) => p.key === person);

  return (
    <form key={round} onSubmit={onSubmit} onChange={onChange} className="grid gap-4">
      <Field label={t("timeClock.person")} htmlFor="clock-person" error={errors.person} required>
        <Select id="clock-person" name="person" value={person} onChange={(e) => setPerson(e.target.value)} required>
          <option value="" disabled>
            {t("cashDrawer.chooseStaff")}
          </option>
          {people.map((p) => (
            <option key={p.key} value={p.key} disabled={!p.hasPin}>
              {!p.hasPin
                ? t("cashDrawer.noPinOption", { name: p.name })
                : p.inSince
                  ? t("timeClock.personIn", { name: p.name })
                  : p.name}
            </option>
          ))}
        </Select>
      </Field>
      <PinInput label={t("cashDrawer.pin")} error={errors.pin} />
      <Button type="submit" size="lg" disabled={pending || !person}>
        {chosen?.inSince ? <LogOut /> : <LogIn />}
        {chosen?.inSince ? t("timeClock.clockOut") : t("timeClock.clockIn")}
      </Button>
    </form>
  );
}

/** "Clock in / out" on the POS: the PIN form in a dialog. */
export function PinClockButton({ people }: { people: ClockOption[] }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Clock />
        {t("timeClock.clockInOut")}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={t("timeClock.clockInOut")} size="sm">
        <PinClockForm people={people} onDone={() => setOpen(false)} />
      </Modal>
    </>
  );
}

export type EditableEntry = {
  id: string;
  name: string;
  clockIn: string;
  clockOut: string;
  breakMinutes: number | null;
  note: string | null;
};

/**
 * Adding hours by hand (with `people`) or fixing an entry (with `entry`).
 * Times are wall-clock times of the pharmacy; the note says why.
 */
export function EntryButton({
  entry,
  people,
  breakRule,
}: {
  entry?: EditableEntry;
  people?: { key: string; name: string }[];
  /** "1 h after 5 h", shown as the hint of the break field. */
  breakRule: string;
}) {
  const t = useT();
  const { branch } = usePharmacy();
  const [open, setOpen] = useState(false);
  const { onSubmit, onChange, pending, errors } = useFormAction(entry ? updateTimeEntry : addTimeEntry, {
    onSuccess: () => setOpen(false),
  });
  const title = entry ? t("timeClock.editTitle", { name: entry.name }) : t("timeClock.addTitle");

  return (
    <>
      {entry ? (
        <Button variant="ghost" size="icon" aria-label={t("timeClock.edit")} title={t("timeClock.edit")} onClick={() => setOpen(true)}>
          <Pencil />
        </Button>
      ) : (
        <Button variant="outline" onClick={() => setOpen(true)}>
          <Plus />
          {t("timeClock.add")}
        </Button>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={title}>
        <form onSubmit={onSubmit} onChange={onChange} className="grid gap-4">
          {entry && <input type="hidden" name="id" value={entry.id} />}
          {people && (
            <Field label={t("timeClock.person")} htmlFor="entry-person" error={errors.person} required>
              <Select id="entry-person" name="person" defaultValue="" required>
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
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("timeClock.in")} htmlFor="entry-in" error={errors.clockIn} required>
              <Input id="entry-in" name="clockIn" type="datetime-local" defaultValue={entry?.clockIn} required />
            </Field>
            <Field label={t("timeClock.out")} htmlFor="entry-out" error={errors.clockOut} hint={t("timeClock.outHint")}>
              <Input id="entry-out" name="clockOut" type="datetime-local" defaultValue={entry?.clockOut} />
            </Field>
          </div>
          <Field
            label={t("timeClock.breakMinutes")}
            htmlFor="entry-break"
            error={errors.breakMinutes}
            hint={t("timeClock.breakHint", { rule: breakRule })}
          >
            <Input
              id="entry-break"
              name="breakMinutes"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              defaultValue={entry?.breakMinutes ?? ""}
            />
          </Field>
          <Field label={t("timeClock.reason")} htmlFor="entry-note" error={errors.note} hint={t("timeClock.reasonHint")} required>
            <Textarea id="entry-note" name="note" rows={2} maxLength={300} defaultValue={entry?.note ?? ""} required />
          </Field>
          <ModalFooter>
            {entry && (
              <ConfirmButton
                variant="ghost"
                className="mr-auto text-destructive"
                action={() => deleteTimeEntry(entry.id, branch.id)}
                title={t("timeClock.deleteTitle")}
                body={t("timeClock.deleteBody")}
                onSuccess={() => setOpen(false)}
              >
                <Trash2 />
                {t("common.delete")}
              </ConfirmButton>
            )}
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

/** A manager reviews an entry's extra time: the minutes paid as overtime (0 = none). */
export function OvertimeButton({
  entryId,
  name,
  day,
  extraMinutes,
  approvedMinutes,
  extraText,
}: {
  entryId: string;
  name: string;
  day: string;
  extraMinutes: number;
  approvedMinutes: number | null;
  /** "1 h 30 min", shown in the explanation. */
  extraText: string;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const { onSubmit, pending, errors } = useFormAction(approveOvertime, { onSuccess: () => setOpen(false) });
  return (
    <>
      <Button
        variant={approvedMinutes === null ? "outline" : "ghost"}
        size="sm"
        data-ot-review={entryId}
        onClick={() => setOpen(true)}
      >
        {t("roster.otReview")}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={t("roster.otReviewTitle", { name })}>
        <form onSubmit={onSubmit} className="grid gap-4">
          <input type="hidden" name="id" value={entryId} />
          <p className="text-sm text-muted-foreground">{t("roster.otReviewBody", { name, time: extraText, day })}</p>
          <Field label={t("roster.otMinutes")} htmlFor="ot-minutes" error={errors.minutes} required>
            <Input
              id="ot-minutes"
              name="minutes"
              type="number"
              inputMode="numeric"
              min={0}
              max={extraMinutes}
              step={1}
              defaultValue={approvedMinutes ?? extraMinutes}
              required
            />
          </Field>
          <ModalFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? t("common.saving") : t("roster.otApprove")}
            </Button>
          </ModalFooter>
        </form>
      </Modal>
    </>
  );
}
