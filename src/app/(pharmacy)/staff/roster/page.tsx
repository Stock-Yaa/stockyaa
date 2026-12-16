import { and, asc, eq, gte, lte } from "drizzle-orm";
import { CalendarDays, ChevronLeft, ChevronRight, Settings, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { Badge, Card } from "@/components/ui/card";
import { EmptyState, PageHeader, Toolbar } from "@/components/ui/page";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { getDb } from "@/db";
import { branches, rosterEntries, staffProfiles, type LeaveKind } from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { isCalendarDay, todayInTimezone } from "@/lib/dates";
import { getFormat } from "@/lib/format-server";
import { leaveDays } from "@/lib/leave";
import { pageTitle } from "@/lib/metadata";
import {
  formatClock,
  hourlyRateOf,
  monthDayList,
  plusDays,
  weekStartOf,
  weekdayOf,
  workMinutes,
  type DayCoverage,
} from "@/lib/roster";
import { payOn } from "@/lib/roster-data";
import { cn } from "@/lib/utils";
import { KIND_LABEL, LEAVE_LABEL } from "@/lib/staff-labels";
import { CopyWeekButton, ShiftButton } from "./roster-forms";
import { PROBLEM_LABEL, hoursText, loadRosterView } from "./view";

export const generateMetadata = pageTitle("roster.title");

const DAY_SHORT: MessageKey[] = [
  "roster.dayShort0",
  "roster.dayShort1",
  "roster.dayShort2",
  "roster.dayShort3",
  "roster.dayShort4",
  "roster.dayShort5",
  "roster.dayShort6",
];

const SEGMENT_CLASS = {
  ok: "bg-success/70",
  under: "bg-destructive/70",
  over: "bg-warning/70",
} as const;

/** The day's opening hours as a bar, coloured by how well each part is covered. */
function CoverBar({ cover, t }: { cover: DayCoverage; t: Awaited<ReturnType<typeof getT>> }) {
  if (!cover.open) return null;
  const total = cover.openMinutes;
  return (
    <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted" data-cover-bar={cover.day}>
      {cover.segments.map((s) => (
        <div
          key={s.start}
          className={SEGMENT_CLASS[s.status]}
          style={{ width: `${((s.end - s.start) / total) * 100}%` }}
          title={`${formatClock(s.start)}–${formatClock(s.end)}${
            s.problems.length ? `: ${s.problems.map((p) => t(PROBLEM_LABEL[p])).join(", ")}` : ""
          }`}
        />
      ))}
    </div>
  );
}

/** Short words under the bar: gap, no pharmacist, short, over. */
function coverSummary(cover: DayCoverage, t: Awaited<ReturnType<typeof getT>>): { tone: string; text: string }[] {
  if (!cover.open) return [];
  const time = (m: number) => t("roster.hoursShort", { hours: hoursText(m) });
  const parts: { tone: string; text: string }[] = [];
  if (cover.gapMinutes) parts.push({ tone: "text-destructive", text: t("roster.gapShort", { time: time(cover.gapMinutes) }) });
  if (cover.noPharmacistMinutes && cover.noPharmacistMinutes !== cover.gapMinutes) {
    parts.push({ tone: "text-destructive", text: t("roster.noPharmacistShort", { time: time(cover.noPharmacistMinutes) }) });
  }
  const otherUnder = cover.underMinutes - Math.max(cover.gapMinutes, cover.noPharmacistMinutes);
  if (otherUnder > 0) parts.push({ tone: "text-destructive", text: t("roster.underShort", { time: time(otherUnder) }) });
  if (cover.overMinutes) parts.push({ tone: "text-warning", text: t("roster.overShort", { time: time(cover.overMinutes) }) });
  if (parts.length === 0) parts.push({ tone: "text-success", text: t("roster.coveredShort") });
  return parts;
}

/**
 * The roster (Module 4, phase C). Managers and admins plan the current
 * branch's week or month: gaps, pharmacist cover, staffing rules, planned
 * overtime and its cost. Staff see only their own shifts.
 */
export default async function RosterPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; date?: string }>;
}) {
  const { user, pharmacy, branch } = await requirePharmacy();
  const [t, f, db, params] = await Promise.all([getT(), getFormat(pharmacy), getDb(), searchParams]);
  const today = todayInTimezone(pharmacy.timezone);
  const mode = params.view === "month" ? "month" : "week";
  const anchor = params.date && isCalendarDay(params.date) ? params.date : today;
  const from = mode === "week" ? weekStartOf(anchor) : `${anchor.slice(0, 7)}-01`;
  const to = mode === "week" ? plusDays(from, 6) : monthDayList(anchor.slice(0, 7)).at(-1)!;
  const prev = mode === "week" ? plusDays(from, -7) : plusDays(from, -1).slice(0, 7) + "-01";
  const next = plusDays(to, 1);
  const href = (view: string, date: string) => `/staff/roster?view=${view}&date=${date}`;
  const periodLabel = mode === "week" ? t("roster.weekOf", { date: f.day(from) }) : f.monthLong(from.slice(0, 7));
  const dayLabel = (day: string) => `${t(DAY_SHORT[weekdayOf(day)])} ${f.day(day)}`;

  const nav = (
    <Toolbar>
      <div className="flex items-center gap-1">
        <Link href={href(mode, prev)} className={buttonClass({ variant: "outline", size: "icon" })} aria-label={t("roster.previous")}>
          <ChevronLeft />
        </Link>
        <Link href={href(mode, today)} className={buttonClass({ variant: "outline" })}>
          {mode === "week" ? t("roster.thisWeek") : t("roster.thisMonth")}
        </Link>
        <Link href={href(mode, next)} className={buttonClass({ variant: "outline", size: "icon" })} aria-label={t("roster.next")}>
          <ChevronRight />
        </Link>
      </div>
      <p className="font-medium" data-period>
        {periodLabel}
      </p>
      <div className="ml-auto flex rounded-lg border border-border p-0.5">
        {(["week", "month"] as const).map((v) => (
          <Link
            key={v}
            href={href(v, from)}
            aria-current={mode === v ? "page" : undefined}
            className={cn(
              "rounded-md px-3 py-1 text-sm",
              mode === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted",
            )}
          >
            {t(v === "week" ? "roster.week" : "roster.month")}
          </Link>
        ))}
      </div>
    </Toolbar>
  );

  // Staff: their own shifts (in any branch) and leave.
  if (user.role === "staff") {
    const [profile] = await db
      .select({ id: staffProfiles.id })
      .from(staffProfiles)
      .where(and(eq(staffProfiles.userId, user.id), eq(staffProfiles.pharmacyId, pharmacy.id)));
    const shifts = profile
      ? await db
          .select({
            id: rosterEntries.id,
            day: rosterEntries.day,
            startsAt: rosterEntries.startsAt,
            endsAt: rosterEntries.endsAt,
            breakMinutes: rosterEntries.breakMinutes,
            kind: rosterEntries.kind,
            note: rosterEntries.note,
            branchName: branches.name,
          })
          .from(rosterEntries)
          .innerJoin(branches, eq(branches.id, rosterEntries.branchId))
          .where(
            and(
              eq(rosterEntries.pharmacyId, pharmacy.id),
              eq(rosterEntries.profileId, profile.id),
              gte(rosterEntries.day, from),
              lte(rosterEntries.day, to),
            ),
          )
          .orderBy(asc(rosterEntries.day), asc(rosterEntries.startsAt))
      : [];
    const myLeave: Map<string, LeaveKind> = profile
      ? ((await leaveDays(db, pharmacy.id, from, to)).get(profile.id) ?? new Map())
      : new Map();
    const days = [...new Set([...shifts.map((s) => s.day), ...myLeave.keys()])].sort();
    return (
      <>
        <PageHeader title={t("roster.myTitle")} description={t("roster.myDescription")} />
        {nav}
        {days.length === 0 ? (
          <EmptyState icon={CalendarDays} title={t("roster.myTitle")} hint={periodLabel} />
        ) : (
          <Card className="divide-y divide-border">
            {days.map((day) => (
              <div key={day} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-5 py-3" data-my-day={day}>
                <p className={cn("w-40 font-medium", day === today && "text-primary")}>{dayLabel(day)}</p>
                <div className="flex flex-1 flex-wrap gap-2">
                  {shifts
                    .filter((s) => s.day === day)
                    .map((s) => (
                      <span key={s.id} className="rounded-md bg-muted px-2 py-1 text-sm" data-my-shift>
                        {s.startsAt}–{s.endsAt}
                        <span className="text-muted-foreground"> · {s.branchName}</span>
                        {s.kind !== "normal" && <Badge tone="warning" className="ml-2">{t(KIND_LABEL[s.kind])}</Badge>}
                        <span className="ml-2 text-xs text-muted-foreground">{t("roster.hoursShort", { hours: hoursText(workMinutes(s)) })}</span>
                      </span>
                    ))}
                  {myLeave.get(day) && <Badge tone="info">{t("roster.onLeave", { kind: t(LEAVE_LABEL[myLeave.get(day)!]) })}</Badge>}
                </div>
              </div>
            ))}
          </Card>
        )}
      </>
    );
  }

  const view = await loadRosterView(db, {
    pharmacyId: pharmacy.id,
    branch,
    from,
    to,
    mode,
    t,
    formatDay: dayLabel,
  });
  const isAdmin = user.role === "admin";
  const shared = {
    people: view.rows.map(({ person }) => {
      const pay = payOn(person, from);
      return {
        key: person.key,
        name: person.name,
        payType: pay?.payType ?? null,
        hourlyRate: pay ? hourlyRateOf(pay.payType, pay.amount, view.rules) : null,
        weeklyDayOff: person.weeklyDayOff,
      };
    }),
    templates: view.setup.templates,
    holidays: [...view.holidays.keys()],
    rates: view.rules,
    normalDayMinutes: Math.round(view.rules.normalHoursDay * 60),
  };

  return (
    <>
      <PageHeader title={t("roster.title")} description={t("roster.description")}>
        {isAdmin && (
          <Link href="/staff/roster/settings" className={buttonClass({ variant: "outline" })}>
            <Settings />
            {t("roster.settings")}
          </Link>
        )}
        {mode === "week" && <CopyWeekButton weekStart={from} />}
        <ShiftButton shared={shared} className={buttonClass({})}>
          {t("roster.addShift")}
        </ShiftButton>
      </PageHeader>
      {nav}

      {!view.hasOpeningHours && (
        <p className="mb-4 flex items-center gap-2 rounded-lg bg-warning/15 px-3 py-2 text-sm text-warning">
          <TriangleAlert className="size-4 shrink-0" />
          {t("roster.noOpeningHours")}
          {isAdmin && (
            <Link href="/staff/roster/settings" className="ml-auto font-medium underline">
              {t("roster.setOpeningHours")}
            </Link>
          )}
        </p>
      )}

      {view.rows.length === 0 ? (
        <EmptyState icon={CalendarDays} title={t("roster.noPeople")} hint={t("roster.noPeopleHint")} />
      ) : mode === "week" ? (
        <Table>
          <THead>
            <tr>
              <TH className="min-w-40">{t("roster.person")}</TH>
              {view.days.map((day) => {
                const cover = view.coverage.get(day)!;
                return (
                  <TH key={day} className={cn("min-w-32 align-top", day === today && "text-primary")}>
                    <p>{dayLabel(day)}</p>
                    <p className="text-xs font-normal normal-case">
                      {cover.open ? `${formatClock(cover.open.start)}–${formatClock(cover.open.end)}` : t("roster.closed")}
                    </p>
                    {view.holidays.has(day) && (
                      <Badge tone="info" className="mt-1 font-normal normal-case">
                        {view.holidays.get(day)}
                      </Badge>
                    )}
                  </TH>
                );
              })}
              <TH className="text-right">{t("roster.weekTotal")}</TH>
            </tr>
          </THead>
          <TBody>
            <TR className="bg-muted/40">
              <TD className="font-medium">{t("roster.coverage")}</TD>
              {view.days.map((day) => {
                const cover = view.coverage.get(day)!;
                return (
                  <TD key={day} className="align-top" data-cover={day}>
                    <CoverBar cover={cover} t={t} />
                    {coverSummary(cover, t).map((part) => (
                      <p key={part.text} className={cn("mt-1 text-xs", part.tone)}>
                        {part.text}
                      </p>
                    ))}
                  </TD>
                );
              })}
              <TD />
            </TR>
            {view.rows.map((row) => (
              <TR key={row.person.key} data-roster-person={row.person.name}>
                <TD className="align-top">
                  <p className="font-medium">{row.person.name}</p>
                  {row.person.pharmacist && <Badge tone="success">{t("roster.pharmacistBadge")}</Badge>}
                </TD>
                {view.days.map((day) => {
                  const leaveKind = row.leave.get(day);
                  return (
                    <TD key={day} className="align-top">
                      <div className="flex flex-col items-start gap-1">
                        {(row.shifts.get(day) ?? []).map((s) => (
                          <ShiftButton
                            key={s.id}
                            shared={shared}
                            entry={{
                              id: s.id,
                              person: row.person.key,
                              day: s.day,
                              startsAt: s.startsAt,
                              endsAt: s.endsAt,
                              breakMinutes: s.breakMinutes,
                              kind: s.kind,
                              note: s.note,
                            }}
                            className={cn(
                              "w-full rounded-md px-2 py-1 text-left text-xs tabular-nums hover:ring-2 hover:ring-ring",
                              s.kind === "normal" ? "bg-primary/10 text-foreground" : "bg-warning/20 text-foreground",
                            )}
                          >
                            {s.startsAt}–{s.endsAt}
                            {s.kind !== "normal" && <span className="block text-[11px] text-warning">{t(KIND_LABEL[s.kind])}</span>}
                          </ShiftButton>
                        ))}
                        {leaveKind && <Badge tone="info">{t(LEAVE_LABEL[leaveKind])}</Badge>}
                        <ShiftButton shared={shared} preset={{ person: row.person.key, day }} />
                      </div>
                    </TD>
                  );
                })}
                <TD className="text-right align-top text-xs tabular-nums whitespace-nowrap">
                  <p className="text-sm font-medium">{t("roster.hoursShort", { hours: hoursText(row.workMinutes) })}</p>
                  {row.capMinutes > 0 && (
                    <p className={cn(row.capMinutes > view.rules.otCapWeek * 60 && "font-medium text-destructive")}>
                      {t("roster.extraHours", { hours: hoursText(row.capMinutes) })}
                    </p>
                  )}
                  {row.capMinutes > 0 && (
                    <p className="text-muted-foreground">
                      {row.extraCost === null ? t("roster.noPay") : t("roster.extraCost", { amount: f.money(row.extraCost) })}
                    </p>
                  )}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      ) : (
        <MonthGrid view={view} today={today} t={t} href={href} />
      )}

      <p className="mt-3 text-sm font-medium" data-total-extra>
        {t(mode === "week" ? "roster.totalExtraCost" : "roster.totalExtraCostMonth", { amount: f.money(view.totalExtraCost) })}
      </p>
      <div className="mt-2 flex flex-wrap gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-success/70" /> {t("roster.legendOk")}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-destructive/70" /> {t("roster.legendUnder")}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-warning/70" /> {t("roster.legendOver")}
        </span>
      </div>

      <Card className="mt-6 p-5" data-warnings>
        <h2 className="mb-3 font-semibold">{t("roster.warnings")}</h2>
        {view.warnings.length === 0 ? (
          <p className="text-sm text-success">{t("roster.noWarnings")}</p>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {view.warnings.map((w, i) => (
              <li key={i} className={cn("flex gap-2", w.tone === "danger" ? "text-destructive" : "text-warning")} data-warning={w.tone}>
                <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                {w.text}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

/** The month as a calendar: each day's cover and number of shifts; a day opens its week. */
function MonthGrid({
  view,
  today,
  t,
  href,
}: {
  view: Awaited<ReturnType<typeof loadRosterView>>;
  today: string;
  t: Awaited<ReturnType<typeof getT>>;
  href: (view: string, date: string) => string;
}) {
  const first = weekStartOf(view.from);
  const weeks: string[][] = [];
  for (let week = first; week <= view.to; week = plusDays(week, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => plusDays(week, i)));
  }
  const shiftsOn = (day: string) => view.rows.reduce((sum, row) => sum + (row.shifts.get(day)?.length ?? 0), 0);
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <div className="grid min-w-[56rem] grid-cols-7 text-sm">
        {[1, 2, 3, 4, 5, 6, 0].map((d) => (
          <div key={d} className="border-b border-border bg-muted px-2 py-1.5 text-xs font-medium text-muted-foreground">
            {t(DAY_SHORT[d])}
          </div>
        ))}
        {weeks.flat().map((day) => {
          const inMonth = day >= view.from && day <= view.to;
          const cover = view.coverage.get(day);
          return (
            <Link
              key={day}
              href={href("week", day)}
              data-month-day={day}
              className={cn(
                "min-h-24 border-b border-r border-border p-2 hover:bg-muted/50",
                !inMonth && "bg-muted/30 text-muted-foreground",
              )}
            >
              <p className={cn("text-xs font-medium", day === today && "text-primary")}>{Number(day.slice(8, 10))}</p>
              {inMonth && cover && (
                <>
                  {view.holidays.has(day) && <p className="truncate text-[11px] text-info">{view.holidays.get(day)}</p>}
                  {cover.open ? (
                    <>
                      <div className="mt-1">
                        <CoverBar cover={cover} t={t} />
                      </div>
                      <p className="mt-1 text-[11px] text-muted-foreground">{t("roster.shiftsCount", { count: shiftsOn(day) })}</p>
                      {coverSummary(cover, t).map((part) => (
                        <p key={part.text} className={cn("text-[11px]", part.tone)}>
                          {part.text}
                        </p>
                      ))}
                    </>
                  ) : (
                    <p className="mt-1 text-[11px] text-muted-foreground">{t("roster.closed")}</p>
                  )}
                </>
              )}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
