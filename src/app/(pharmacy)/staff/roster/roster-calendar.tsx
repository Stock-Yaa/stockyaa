"use client";

import { Plus, TriangleAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useFormat } from "@/components/pharmacy-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useT } from "@/i18n/client";
import { DAY_MINUTES, formatClock, hoursText, plusDays, weekdayOf, type Span } from "@/lib/roster";
import { isEmptyDay, issueText, laneLayout, PAINTED, paint, problemText, spanText, type CalendarDay, type CalendarShift } from "@/lib/roster-calendar";
import { DAY_SHORT, KIND_LABEL, LEAVE_LABEL, WEEKDAY_LABEL } from "@/lib/staff-labels";
import { cn } from "@/lib/utils";
import { ShiftDialog, newShift, type Shared, type ShiftValues } from "./roster-forms";
import type { CheckItem } from "./view";

type Issue = CalendarDay["issues"][number];

export type CalendarPerson = { key: string; name: string; color: number; days: number; minutes: number };

/** Height of an hour in the week view, and the room above the first line. */
const HOUR = 46;
const PAD = 9;

const DIMMED = "bg-muted text-muted-foreground";
const FOCUS = "focus-visible:outline-2 focus-visible:outline-ring";

/** Red for what still needs someone, amber for too many people, grey for the rest. */
const issueTone = (issue: Issue) =>
  issue.state !== "now" ? "text-muted-foreground" : issue.over ? "bg-warning/15 text-warning" : "bg-gap font-semibold text-gap-foreground";

/**
 * The roster as a month or a week (a day-by-day list on phones). A day opens
 * its details; managers add and edit shifts there. Without `shared` it is
 * read-only: someone's own roster.
 */
export function RosterCalendar({
  mode,
  days,
  today,
  people,
  checks = [],
  shared,
  breakRule,
}: {
  mode: "week" | "month";
  days: CalendarDay[];
  today: string;
  people: CalendarPerson[];
  checks?: CheckItem[];
  shared?: Shared;
  /** The unpaid break of a shift made from a gap longer than this. */
  breakRule?: { afterMinutes: number; minutes: number };
}) {
  const t = useT();
  const f = useFormat();
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [who, setWho] = useState<string | null>(null);
  const [editing, setEditing] = useState<ShiftValues | null>(null);
  const shownDay = days.find((d) => d.inside && d.day === openDay) ?? null;
  const dialogOpen = editing !== null;

  useEffect(() => {
    if (!openDay || dialogOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpenDay(null);
      document.querySelector<HTMLElement>(`[data-month-day="${openDay}"]`)?.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [openDay, dialogOpen]);

  const shortDay = (day: string) => `${t(DAY_SHORT[weekdayOf(day)])} ${f.dayShort(day)}`;
  const edit = (s: CalendarShift) =>
    shared
      ? setEditing({
          id: s.id,
          person: s.person,
          day: s.day,
          startsAt: s.startsAt,
          endsAt: s.endsAt,
          breakMinutes: s.breakMinutes,
          kind: s.kind,
          note: s.note,
        })
      : setOpenDay(s.day);
  const add = (day: string, preset: { person?: string; span?: Span } = {}) => {
    if (!shared) return;
    const { span, person } = preset;
    setEditing(
      newShift(shared, {
        // Opening hours can run past midnight: that part belongs to the next day.
        day: span ? plusDays(day, Math.floor(span.start / DAY_MINUTES)) : day,
        ...(person ? { person } : {}),
        ...(span
          ? {
              startsAt: formatClock(span.start),
              endsAt: formatClock(span.end),
              breakMinutes: breakRule && span.end - span.start > breakRule.afterMinutes ? breakRule.minutes : 0,
            }
          : {}),
      }),
    );
  };

  const ctx: Ctx = {
    t,
    today,
    canEdit: !!shared,
    shortDay,
    painted: (person) => (who && who !== person ? DIMMED : PAINTED),
    edit,
    add,
    open: setOpenDay,
    openDay,
  };
  const toFill = days
    .filter((d) => d.inside)
    .flatMap((d) => d.issues.filter((i) => i.state === "now" && !i.over).map((issue) => ({ day: d.day, issue })));

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {people.map((p) => (
          <button
            key={p.key}
            type="button"
            aria-pressed={who === p.key}
            onClick={() => setWho(who === p.key ? null : p.key)}
            style={paint(p.color)}
            className={cn(
              "inline-flex min-h-10 items-center gap-2 rounded-lg border border-(--p-line) px-3 py-1.5 text-sm",
              PAINTED,
              FOCUS,
              who === p.key && "border-(--p-fg) ring-1 ring-(--p-fg)",
            )}
            data-person={p.name}
          >
            <span className="font-semibold">{p.name}</span>
            <span className="tabular-nums">
              {t("roster.dayCount", { count: p.days })},{" "}
              {t("roster.hoursShort", { hours: hoursText(p.minutes) })}
            </span>
          </button>
        ))}
        <span className="inline-flex items-center gap-2 px-2 text-sm text-muted-foreground">
          <span className="h-3.5 w-4.5 rounded bg-holiday" />
          {t("roster.publicHoliday")}
        </span>
        {toFill.length > 0 && (
          <button
            type="button"
            onClick={() => setOpenDay(toFill[0].day)}
            className={cn(
              "inline-flex min-h-10 w-full items-center gap-2 rounded-lg border border-gap-border bg-gap px-3 py-1.5 text-left text-sm font-medium text-gap-foreground tabular-nums md:ml-auto md:w-auto",
              FOCUS,
            )}
            data-gap-alert
          >
            <TriangleAlert className="size-4 shrink-0" />
            {t("roster.gapsToFill", {
              count: toFill.length,
              first: `${shortDay(toFill[0].day)}, ${spanText(toFill[0].issue)}`,
            })}
          </button>
        )}
      </div>

      <div className="hidden md:block">
        {mode === "month" ? <MonthGrid days={days} ctx={ctx} /> : <WeekGrid days={days} ctx={ctx} />}
      </div>
      <PhoneList days={days.filter((d) => d.inside)} ctx={ctx} />

      {shared && <Checks checks={checks} ctx={ctx} />}
      {shownDay && <DayPanel key={shownDay.day} day={shownDay} ctx={ctx} onClose={() => setOpenDay(null)} />}
      {editing && shared && (
        <ShiftDialog
          key={`${editing.id ?? "new"}|${editing.day}|${editing.startsAt}|${editing.person}`}
          shared={shared}
          initial={editing}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

type Ctx = {
  t: ReturnType<typeof useT>;
  today: string;
  canEdit: boolean;
  shortDay: (day: string) => string;
  /** The person's colour, or grey while someone else is picked out. */
  painted: (person: string) => string;
  edit: (shift: CalendarShift) => void;
  add: (day: string, preset?: { person?: string; span?: Span }) => void;
  open: (day: string) => void;
  openDay: string | null;
};

const timeOf = (s: Pick<CalendarShift, "startsAt" | "endsAt">) => `${s.startsAt}–${s.endsAt}`;
const dayNumber = (day: string) => Number(day.slice(8, 10));

function MonthGrid({ days, ctx }: { days: CalendarDay[]; ctx: Ctx }) {
  const { t, today } = ctx;
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-border">
      <div className="grid min-w-[56rem] grid-cols-7 gap-px" data-month-grid>
        {[1, 2, 3, 4, 5, 6, 0].map((d) => (
          <div key={d} className="bg-muted px-2.5 py-2 text-xs font-medium text-muted-foreground">
            {t(DAY_SHORT[d])}
          </div>
        ))}
        {days.map((day) => {
          const head = (
            <span
              className={cn(
                "flex min-h-8.5 items-center gap-1.5 px-2 py-1",
                day.holiday && "bg-holiday text-holiday-foreground",
              )}
            >
              <span
                className={cn(
                  "inline-flex h-6.5 min-w-6.5 items-center justify-center rounded-full text-sm font-semibold tabular-nums",
                  day.day === today && "bg-primary text-primary-foreground",
                )}
              >
                {dayNumber(day.day)}
              </span>
              <span
                className={cn("min-w-0 truncate text-xs font-semibold", !day.holiday && "text-primary")}
                title={day.holiday ?? undefined}
              >
                {day.holiday ?? (day.day === today ? t("roster.today") : "")}
              </span>
            </span>
          );
          const cell = "flex min-h-30 flex-col items-stretch text-left";
          if (!day.inside) {
            return (
              <div key={day.day} className={cn(cell, "bg-muted text-muted-foreground")}>
                {head}
              </div>
            );
          }
          return (
            <button
              key={day.day}
              type="button"
              onClick={() => ctx.open(day.day)}
              aria-expanded={ctx.openDay === day.day}
              data-month-day={day.day}
              className={cn(
                cell,
                day.holiday ? "bg-holiday-soft" : "bg-card",
                "hover:brightness-98 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring dark:hover:brightness-125",
                ctx.openDay === day.day && "ring-2 ring-primary ring-inset",
              )}
            >
              {head}
              <span className="flex flex-col gap-1 px-2 pt-1 pb-2 text-xs">
                {day.shifts.map((s) => (
                  <span
                    key={s.id}
                    style={paint(s.color)}
                    className={cn("flex min-h-6 flex-wrap items-center justify-between gap-x-1.5 rounded-md px-1.5 py-0.5", ctx.painted(s.person))}
                    data-shift={`${s.title}|${s.day}`}
                  >
                    <span className="max-w-full truncate font-semibold">{s.title}</span>
                    <span className="whitespace-nowrap tabular-nums">{timeOf(s)}</span>
                  </span>
                ))}
                {day.leave.map((l) => (
                  <span key={l.person} className="rounded-md border border-dashed border-input px-1.5 py-0.5 text-muted-foreground">
                    {l.title}: {t(LEAVE_LABEL[l.kind])}
                  </span>
                ))}
                {day.closed && <span className="px-1.5 text-muted-foreground">{t("roster.closed")}</span>}
                {day.issues.map((issue) => (
                  <span
                    key={issue.start}
                    className={cn("rounded-md px-1.5 py-0.5 tabular-nums", issueTone(issue))}
                    data-issue={issue.state}
                  >
                    {issueText(issue, t)}
                  </span>
                ))}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function WeekGrid({ days, ctx }: { days: CalendarDay[]; ctx: Ctx }) {
  const { t, today } = ctx;
  const spans: Span[] = days.flatMap((d) => [...(d.open ? [d.open] : []), ...d.shifts]);
  const first = spans.length ? Math.floor(Math.min(...spans.map((s) => s.start)) / 60) * 60 : 8 * 60;
  const last = spans.length ? Math.ceil(Math.max(...spans.map((s) => s.end)) / 60) * 60 : 20 * 60;
  const hours = Array.from({ length: (last - first) / 60 + 1 }, (_, i) => first + i * 60);
  const height = ((last - first) / 60) * HOUR + PAD * 2;
  const box = (span: Span) => ({
    top: PAD + ((span.start - first) / 60) * HOUR + 1,
    height: Math.max(20, ((span.end - span.start) / 60) * HOUR - 3),
  });
  const layouts = days.map((d) => laneLayout(d.shifts));
  // Several people at work together still need room for their names.
  const lanes = Math.max(1, ...layouts.flat().map((p) => p.lanes));
  const columns = { gridTemplateColumns: `3.75rem repeat(7, minmax(${Math.max(7.5, lanes * 4.5)}rem, 1fr))` };
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card">
      <div className="grid min-w-[56rem]" style={columns} data-week-grid>
        <div className="border-b border-border bg-muted" />
        {days.map((day) => (
          <div
            key={day.day}
            className={cn(
              "min-h-14 border-b border-l border-border px-2.5 py-2",
              day.holiday ? "bg-holiday text-holiday-foreground" : "bg-muted",
              day.day === today && !day.holiday && "text-primary",
            )}
          >
            <button
              type="button"
              onClick={() => ctx.open(day.day)}
              data-month-day={day.day}
              className={cn("rounded text-left text-sm font-semibold hover:underline", FOCUS)}
            >
              {ctx.shortDay(day.day)}
            </button>
            <p className="text-xs font-semibold">{day.holiday ?? (day.day === today ? t("roster.today") : "")}</p>
            {day.closed && <p className="text-xs font-normal text-muted-foreground">{t("roster.closed")}</p>}
            {day.leave.map((l) => (
              <p key={l.person} className="text-xs font-normal text-foreground">
                {l.title}: {t(LEAVE_LABEL[l.kind])}
              </p>
            ))}
            {/* Gaps have their own block in the grid; the rest is about people who are there. */}
            {day.issues
              .filter((issue) => issue.problems[0] !== "gap")
              .map((issue) => (
                <p key={issue.start} className={cn("mt-1 rounded px-1 text-xs tabular-nums", issueTone(issue))} data-issue={issue.state}>
                  {issueText(issue, t)}
                </p>
              ))}
          </div>
        ))}
        <div className="relative" style={{ height }}>
          {hours.map((m) => (
            <span
              key={m}
              className="absolute right-2 text-xs leading-4.5 text-muted-foreground tabular-nums"
              style={{ top: ((m - first) / 60) * HOUR }}
            >
              {formatClock(m)}
            </span>
          ))}
        </div>
        {days.map((day, index) => (
          <div
            key={day.day}
            className={cn("relative border-l border-border", day.holiday && "bg-holiday-soft")}
            style={{ height }}
            data-week-day={day.day}
          >
            {hours.map((m) => (
              <div key={m} className="absolute inset-x-0 h-px bg-border/60" style={{ top: PAD + ((m - first) / 60) * HOUR }} />
            ))}
            {layouts[index].map(({ item: s, lane, lanes: n }) => (
              <button
                key={s.id}
                type="button"
                onClick={() => ctx.edit(s)}
                title={`${s.title} ${timeOf(s)}`}
                style={{
                  ...paint(s.color),
                  ...box(s),
                  left: `calc(${(lane * 100) / n}% + 3px)`,
                  width: `calc(${100 / n}% - 6px)`,
                }}
                className={cn(
                  "absolute flex flex-col items-start overflow-hidden rounded-lg border border-(--p-line) p-1.5 text-left text-xs",
                  ctx.painted(s.person),
                  FOCUS,
                )}
                data-shift={`${s.title}|${s.day}`}
              >
                <span className="max-w-full truncate font-semibold">{s.title}</span>
                <span className="tabular-nums">{timeOf(s)}</span>
                <span className="tabular-nums">{t("roster.hoursShort", { hours: hoursText(s.workMinutes) })}</span>
                {s.kind !== "normal" && <span className="font-medium">{t(KIND_LABEL[s.kind])}</span>}
              </button>
            ))}
            {day.issues
              .filter((issue) => issue.problems[0] === "gap")
              .map((issue) => {
                const small = issue.end - issue.start < 120;
                return (
                  <button
                    key={issue.start}
                    type="button"
                    onClick={() => ctx.add(day.day, { span: issue })}
                    aria-label={`${t("roster.addShift")}: ${ctx.shortDay(day.day)}, ${spanText(issue)}`}
                    style={box(issue)}
                    className={cn(
                      "absolute inset-x-[3px] flex flex-col justify-center overflow-hidden rounded-lg border border-dashed px-2 text-left text-xs",
                      issue.state === "now" ? "border-gap-border bg-gap text-gap-foreground" : "border-input bg-muted text-muted-foreground",
                      FOCUS,
                    )}
                    data-issue={issue.state}
                  >
                    {small ? (
                      <span className="truncate font-semibold tabular-nums">{issueText(issue, t)}</span>
                    ) : (
                      <>
                        <span className="font-semibold">{issue.allDay ? issueText(issue, t) : t("roster.noOne")}</span>
                        <span className="tabular-nums">{spanText(issue)}</span>
                        <span>+ {t("roster.addShift")}</span>
                      </>
                    )}
                  </button>
                );
              })}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Phones: one row per day. In the current period earlier days start hidden. */
function PhoneList({ days, ctx }: { days: CalendarDay[]; ctx: Ctx }) {
  const { t, today } = ctx;
  const [earlier, setEarlier] = useState(false);
  const canHide = days.some((d) => d.day < today) && days.some((d) => d.day >= today);
  const shown = canHide && !earlier ? days.filter((d) => d.day >= today) : days;
  const row = "flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[15px]";
  return (
    <div className="-mx-4 border-t border-border sm:-mx-6 md:hidden" data-phone-list>
      {canHide && !earlier && (
        <button
          type="button"
          onClick={() => setEarlier(true)}
          className="h-12 w-full border-b border-border bg-card font-medium text-primary"
        >
          {t("roster.showEarlier")}
        </button>
      )}
      {shown.map((day) => (
        <div
          key={day.day}
          className={cn("flex gap-3 border-b border-border px-4 py-2.5", day.holiday ? "bg-holiday-soft" : "bg-card")}
          data-phone-day={day.day}
        >
          <button
            type="button"
            onClick={() => ctx.open(day.day)}
            aria-label={`${t("roster.dayDetails")}: ${ctx.shortDay(day.day)}`}
            className={cn(
              "flex w-11 shrink-0 flex-col items-center rounded-lg text-xs font-medium text-muted-foreground",
              day.day === today && "text-primary",
              FOCUS,
            )}
          >
            {day.day === today ? t("roster.today") : t(DAY_SHORT[weekdayOf(day.day)])}
            <span
              className={cn(
                "inline-flex size-8.5 items-center justify-center rounded-full text-lg font-semibold tabular-nums",
                day.day === today ? "bg-primary text-primary-foreground" : "text-foreground",
              )}
            >
              {dayNumber(day.day)}
            </span>
          </button>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5">
            {day.holiday && (
              <p className="rounded-md bg-holiday px-2.5 py-1 text-sm font-semibold text-holiday-foreground">
                {t("roster.publicHolidayNamed", { name: day.holiday })}
              </p>
            )}
            {day.shifts.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => ctx.edit(s)}
                style={paint(s.color)}
                className={cn(row, ctx.painted(s.person), FOCUS)}
              >
                <span className="min-w-0 truncate font-semibold">{s.title}</span>
                <span className="whitespace-nowrap tabular-nums">{timeOf(s)}</span>
              </button>
            ))}
            {day.leave.map((l) => (
              <p key={l.person} className="px-2.5 text-sm text-muted-foreground">
                {l.title}: {t(LEAVE_LABEL[l.kind])}
              </p>
            ))}
            {day.closed && <p className="px-2.5 text-sm text-muted-foreground">{t("roster.closed")}</p>}
            {day.issues.map((issue) =>
              issue.over ? (
                <p key={issue.start} className={cn("rounded-lg px-2.5 py-1 text-sm", issueTone(issue))}>
                  {issueText(issue, t)}
                </p>
              ) : (
                <button
                  key={issue.start}
                  type="button"
                  onClick={() => ctx.add(day.day, { span: issue })}
                  className={cn(
                    row,
                    issue.state === "now" ? "border border-dashed border-gap-border bg-gap font-semibold text-gap-foreground" : "text-muted-foreground",
                    FOCUS,
                  )}
                  data-issue={issue.state}
                >
                  <span className="tabular-nums">{issueText(issue, t)}</span>
                  <span className="whitespace-nowrap">+ {t("roster.add")}</span>
                </button>
              ),
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

const CHECK_TONE = {
  danger: "font-medium text-gap-foreground",
  warning: "text-warning",
  later: "text-muted-foreground",
  past: "text-muted-foreground",
} as const;

function Checks({ checks, ctx }: { checks: CheckItem[]; ctx: Ctx }) {
  const { t } = ctx;
  return (
    <Card className="mt-5 flex flex-col gap-2.5 p-5 text-sm" data-checks>
      <h2 className="text-base font-semibold">{t("roster.toCheck")}</h2>
      {!checks.some((c) => c.tone === "danger" || c.tone === "warning") && <p>{t("roster.nothingToCheck")}</p>}
      {checks.map((c, i) => (
        <div key={i} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2" data-check={c.tone}>
          <p className={cn("min-w-0 tabular-nums", CHECK_TONE[c.tone])}>{c.text}</p>
          {c.fill && (
            <Button variant="outline" size="sm" onClick={() => ctx.add(c.fill!.day, { span: c.fill })}>
              {c.fill.more ? t("roster.startWith", { day: ctx.shortDay(c.fill.day) }) : t("roster.fillGap")}
            </Button>
          )}
        </div>
      ))}
    </Card>
  );
}

/** One day in full: a timeline, every shift, the gaps and who is off. */
function DayPanel({ day, ctx, onClose }: { day: CalendarDay; ctx: Ctx; onClose: () => void }) {
  const { t, canEdit } = ctx;
  const f = useFormat();
  const all: Span[] = [...(day.open ? [day.open] : []), ...day.shifts];
  const first = Math.min(...all.map((s) => s.start));
  const last = Math.max(...all.map((s) => s.end));
  const at = (m: number) => ((m - first) / (last - first)) * 100;
  const bar = (span: Span) => ({ left: `${at(span.start)}%`, width: `${at(span.end) - at(span.start)}%` });
  const middle = [1, 2].map((i) => Math.round((first + ((last - first) * i) / 3) / 60) * 60);
  const gaps = day.issues.filter((i) => i.problems[0] === "gap");
  const line = "flex items-center justify-between gap-3 border-t border-border py-3";
  return (
    <section
      role="dialog"
      aria-label={t("roster.dayDetails")}
      className="fixed inset-y-0 right-0 z-40 flex w-98 max-w-full flex-col gap-5 overflow-y-auto border-l border-border bg-card p-6 text-sm shadow-2xl"
      data-day-panel={day.day}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">
            {t(WEEKDAY_LABEL[weekdayOf(day.day)])} {f.dayShort(day.day)}
          </h2>
          {day.open && <p className="text-muted-foreground tabular-nums">{t("roster.openHours", { time: spanText(day.open) })}</p>}
          {day.closed && <p className="text-muted-foreground">{t("roster.closed")}</p>}
        </div>
        <Button variant="ghost" size="icon" className="size-11 text-muted-foreground" aria-label={t("common.close")} onClick={onClose} autoFocus>
          <X />
        </Button>
      </div>
      {day.holiday && (
        <div className="rounded-lg bg-holiday px-3.5 py-3 text-holiday-foreground">
          <p className="font-semibold">{t("roster.publicHolidayNamed", { name: day.holiday })}</p>
          <p>{t("roster.holidayPay")}</p>
        </div>
      )}
      {all.length > 0 && (
        <div>
          <div className="relative h-4.5 text-xs text-muted-foreground tabular-nums">
            {[first, ...middle, last].map((m, i) => (
              <span
                key={i}
                className={cn("absolute", i === 3 ? "-translate-x-full" : i > 0 && "-translate-x-1/2")}
                style={{ left: `${at(m)}%` }}
              >
                {formatClock(m)}
              </span>
            ))}
          </div>
          {day.shifts.map((s) => (
            <div key={s.id} className="relative mt-1.5 h-7.5 overflow-hidden rounded-md bg-muted">
              <div
                style={{ ...paint(s.color), ...bar(s) }}
                className={cn("absolute inset-y-0 truncate rounded-md px-2 text-xs leading-7.5 font-semibold", PAINTED)}
              >
                {s.title}
              </div>
            </div>
          ))}
          {gaps.map((issue) => (
            <div key={issue.start} className="relative mt-1.5 h-7.5 overflow-hidden rounded-md bg-muted">
              <div
                style={bar(issue)}
                className={cn(
                  "absolute inset-y-0 truncate rounded-md px-2 text-xs leading-7.5 font-semibold",
                  issue.state === "now" ? "bg-gap text-gap-foreground" : "bg-border text-muted-foreground",
                )}
              >
                {t("roster.noOne")}
              </div>
            </div>
          ))}
        </div>
      )}
      <div>
        {day.shifts.map((s) => (
          <div key={s.id} className={line} data-panel-shift={s.title}>
            <div className="min-w-0">
              <p className="font-semibold">{s.title}</p>
              <p className="text-muted-foreground tabular-nums">
                {timeOf(s)}, {t("roster.hoursShort", { hours: hoursText(s.workMinutes) })}
                {s.kind !== "normal" && ` · ${t(KIND_LABEL[s.kind])}`}
              </p>
              {s.note && <p className="text-muted-foreground">{s.note}</p>}
            </div>
            {canEdit && (
              <Button variant="outline" onClick={() => ctx.edit(s)}>
                {t("roster.edit")}
              </Button>
            )}
          </div>
        ))}
        {day.issues.map((issue) => (
          <div key={issue.start} className={line} data-panel-issue={issue.state}>
            <div>
              <p
                className={cn(
                  "font-semibold",
                  issue.state !== "now" ? "text-muted-foreground" : issue.over ? "text-warning" : "text-gap-foreground",
                )}
              >
                {isEmptyDay(issue) ? issueText(issue, t) : problemText(issue.problems, t)}
              </p>
              <p className="text-muted-foreground tabular-nums">
                {spanText(issue)}, {t("roster.hoursShort", { hours: hoursText(issue.end - issue.start) })}
              </p>
            </div>
            {canEdit && !issue.over && (
              <Button variant={issue.state === "now" ? "primary" : "outline"} onClick={() => ctx.add(day.day, { span: issue })}>
                {t("roster.addShift")}
              </Button>
            )}
          </div>
        ))}
        {day.leave.map((l) => (
          <div key={l.person} className={line}>
            <div>
              <p className="font-semibold">{l.title}</p>
              <p className="text-muted-foreground">{t(LEAVE_LABEL[l.kind])}</p>
            </div>
          </div>
        ))}
        {day.off.map((p) => (
          <div key={p.person} className={line}>
            <div className="min-w-0">
              <p className="font-semibold">{p.title}</p>
              <p className="text-muted-foreground">{t("roster.dayOff")}</p>
            </div>
            {canEdit && (
              <Button variant="outline" onClick={() => ctx.add(day.day, { person: p.person })}>
                {t("roster.addShift")}
              </Button>
            )}
          </div>
        ))}
        {canEdit && all.length === 0 && day.off.length === 0 && (
          <Button variant="outline" onClick={() => ctx.add(day.day)}>
            <Plus />
            {t("roster.addShift")}
          </Button>
        )}
      </div>
    </section>
  );
}
