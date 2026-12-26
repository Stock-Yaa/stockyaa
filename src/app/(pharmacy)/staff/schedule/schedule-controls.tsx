"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { useFormat } from "@/components/pharmacy-context";
import { Button } from "@/components/ui/button";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { useFormAction } from "@/components/ui/use-form-action";
import { useT } from "@/i18n/client";
import type { ActionState } from "@/lib/action";
import { weekdayOf, type Span } from "@/lib/roster";
import { PAINTED, paint, spanText } from "@/lib/roster-calendar";
import type { ShiftName } from "@/lib/schedule";
import { DAY_SHORT, WEEKDAY_LABEL } from "@/lib/staff-labels";
import { cn } from "@/lib/utils";
import { saveScheduleDay } from "./actions";
import { DayChoiceField } from "./day-choice";

/** A button that runs a server action at once, with a toast for the answer. */
export function ActionButton({
  action,
  busyLabel,
  children,
  ...props
}: Omit<React.ComponentProps<typeof Button>, "onClick" | "action"> & { action: () => Promise<ActionState>; busyLabel?: string }) {
  const t = useT();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      {...props}
      disabled={pending || props.disabled}
      onClick={() =>
        startTransition(async () => {
          const result = await action();
          if (result?.ok) {
            if (result.message) toast.success(result.message);
          } else toast.error(result?.message ?? t("common.somethingWrong"));
        })
      }
    >
      {pending && busyLabel ? busyLabel : children}
    </Button>
  );
}

export type BoardCell = {
  id: string;
  name: string;
  color: number;
  state: "work" | "off" | "leave" | "away" | "none";
  shifts: Span[];
  /** Asked for this day off and works. */
  missed: boolean;
};

export type BoardDay = {
  day: string;
  /** In the schedule; other days only fill the weeks. */
  inside: boolean;
  holiday: string | null;
  closed: boolean;
  times: Record<ShiftName, Span> | null;
  cells: BoardCell[];
  problems: { text: string; over: boolean }[];
};

/** The month with everyone's shifts; a day opens a form to change it. */
export function ScheduleBoard({ month, days, approved }: { month: string; days: BoardDay[]; approved: boolean }) {
  const t = useT();
  const [openDay, setOpenDay] = useState<string | null>(null);
  const shown = days.find((d) => d.day === openDay && d.inside);
  return (
    <>
      <div className="grid gap-px overflow-hidden rounded-xl border border-border bg-border md:grid-cols-7" data-schedule-board>
        {[1, 2, 3, 4, 5, 6, 0].map((d) => (
          <div key={d} className="hidden bg-muted px-2.5 py-2 text-xs font-medium text-muted-foreground md:block">
            {t(DAY_SHORT[d])}
          </div>
        ))}
        {days.map((day) => {
          if (!day.inside) {
            return (
              <div key={day.day} className="hidden bg-muted px-2.5 py-2 text-xs text-muted-foreground md:block">
                {Number(day.day.slice(8))}
              </div>
            );
          }
          return (
            <button
              key={day.day}
              type="button"
              onClick={() => setOpenDay(day.day)}
              data-schedule-day={day.day}
              className={cn(
                "flex flex-col items-stretch text-left md:min-h-28",
                day.holiday ? "bg-holiday-soft" : "bg-card",
                "hover:brightness-98 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring dark:hover:brightness-125",
              )}
            >
              <span
                className={cn("flex min-h-8 items-center gap-2 px-2.5 py-1 text-xs", day.holiday && "bg-holiday text-holiday-foreground")}
              >
                <b className="font-semibold tabular-nums">
                  <span className="md:hidden">{t(DAY_SHORT[weekdayOf(day.day)])} </span>
                  {Number(day.day.slice(8))}
                </b>
                <span className="min-w-0 truncate" title={day.holiday ?? undefined}>
                  {day.holiday}
                </span>
              </span>
              <span className="flex flex-col gap-1 px-2 pt-0.5 pb-2 text-xs max-md:text-sm">
                {day.closed && <span className="px-1.5 text-muted-foreground">{t("roster.closed")}</span>}
                {day.cells.map((cell) => (
                  <Cell key={cell.id} cell={cell} closed={day.closed} />
                ))}
                {day.problems.map((p) => (
                  <span
                    key={p.text}
                    className={cn(
                      "rounded-md px-1.5 py-0.5 font-semibold tabular-nums",
                      p.over ? "bg-warning/15 text-warning" : "bg-gap text-gap-foreground",
                    )}
                    data-schedule-gap
                  >
                    {p.text}
                  </span>
                ))}
                {day.cells
                  .filter((c) => c.missed)
                  .map((c) => (
                    <span key={c.id} className="px-1.5 text-warning" data-missed-wish={c.name}>
                      {t("schedule.askedOff", { name: c.name })}
                    </span>
                  ))}
              </span>
            </button>
          );
        })}
      </div>
      {shown && <DayDialog key={shown.day} month={month} day={shown} approved={approved} onClose={() => setOpenDay(null)} />}
    </>
  );
}

function Cell({ cell, closed }: { cell: BoardCell; closed: boolean }) {
  const t = useT();
  if (cell.state === "none" || (closed && cell.state === "off")) return null;
  if (cell.state === "work") {
    return (
      <span
        style={paint(cell.color)}
        className={cn("flex min-h-6 flex-wrap items-center justify-between gap-x-1.5 rounded-md px-1.5 py-0.5", PAINTED)}
        data-cell={`${cell.name}|work`}
      >
        <span className="max-w-full truncate font-semibold">{cell.name}</span>
        {cell.shifts.map((s) => (
          <span key={s.start} className="whitespace-nowrap tabular-nums">
            {spanText(s)}
          </span>
        ))}
      </span>
    );
  }
  return (
    <span
      className={cn(
        "flex min-h-6 items-center justify-between gap-x-1.5 rounded-md px-1.5 py-0.5",
        cell.state === "leave" ? "bg-leave text-leave-foreground" : "text-muted-foreground",
      )}
      data-cell={`${cell.name}|${cell.state}`}
    >
      <span className="truncate">{cell.name}</span>
      <span className="whitespace-nowrap">
        {t(cell.state === "leave" ? "schedule.onLeave" : cell.state === "away" ? "schedule.otherBranch" : "schedule.off")}
      </span>
    </span>
  );
}

function DayDialog({ month, day, approved, onClose }: { month: string; day: BoardDay; approved: boolean; onClose: () => void }) {
  const t = useT();
  const f = useFormat();
  const { onSubmit, pending, errors } = useFormAction(saveScheduleDay, { onSuccess: onClose });
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={`${t(WEEKDAY_LABEL[weekdayOf(day.day)])} ${f.day(day.day)}`}
      description={day.holiday ? t("roster.publicHolidayNamed", { name: day.holiday }) : undefined}
    >
      <form onSubmit={onSubmit} className="grid gap-4">
        <input type="hidden" name="month" value={month} />
        <input type="hidden" name="day" value={day.day} />
        <input type="hidden" name="approved" value={String(approved)} />
        {day.cells
          .filter((c) => c.state !== "none")
          .map((c) => (
            <DayChoiceField
              key={c.id}
              id={`choice-${c.id}`}
              label={c.name}
              times={day.times}
              present={c.shifts}
              keep={
                c.state === "leave"
                  ? t("schedule.onLeave")
                  : c.state === "away"
                    ? t("schedule.otherBranch")
                    : c.shifts.length > 1
                      ? t("schedule.asNow", { time: c.shifts.map(spanText).join(", ") })
                      : undefined
              }
              names={{ choice: `choice_${c.id}`, start: `start_${c.id}`, end: `end_${c.id}` }}
              error={errors[c.id]}
            />
          ))}
        <ModalFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={pending}>
            {t("common.save")}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  );
}
