"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { useFormat } from "@/components/pharmacy-context";
import { Button } from "@/components/ui/button";
import { Badge, Card } from "@/components/ui/card";
import { Field, Select, Textarea } from "@/components/ui/form";
import type { LeaveKind, RequestLeaveKind, RequestStatus, ShiftPref } from "@/db/schema";
import { useT } from "@/i18n/client";
import { plusDays, weekdayOf } from "@/lib/roster";
import { dayListText } from "@/lib/roster-calendar";
import { DAY_SHORT, LEAVE_LABEL } from "@/lib/staff-labels";
import { cn } from "@/lib/utils";
import { sendWishes } from "./actions";

const WEEK = [1, 2, 3, 4, 5, 6, 0];
const daysOf = (from: string, to: string) => {
  const days: string[] = [];
  for (let day = from; day <= to; day = plusDays(day, 1)) days.push(day);
  return days;
};

type Sent = { pref: ShiftPref; otDays: number[]; daysOff: string[]; note: string };

/** Days off, leave, preferred shift and overtime for a month, sent together. */
export function WishesForm({
  month,
  days,
  daysOffLimit,
  shiftTimes,
  kinds,
  approvedLeave,
  requests,
  sent,
}: {
  month: string;
  days: { day: string; holiday: string | null; closed: boolean; past: boolean }[];
  daysOffLimit: number;
  shiftTimes: { morning: string; evening: string } | null;
  kinds: { kind: RequestLeaveKind; afterMonths: number | null; paid: { left: number; of: number } | null }[];
  approvedLeave: Record<string, LeaveKind>;
  requests: { kind: RequestLeaveKind; startDate: string; endDate: string; status: RequestStatus }[];
  sent: Sent | null;
}) {
  const t = useT();
  const f = useFormat();
  const [pending, startTransition] = useTransition();
  const [mode, setMode] = useState<"off" | "leave">("off");
  const [kind, setKind] = useState<RequestLeaveKind>((kinds.find((k) => k.afterMonths === null) ?? kinds[0]).kind);
  const [off, setOff] = useState<string[]>(sent?.daysOff ?? []);
  const [leave, setLeave] = useState<Record<string, RequestLeaveKind>>(() =>
    Object.fromEntries(
      requests.filter((r) => r.status === "waiting").flatMap((r) => daysOf(r.startDate, r.endDate).map((day) => [day, r.kind] as const)),
    ),
  );
  const [pref, setPref] = useState<ShiftPref>(sent?.pref ?? "any");
  const [otDays, setOtDays] = useState<number[]>(sent?.otDays ?? []);
  const [overtime, setOvertime] = useState((sent?.otDays.length ?? 0) > 0);
  const [note, setNote] = useState(sent?.note ?? "");
  const [edited, setEdited] = useState(false);

  const change = (run: () => void) => {
    run();
    setEdited(true);
  };
  const tap = (day: string) => {
    const isOff = off.includes(day);
    const isLeave = day in leave;
    if (mode === "off" && !isOff && off.length >= daysOffLimit) {
      toast.error(t("schedule.tooManyDaysOff", { count: daysOffLimit }));
      return;
    }
    change(() => {
      setOff(mode === "off" && !isOff ? [...off, day].sort() : off.filter((d) => d !== day));
      const rest = { ...leave };
      delete rest[day];
      setLeave(mode === "leave" && !isLeave ? { ...rest, [day]: kind } : rest);
    });
  };
  const send = () =>
    startTransition(async () => {
      const result = await sendWishes({ month, pref, otDays: overtime ? otDays : [], daysOff: off, leave, note });
      if (result?.ok) {
        setEdited(false);
        toast.success(result.message);
      } else toast.error(result?.message ?? t("common.somethingWrong"));
    });

  const text = (list: string[]) => (list.length > 0 ? dayListText([...list].sort(), f.dayShort, t) : t("schedule.none"));
  const leaveOf = (all: Record<string, LeaveKind>, k: LeaveKind) => Object.keys(all).filter((d) => all[d] === k);
  const approvedKinds = [...new Set(Object.values(approvedLeave))];
  const lead = (weekdayOf(days[0].day) + 6) % 7;
  const waitingBadge = !edited && sent !== null;

  return (
    <div className="grid gap-4">
      <Card className="grid gap-3.5 p-4">
        <h2 className="text-lg font-semibold">{t("schedule.part1")}</h2>
        <Choices
          value={mode}
          onPick={setMode}
          options={[
            { value: "off", label: t("schedule.dayOff"), hint: t("schedule.perMonth", { count: daysOffLimit }) },
            { value: "leave", label: t("schedule.leave"), hint: t("schedule.usesLeaveDays") },
          ]}
        />
        {mode === "leave" && (
          <Field label={t("schedule.leaveType")} htmlFor="leave-kind">
            <Select id="leave-kind" value={kind} onChange={(e) => setKind(e.target.value as RequestLeaveKind)}>
              {kinds.map((k) => (
                <option key={k.kind} value={k.kind} disabled={k.afterMonths !== null}>
                  {k.afterMonths === null
                    ? t(LEAVE_LABEL[k.kind])
                    : t("schedule.afterMonths", { kind: t(LEAVE_LABEL[k.kind]), months: k.afterMonths })}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <p className="text-sm">{mode === "off" ? t("schedule.tapDaysOff", { count: daysOffLimit }) : t("schedule.tapLeave")}</p>
        <div className="grid grid-cols-7 gap-1">
          {WEEK.map((d) => (
            <span key={d} className="py-1 text-center text-xs text-muted-foreground">
              {t(DAY_SHORT[d])}
            </span>
          ))}
          {Array.from({ length: lead }, (_, i) => (
            <span key={`lead-${i}`} />
          ))}
          {days.map(({ day, holiday, closed, past }) => {
            const isOff = off.includes(day);
            const leaveKind = approvedLeave[day] ?? leave[day];
            return (
              <button
                key={day}
                type="button"
                onClick={() => tap(day)}
                disabled={past || closed || day in approvedLeave}
                aria-pressed={isOff || leaveKind !== undefined}
                aria-label={[f.day(day), holiday, leaveKind ? t(LEAVE_LABEL[leaveKind]) : isOff ? t("schedule.dayOff") : closed ? t("roster.closed") : ""]
                  .filter(Boolean)
                  .join(", ")}
                data-wish-day={day}
                className={cn(
                  "min-h-11.5 rounded-lg border text-[0.95rem] font-medium tabular-nums focus-visible:outline-2 focus-visible:outline-ring",
                  leaveKind
                    ? "border-leave-border bg-leave text-leave-foreground"
                    : isOff
                      ? "border-foreground bg-foreground text-background"
                      : holiday
                        ? "border-holiday bg-holiday text-holiday-foreground"
                        : "border-border bg-card",
                  (past || closed) && "opacity-40",
                )}
              >
                {Number(day.slice(8))}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
          {[
            ["bg-foreground", t("schedule.dayOff")],
            ["border border-leave-border bg-leave", t("schedule.leave")],
            ["bg-holiday", t("schedule.publicHoliday")],
          ].map(([className, label]) => (
            <span key={label} className="inline-flex items-center gap-1.5">
              <span className={cn("size-3.5 rounded", className)} aria-hidden />
              {label}
            </span>
          ))}
        </div>
        <div className="grid gap-1.5 text-sm tabular-nums" data-wish-summary>
          <p>
            <b className="font-semibold">{t("schedule.myDaysOff")}</b>{" "}
            {t("schedule.ofDays", { days: text(off), count: off.length, of: daysOffLimit })}
          </p>
          {approvedKinds.map((k) => (
            <LeaveLine key={`approved-${k}`} label={t(LEAVE_LABEL[k])} days={text(leaveOf(approvedLeave, k))} status="approved" />
          ))}
          {kinds
            .filter((k) => leaveOf(leave, k.kind).length > 0)
            .map((k) => (
              <LeaveLine
                key={k.kind}
                label={t(LEAVE_LABEL[k.kind])}
                days={text(leaveOf(leave, k.kind))}
                status={waitingBadge ? "waiting" : null}
              />
            ))}
          {requests
            .filter((r) => r.status === "rejected" && !daysOf(r.startDate, r.endDate).some((d) => d in leave))
            .map((r) => (
              <LeaveLine
                key={`rejected-${r.startDate}`}
                label={t(LEAVE_LABEL[r.kind])}
                days={text(daysOf(r.startDate, r.endDate))}
                status="rejected"
              />
            ))}
          {kinds
            .filter((k) => k.paid && k.afterMonths === null && (leaveOf(leave, k.kind).length > 0 || (mode === "leave" && kind === k.kind)))
            .map((k) => (
              <p key={`paid-${k.kind}`} className="text-muted-foreground">
                {t("schedule.paidLeft", {
                  kind: t(LEAVE_LABEL[k.kind]),
                  left: f.number(Math.max(0, k.paid!.left - leaveOf(leave, k.kind).length)),
                  of: f.number(k.paid!.of),
                })}
              </p>
            ))}
        </div>
      </Card>

      <Card className="grid gap-3.5 p-4">
        <h2 className="text-lg font-semibold">{t("schedule.part2")}</h2>
        <Choices
          value={pref}
          onPick={(v) => change(() => setPref(v))}
          options={[
            { value: "morning", label: t("schedule.morning"), hint: shiftTimes?.morning },
            { value: "evening", label: t("schedule.evening"), hint: shiftTimes?.evening },
            { value: "any", label: t("schedule.either"), hint: t("schedule.noPreference") },
          ]}
        />
      </Card>

      <Card className="grid gap-3.5 p-4">
        <h2 className="text-lg font-semibold">{t("schedule.part3")}</h2>
        <p className="text-sm">{t("schedule.askOvertime")}</p>
        <Choices
          value={overtime ? "yes" : "no"}
          onPick={(v) =>
            change(() => {
              setOvertime(v === "yes");
              if (v === "yes" && otDays.length === 0) setOtDays([0, 1, 2, 3, 4, 5, 6]);
            })
          }
          options={[
            { value: "yes", label: t("schedule.yes") },
            { value: "no", label: t("schedule.no") },
          ]}
        />
        {overtime && (
          <>
            <p className="text-sm">{t("schedule.whichDays")}</p>
            <div className="grid grid-cols-7 gap-1">
              {WEEK.map((d) => {
                const on = otDays.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    data-ot-day={d}
                    onClick={() => change(() => setOtDays(on ? otDays.filter((x) => x !== d) : [...otDays, d]))}
                    className={cn(
                      "min-h-11.5 rounded-lg border text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring",
                      on ? "border-foreground bg-foreground text-background" : "border-border bg-card",
                    )}
                  >
                    {t(DAY_SHORT[d])}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </Card>

      <Card className="grid gap-2 p-4">
        <label htmlFor="wish-note" className="text-lg font-semibold">
          {t("schedule.part4")}
        </label>
        <Textarea
          id="wish-note"
          value={note}
          maxLength={300}
          rows={3}
          placeholder={t("schedule.notePlaceholder")}
          onChange={(e) => change(() => setNote(e.target.value))}
        />
      </Card>

      <Button onClick={send} disabled={pending} className="h-12 text-base" data-send-wishes>
        {t(sent ? "schedule.sendAgain" : "schedule.send")}
      </Button>
      <p className="text-sm text-muted-foreground" data-sent-state>
        {t(sent ? (edited ? "schedule.changedNotSent" : "schedule.sentHint") : "schedule.notSentYet")}
      </p>
    </div>
  );
}

function LeaveLine({ label, days, status }: { label: string; days: string; status: RequestStatus | null }) {
  return (
    <p>
      <b className="font-semibold">{label}:</b> {days} {status && <StatusBadge status={status} />}
    </p>
  );
}

export function StatusBadge({ status }: { status: RequestStatus }) {
  const t = useT();
  if (status === "waiting") return <Badge tone="warning">{t("schedule.waiting")}</Badge>;
  return status === "approved" ? (
    <Badge tone="success">{t("schedule.approved")}</Badge>
  ) : (
    <Badge tone="danger">{t("schedule.rejected")}</Badge>
  );
}

function Choices<V extends string>({
  value,
  onPick,
  options,
}: {
  value: V;
  onPick: (value: V) => void;
  options: { value: V; label: string; hint?: string }[];
}) {
  return (
    <div className="grid auto-cols-fr grid-flow-col gap-1.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          data-choice={o.value}
          onClick={() => onPick(o.value)}
          className={cn(
            "min-h-12 rounded-lg border px-2 py-1.5 text-[0.95rem] leading-tight font-medium focus-visible:outline-2 focus-visible:outline-ring",
            value === o.value ? "border-primary bg-accent ring-1 ring-primary" : "border-input bg-card",
          )}
        >
          {o.label}
          {o.hint && <span className="mt-0.5 block text-xs font-normal text-muted-foreground tabular-nums">{o.hint}</span>}
        </button>
      ))}
    </div>
  );
}
