"use client";

import { useState } from "react";
import { Field, Input, Select } from "@/components/ui/form";
import { useT } from "@/i18n/client";
import { formatClock, type Span } from "@/lib/roster";
import { spanText } from "@/lib/roster-calendar";
import { shiftNameOf, type DayChoice, type ShiftName } from "@/lib/schedule";

/**
 * What one person does on a day: one of the day's shifts, other times or a
 * day off. `names` are the form fields. "keep" is offered when the present
 * state is something this form does not set (several shifts, leave).
 */
export function DayChoiceField({
  id,
  label,
  times,
  present,
  keep,
  names,
  error,
}: {
  id: string;
  label: string;
  /** The day's shifts; null when the branch is closed. */
  times: Record<ShiftName, Span> | null;
  present: Span[];
  keep?: string;
  names: { choice: string; start: string; end: string };
  error?: string;
}) {
  const t = useT();
  const now = present.length === 1 ? present[0] : null;
  const initial: DayChoice | "keep" = keep ? "keep" : now ? (shiftNameOf(now, times) ?? "other") : "off";
  const [choice, setChoice] = useState<DayChoice | "keep">(initial);
  const same = (a: ShiftName, b: ShiftName) => times && times[a].start === times[b].start && times[a].end === times[b].end;
  const named: { value: ShiftName; label: string }[] = times
    ? [
        ...(same("morning", "full")
          ? []
          : [
              { value: "morning" as const, label: t("schedule.morning") },
              { value: "evening" as const, label: t("schedule.evening") },
            ]),
        { value: "full" as const, label: t("schedule.allDay") },
      ]
    : [];
  return (
    <div className="grid gap-3">
      <Field label={label} htmlFor={id} error={error}>
        <Select id={id} name={names.choice} value={choice} onChange={(e) => setChoice(e.target.value as DayChoice)}>
          {keep && <option value="keep">{keep}</option>}
          {named.map((o) => (
            <option key={o.value} value={o.value}>
              {t("schedule.shiftTime", { shift: o.label, time: spanText(times![o.value]) })}
            </option>
          ))}
          <option value="other">{t("schedule.otherTimes")}</option>
          <option value="off">{t("schedule.dayOff")}</option>
        </Select>
      </Field>
      {choice === "other" && (
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("schedule.start")} htmlFor={`${id}-start`}>
            <Input id={`${id}-start`} name={names.start} type="time" defaultValue={formatClock((now ?? times?.morning)?.start ?? 540)} required />
          </Field>
          <Field label={t("schedule.end")} htmlFor={`${id}-end`}>
            <Input id={`${id}-end`} name={names.end} type="time" defaultValue={formatClock((now ?? times?.morning)?.end ?? 1020)} required />
          </Field>
        </div>
      )}
    </div>
  );
}
