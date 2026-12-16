"use client";

import { Copy, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useFormat, usePharmacy } from "@/components/pharmacy-context";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Field, Input, Select } from "@/components/ui/form";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { useFormAction } from "@/components/ui/use-form-action";
import { ROSTER_KINDS, type RosterKind } from "@/db/schema";
import { useT } from "@/i18n/client";
import { KIND_LABEL } from "@/lib/staff-labels";
import { capMinutes, classifyShift, extraCost, weekdayOf, type RateRules } from "@/lib/roster";
import { round2 } from "@/lib/utils";
import { copyLastWeek, deleteShift, saveShift } from "./actions";

export type ShiftPerson = {
  key: string;
  name: string;
  payType: "monthly" | "hourly" | null;
  hourlyRate: number | null;
  weeklyDayOff: number | null;
};

export type ShiftTemplateOption = { id: string; name: string; startsAt: string; endsAt: string; breakMinutes: number };

export type ShiftValues = {
  id?: string;
  person: string;
  day: string;
  startsAt: string;
  endsAt: string;
  breakMinutes: number;
  kind: RosterKind;
  note: string | null;
};

type Shared = {
  people: ShiftPerson[];
  templates: ShiftTemplateOption[];
  /** Public holidays in view. */
  holidays: string[];
  rates: RateRules;
  normalDayMinutes: number;
};

/** The "+" in a roster cell, or a shift chip that opens it for editing. */
export function ShiftButton({
  shared,
  preset,
  entry,
  children,
  className,
}: {
  shared: Shared;
  preset?: { person: string; day: string };
  entry?: ShiftValues;
  children?: React.ReactNode;
  className?: string;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      {entry ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={className}
          data-shift={`${entry.person}|${entry.day}|${entry.startsAt}`}
        >
          {children}
        </button>
      ) : (
        <Button
          variant="ghost"
          size="icon"
          className={className ?? "size-7 text-muted-foreground"}
          aria-label={t("roster.addShift")}
          title={t("roster.addShift")}
          data-add-shift={preset ? `${preset.person}|${preset.day}` : "header"}
          onClick={() => setOpen(true)}
        >
          {children ?? <Plus />}
        </Button>
      )}
      {open && (
        <ShiftDialog
          shared={shared}
          initial={
            entry ?? {
              person: preset?.person ?? "",
              day: preset?.day ?? "",
              startsAt: shared.templates[0]?.startsAt ?? "09:00",
              endsAt: shared.templates[0]?.endsAt ?? "18:00",
              breakMinutes: shared.templates[0]?.breakMinutes ?? 60,
              kind: "normal",
              note: null,
            }
          }
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function ShiftDialog({ shared, initial, onClose }: { shared: Shared; initial: ShiftValues; onClose: () => void }) {
  const t = useT();
  const f = useFormat();
  const { branch } = usePharmacy();
  const [values, setValues] = useState(initial);
  // A new shift on a holiday or the person's day off starts as holiday work.
  const [kindTouched, setKindTouched] = useState(Boolean(initial.id));
  const { onSubmit, pending, errors } = useFormAction(saveShift, { onSuccess: onClose });

  const person = shared.people.find((p) => p.key === values.person);
  const holidayDay =
    values.day !== "" &&
    (shared.holidays.includes(values.day) ||
      (person?.weeklyDayOff !== null && person?.weeklyDayOff !== undefined && weekdayOf(values.day) === person.weeklyDayOff));
  const kind: RosterKind = kindTouched ? values.kind : holidayDay ? "holiday" : values.kind === "holiday" ? "normal" : values.kind;
  const pay = classifyShift({ ...values, kind }, shared.normalDayMinutes, holidayDay);
  const extra = capMinutes(pay);
  const preview =
    extra === 0
      ? t("roster.costPreviewNone")
      : person?.hourlyRate && person.payType
        ? t("roster.costPreview", { amount: f.money(round2(extraCost(pay, person.payType, person.hourlyRate, shared.rates))) })
        : t("roster.costPreviewNoPay");
  const set = (patch: Partial<ShiftValues>) => setValues((v) => ({ ...v, ...patch }));

  return (
    <Modal open onClose={onClose} title={initial.id ? t("roster.editShift") : t("roster.addShift")}>
      <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
        {initial.id && <input type="hidden" name="id" value={initial.id} />}
        <Field label={t("roster.person")} htmlFor="shift-person" error={errors.person} required>
          <Select id="shift-person" name="person" value={values.person} onChange={(e) => set({ person: e.target.value })} required>
            <option value="" disabled>
              {t("cashDrawer.chooseStaff")}
            </option>
            {shared.people.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("roster.day")} htmlFor="shift-day" error={errors.day} required>
          <Input id="shift-day" name="day" type="date" value={values.day} onChange={(e) => set({ day: e.target.value })} required />
        </Field>
        {shared.templates.length > 0 && (
          <Field label={t("roster.template")} htmlFor="shift-template" className="sm:col-span-2">
            <Select
              id="shift-template"
              defaultValue=""
              onChange={(e) => {
                const template = shared.templates.find((x) => x.id === e.target.value);
                if (template) set({ startsAt: template.startsAt, endsAt: template.endsAt, breakMinutes: template.breakMinutes });
              }}
            >
              <option value="">{t("roster.templateNone")}</option>
              {shared.templates.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} ({x.startsAt}–{x.endsAt})
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label={t("roster.startsAt")} htmlFor="shift-start" error={errors.startsAt} required>
          <Input id="shift-start" name="startsAt" type="time" value={values.startsAt} onChange={(e) => set({ startsAt: e.target.value })} required />
        </Field>
        <Field label={t("roster.endsAt")} htmlFor="shift-end" error={errors.endsAt} hint={t("roster.endsHint")} required>
          <Input id="shift-end" name="endsAt" type="time" value={values.endsAt} onChange={(e) => set({ endsAt: e.target.value })} required />
        </Field>
        <Field label={t("roster.breakMinutes")} htmlFor="shift-break" error={errors.breakMinutes}>
          <Input
            id="shift-break"
            name="breakMinutes"
            type="number"
            min={0}
            step={5}
            value={values.breakMinutes}
            onChange={(e) => set({ breakMinutes: Number(e.target.value) || 0 })}
          />
        </Field>
        <Field label={t("roster.kind")} htmlFor="shift-kind" error={errors.kind} hint={t("roster.kindHint")}>
          <Select
            id="shift-kind"
            name="kind"
            value={kind}
            onChange={(e) => {
              setKindTouched(true);
              set({ kind: e.target.value as RosterKind });
            }}
          >
            {ROSTER_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(KIND_LABEL[k])}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("roster.note")} htmlFor="shift-note" error={errors.note} className="sm:col-span-2">
          <Input id="shift-note" name="note" maxLength={300} value={values.note ?? ""} onChange={(e) => set({ note: e.target.value })} />
        </Field>
        <p className="rounded-lg bg-muted px-3 py-2 text-sm sm:col-span-2" data-cost-preview>
          {preview}
        </p>
        <div className="sm:col-span-2">
          <ModalFooter>
            {initial.id && (
              <ConfirmButton
                variant="ghost"
                className="mr-auto text-destructive"
                action={() => deleteShift(initial.id!, branch.id)}
                title={t("roster.deleteShift")}
                body={t("roster.deleteShiftBody")}
                onSuccess={onClose}
              >
                <Trash2 />
                {t("roster.deleteShift")}
              </ConfirmButton>
            )}
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {t("common.save")}
            </Button>
          </ModalFooter>
        </div>
      </form>
    </Modal>
  );
}

/** "Copy last week" into the week shown. */
export function CopyWeekButton({ weekStart }: { weekStart: string }) {
  const t = useT();
  const { branch } = usePharmacy();
  return (
    <ConfirmButton
      variant="outline"
      destructive={false}
      action={() => copyLastWeek(weekStart, branch.id)}
      title={t("roster.copyLastWeek")}
      body={t("roster.copyLastWeekBody")}
      confirmLabel={t("roster.copyLastWeek")}
    >
      <Copy />
      {t("roster.copyLastWeek")}
    </ConfirmButton>
  );
}
