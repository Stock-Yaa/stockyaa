import { and, asc, eq, gte, lte } from "drizzle-orm";
import { CalendarDays, CalendarHeart, ChevronLeft, ChevronRight, Settings, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { EmptyState, PageHeader, Toolbar } from "@/components/ui/page";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { getDb } from "@/db";
import { branches, rosterEntries, staffProfiles, type LeaveKind } from "@/db/schema";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { isCalendarDay, todayInTimezone } from "@/lib/dates";
import { getFormat } from "@/lib/format-server";
import { leaveDays } from "@/lib/leave";
import { pageTitle } from "@/lib/metadata";
import { hourlyRateOf, hoursText, monthDayList, plusDays, weekStartOf } from "@/lib/roster";
import type { CalendarDay } from "@/lib/roster-calendar";
import { holidaysBetween } from "@/lib/roster-data";
import { cn } from "@/lib/utils";
import { RosterCalendar } from "./roster-calendar";
import { AddShiftButton, CopyWeekButton, type Shared } from "./roster-forms";
import { calendarShift, dayRange, loadRosterView } from "./view";

export const generateMetadata = pageTitle("roster.title");

/**
 * The roster (Module 4, phase C): the current branch's month (or week) as a
 * calendar, with cover problems, planned overtime and its cost for managers
 * and admins. Staff see only their own shifts.
 */
export default async function RosterPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; date?: string }>;
}) {
  const { user, pharmacy, branch } = await requirePharmacy();
  const [t, f, db, params] = await Promise.all([getT(), getFormat(pharmacy), getDb(), searchParams]);
  const today = todayInTimezone(pharmacy.timezone);
  const mode = params.view === "week" ? "week" : "month";
  const anchor = params.date && isCalendarDay(params.date) ? params.date : today;
  const from = mode === "week" ? weekStartOf(anchor) : `${anchor.slice(0, 7)}-01`;
  const to = mode === "week" ? plusDays(from, 6) : monthDayList(anchor.slice(0, 7)).at(-1)!;
  const prev = mode === "week" ? plusDays(from, -7) : plusDays(from, -1).slice(0, 7) + "-01";
  const next = plusDays(to, 1);
  const todayShown = today >= from && today <= to;
  const href = (view: string, date: string) => `/staff/roster?view=${view}&date=${date}`;

  const step = (date: string, label: string, icon: React.ReactNode, className?: string) => (
    <Link href={href(mode, date)} className={buttonClass({ variant: "outline", size: "icon", className: cn("size-10", className) })} aria-label={label}>
      {icon}
    </Link>
  );
  const nav = (
    <Toolbar className="justify-between md:justify-start">
      {step(prev, t("roster.previous"), <ChevronLeft />)}
      <Link href={href(mode, today)} className={buttonClass({ variant: "outline", className: "hidden md:inline-flex" })}>
        {mode === "week" ? t("roster.thisWeek") : t("roster.thisMonth")}
      </Link>
      {step(next, t("roster.next"), <ChevronRight />, "hidden md:inline-flex")}
      <h2 className="text-lg font-semibold md:text-xl" data-period>
        {mode === "week" ? `${f.dayShort(from)} – ${f.day(to)}` : f.monthLong(from.slice(0, 7))}
      </h2>
      {step(next, t("roster.next"), <ChevronRight />, "md:hidden")}
      {/* Phones show a list either way, so there the switch only leads back to the month. */}
      <div className={cn("rounded-lg border border-border bg-card p-0.5 md:ml-auto md:flex md:w-auto", mode === "week" ? "flex w-full" : "hidden")}>
        {(["week", "month"] as const).map((v) => (
          <Link
            key={v}
            href={href(v, todayShown ? today : from)}
            aria-current={mode === v ? "page" : undefined}
            className={cn(
              "flex-1 rounded-md px-4 py-1.5 text-center text-sm font-medium",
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
    const weekFrom = weekStartOf(from);
    const weekTo = plusDays(weekStartOf(to), 6);
    const holidays = await holidaysBetween(db, pharmacy.id, weekFrom, weekTo);
    const me = { person: "me", color: 1 };
    const mine = shifts.map((s) => calendarShift(s, { ...me, title: s.branchName }));
    const days: CalendarDay[] = dayRange(weekFrom, weekTo).map((day) => {
      const kind = myLeave.get(day);
      return {
        day,
        inside: day >= from && day <= to,
        holiday: holidays.get(day) ?? null,
        open: null,
        closed: false,
        shifts: mine.filter((s) => s.day === day),
        leave: kind ? [{ ...me, title: user.name, kind }] : [],
        issues: [],
        off: [],
      };
    });
    return (
      <>
        <PageHeader title={t("roster.myTitle")} description={t("roster.myDescription")}>
          <Link href={`/staff/wishes?month=${from.slice(0, 7)}`} className={buttonClass({ variant: "outline" })}>
            <CalendarHeart />
            {t("schedule.myRequestsLink")}
          </Link>
        </PageHeader>
        {nav}
        <RosterCalendar
          key={`${mode}|${from}`}
          mode={mode}
          days={days}
          today={today}
          people={[
            {
              key: me.person,
              name: user.name,
              color: me.color,
              days: new Set(mine.map((s) => s.day)).size,
              minutes: mine.reduce((sum, s) => sum + s.workMinutes, 0),
            },
          ]}
        />
      </>
    );
  }

  const view = await loadRosterView(db, { pharmacyId: pharmacy.id, branch, from, to, mode, today, t, f });
  const isAdmin = user.role === "admin";
  const { rules } = view;
  const shared: Shared = {
    people: view.rows.map(({ person }) => ({
      key: person.key,
      name: person.name,
      pay: person.pay.map((p) => ({ payType: p.payType, hourlyRate: hourlyRateOf(p.payType, p.amount, rules), from: p.from })),
      ot: person.ot,
      weeklyDayOff: person.weeklyDayOff,
    })),
    templates: view.setup.templates,
    holidays: [...view.holidays.keys()],
    rates: rules,
    normalDayMinutes: Math.round(rules.normalHoursDay * 60),
    breakRule: { breakMinutes: rules.breakMinutes, breakAfterMinutes: rules.breakAfterHours * 60 },
  };
  const working = view.rows.filter((row) => row.shifts.size > 0);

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
        <AddShiftButton shared={shared} day={todayShown ? today : from} />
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
      ) : (
        <RosterCalendar
          key={`${branch.id}|${mode}|${from}`}
          mode={mode}
          days={view.calendar}
          today={today}
          people={working.map((row) => ({
            key: row.person.key,
            name: row.person.name,
            color: view.colors.get(row.person.key)!,
            days: row.shifts.size,
            minutes: row.workMinutes,
          }))}
          checks={view.checks}
          shared={shared}
        />
      )}

      {working.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 font-semibold">{t("roster.hoursTitle")}</h2>
          <Table>
            <THead>
              <tr>
                <TH>{t("roster.person")}</TH>
                <TH className="text-right">{t("roster.days")}</TH>
                <TH className="text-right">{t("roster.hours")}</TH>
                <TH className="text-right">{t("roster.extraWork")}</TH>
                <TH className="text-right">{t("roster.extraPay")}</TH>
              </tr>
            </THead>
            <TBody>
              {working.map((row) => (
                <TR key={row.person.key} data-roster-person={row.person.name}>
                  <TD className="font-medium">{row.person.name}</TD>
                  <TD className="text-right tabular-nums">{row.shifts.size}</TD>
                  <TD className="text-right tabular-nums">{hoursText(row.workMinutes)}</TD>
                  <TD className="text-right tabular-nums">{hoursText(row.capMinutes)}</TD>
                  <TD className="text-right tabular-nums" data-extra-pay>
                    {row.extraCost === null ? t("roster.noPay") : f.money(row.extraCost)}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <p className="mt-3 text-sm font-medium" data-total-extra>
            {t(mode === "week" ? "roster.totalExtraCost" : "roster.totalExtraCostMonth", { amount: f.money(view.totalExtraCost) })}
          </p>
        </section>
      )}
    </>
  );
}
