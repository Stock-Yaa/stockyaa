"use client";

import { useState } from "react";
import { useFormat } from "@/components/pharmacy-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/form";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { useFormAction } from "@/components/ui/use-form-action";
import type { RequestStatus } from "@/db/schema";
import { useT } from "@/i18n/client";
import { weekdayOf, type Span } from "@/lib/roster";
import { spanText } from "@/lib/roster-calendar";
import type { ShiftName } from "@/lib/schedule";
import { DAY_SHORT } from "@/lib/staff-labels";
import { cn } from "@/lib/utils";
import { DayChoiceField } from "../schedule/day-choice";
import { requestChange } from "./actions";
import { StatusBadge } from "./wishes-form";

export type MyDay = {
  day: string;
  /** `branch`: its name when it is not the person's main one. */
  shifts: (Span & { branch: string | null })[];
  /** The branch a change is asked of. */
  branchId: string;
  leave: string | null;
  holiday: string | null;
  times: Record<ShiftName, Span> | null;
  /** They asked for this day off: why it did not fit. */
  missed: string | null;
  asked: { status: RequestStatus; time: string } | null;
};

/** The person's month, day by day, with a way to ask for a change. */
export function MySchedule({ days, today }: { days: MyDay[]; today: string }) {
  const t = useT();
  const [asking, setAsking] = useState<MyDay | null>(null);
  // Past days start hidden while there are days to come.
  const [earlier, setEarlier] = useState(false);
  const canHide = !earlier && days.some((d) => d.day < today) && days.some((d) => d.day >= today);
  const shown = canHide ? days.filter((d) => d.day >= today) : days;
  return (
    <Card className="p-4">
      <p className="text-sm">{t("schedule.needChange")}</p>
      {canHide && (
        <Button variant="ghost" className="mt-2 min-h-11 w-full text-primary" onClick={() => setEarlier(true)} data-show-earlier>
          {t("roster.showEarlier")}
        </Button>
      )}
      <ul className="mt-3">
        {shown.map((d) => (
          <li
            key={d.day}
            data-my-day={d.day}
            className={cn("flex items-center gap-3 border-t border-border py-2.5", d.day < today && "text-muted-foreground")}
          >
            <span className="w-12 shrink-0">
              <span className={cn("block text-sm", d.day === today ? "font-semibold text-primary" : "text-muted-foreground")}>
                {t(DAY_SHORT[weekdayOf(d.day)])}
              </span>
              <b className="text-lg leading-tight font-semibold tabular-nums">{Number(d.day.slice(8))}</b>
            </span>
            <span className="min-w-0 flex-1 text-sm">
              {d.shifts.length > 0 ? (
                d.shifts.map((s) => (
                  <b key={s.start} className="block text-[0.95rem] font-semibold tabular-nums">
                    {spanText(s)}
                    {s.branch && <span className="font-normal text-muted-foreground"> {s.branch}</span>}
                  </b>
                ))
              ) : (
                <b className="block text-[0.95rem] font-semibold">{d.leave ?? t("schedule.dayOff")}</b>
              )}
              {d.holiday && <span className="block">{t("roster.publicHolidayNamed", { name: d.holiday })}</span>}
              {d.missed && <span className="block text-muted-foreground">{t("schedule.youAskedOff", { why: d.missed })}</span>}
              {d.asked && (
                <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                  {t("schedule.youAsked", { time: d.asked.time })} <StatusBadge status={d.asked.status} />
                </span>
              )}
            </span>
            {d.day >= today && !d.leave && d.asked?.status !== "waiting" && (
              <Button variant="outline" className="min-h-11" onClick={() => setAsking(d)} data-ask-change={d.day}>
                {t("schedule.change")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {asking && <AskDialog key={asking.day} day={asking} onClose={() => setAsking(null)} />}
    </Card>
  );
}

function AskDialog({ day, onClose }: { day: MyDay; onClose: () => void }) {
  const t = useT();
  const f = useFormat();
  const { onSubmit, pending, errors } = useFormAction(requestChange, { onSuccess: onClose });
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={t("schedule.askChange", { day: `${t(DAY_SHORT[weekdayOf(day.day)])} ${f.day(day.day)}` })}
      description={day.holiday ? t("roster.publicHolidayNamed", { name: day.holiday }) : undefined}
    >
      <form onSubmit={onSubmit} className="grid gap-4">
        <input type="hidden" name="day" value={day.day} />
        <input type="hidden" name="branchId" value={day.branchId} />
        <DayChoiceField
          id="ask-choice"
          label={t("schedule.iWouldLike")}
          times={day.times}
          present={day.shifts}
          names={{ choice: "choice", start: "startsAt", end: "endsAt" }}
          error={errors.choice}
        />
        <Field label={t("schedule.reason")} htmlFor="ask-reason">
          <Input id="ask-reason" name="reason" maxLength={200} />
        </Field>
        <ModalFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={pending}>
            {t("schedule.sendRequest")}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  );
}
