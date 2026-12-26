import { and, eq, gte, lte } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { branches as branchTable, leaveRequests, REQUEST_LEAVE_KINDS, rosterEntries, scheduleWishes, staffProfiles } from "@/db/schema";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { todayInTimezone } from "@/lib/dates";
import { getFormat } from "@/lib/format-server";
import { getLeavePolicies, leaveDays, leaveUsed, serviceMonthsOn } from "@/lib/leave";
import { pageTitle } from "@/lib/metadata";
import { getPayrollRules } from "@/lib/payroll-rules";
import { clockSpan, hoursText, monthDayList, openingOn, workMinutes } from "@/lib/roster";
import { spanText } from "@/lib/roster-calendar";
import { branchSetup, holidaysBetween } from "@/lib/roster-data";
import { nextMonthOf, shiftTimes, usualOpening, wishReasons } from "@/lib/schedule";
import { getSchedule, loadSchedule, monthShiftRequests, scheduleRules } from "@/lib/schedule-data";
import { LEAVE_LABEL } from "@/lib/staff-labels";
import { MonthNav } from "../schedule/month-nav";
import { reasonText } from "../schedule/texts";
import { MySchedule, type MyDay } from "./my-schedule";
import { homeBranch, wishMonth } from "./own";
import { WishesForm } from "./wishes-form";

export const generateMetadata = pageTitle("schedule.myWishes");

/**
 * A person's own side of the schedule, made for a phone: wishes for a month
 * until it is approved, then their shifts and what they ask to change.
 */
export default async function WishesPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { user, pharmacy, branch, branches } = await requirePharmacy();
  const [t, f, db, params] = await Promise.all([getT(), getFormat(pharmacy), getDb(), searchParams]);
  const today = todayInTimezone(pharmacy.timezone);
  const month = wishMonth(params.month, today) ? params.month : nextMonthOf(today);
  if (user.role === "admin") redirect(`/staff/schedule?month=${month}`);

  const home = homeBranch(user, branch, branches);
  const monthDays = monthDayList(month);
  const [first, last] = [monthDays[0], monthDays[monthDays.length - 1]];
  const [profile] = await db
    .select({ id: staffProfiles.id })
    .from(staffProfiles)
    .where(and(eq(staffProfiles.pharmacyId, pharmacy.id), eq(staffProfiles.userId, user.id)));
  const shifts = profile
    ? await db
        .select({
          day: rosterEntries.day,
          startsAt: rosterEntries.startsAt,
          endsAt: rosterEntries.endsAt,
          breakMinutes: rosterEntries.breakMinutes,
          branchId: rosterEntries.branchId,
          branchName: branchTable.name,
        })
        .from(rosterEntries)
        .innerJoin(branchTable, eq(branchTable.id, rosterEntries.branchId))
        .where(
          and(
            eq(rosterEntries.pharmacyId, pharmacy.id),
            eq(rosterEntries.profileId, profile.id),
            gte(rosterEntries.day, first),
            lte(rosterEntries.day, last),
          ),
        )
    : [];
  const holidays = await holidaysBetween(db, pharmacy.id, first, last);
  const payroll = await getPayrollRules(db, pharmacy.id);
  const setup = await branchSetup(db, pharmacy.id, home.id, first, last);
  const rules = scheduleRules(home, payroll, setup.rules);
  const openOn = (day: string) => openingOn(day, setup.weekly, setup.dates);
  const leave = profile ? ((await leaveDays(db, pharmacy.id, first, last)).get(profile.id) ?? new Map()) : new Map();
  const [wish] = profile
    ? await db
        .select()
        .from(scheduleWishes)
        .where(and(eq(scheduleWishes.pharmacyId, pharmacy.id), eq(scheduleWishes.profileId, profile.id), eq(scheduleWishes.month, month)))
    : [];
  const approved = (await getSchedule(db, pharmacy.id, home.id, month))?.status === "approved";
  // This month's roster may have been made by hand, without a schedule.
  const showSchedule = approved || (month === today.slice(0, 7) && shifts.length > 0);
  const nav = <MonthNav path="/staff/wishes" month={month} thisMonth={today.slice(0, 7)} label={f.monthLong(month)} />;

  if (showSchedule && profile) {
    const requests = await monthShiftRequests(db, pharmacy.id, month, { profileId: profile.id });
    // Why a wished day off is a working day depends on everyone's month: only the reason leaves the server.
    const missed = new Map<string, string>();
    if (approved && wish?.daysOff.some((day) => shifts.some((s) => s.day === day && s.branchId === home.id))) {
      const view = await loadSchedule(db, { pharmacyId: pharmacy.id, branch: home, month, today });
      const why = wishReasons(view.days, view.people, view.rules, view.plan);
      const nameOf = (id: string) => view.members.find((m) => m.id === id)?.staff.name ?? "";
      for (const { day } of view.days) {
        if (!wish.daysOff.includes(day) || !view.plan.get(profile.id)?.get(day)?.length) continue;
        missed.set(day, reasonText(why(profile.id, day), t, nameOf, { daysOff: home.scheduleDaysOff, maxRun: rules.maxRun }));
      }
    }
    const days: MyDay[] = [];
    for (const day of monthDays) {
      const mine = shifts.filter((s) => s.day === day).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
      const at = branches.find((b) => b.id === mine[0]?.branchId) ?? home;
      const kind = leave.get(day);
      const asked = requests.filter((r) => r.day === day).at(-1);
      let open = openOn(day);
      let dayRules = rules;
      if (at.id !== home.id) {
        const other = await branchSetup(db, pharmacy.id, at.id, day, day);
        open = openingOn(day, other.weekly, other.dates);
        dayRules = scheduleRules(at, payroll, other.rules);
      }
      days.push({
        day,
        shifts: mine.flatMap((s) => {
          const span = clockSpan(s.startsAt, s.endsAt);
          return span ? [{ ...span, branch: s.branchId === home.id ? null : s.branchName }] : [];
        }),
        branchId: at.id,
        leave: kind ? t(LEAVE_LABEL[kind as keyof typeof LEAVE_LABEL]) : null,
        holiday: holidays.get(day) ?? null,
        times: open && shiftTimes(open, dayRules),
        missed: missed.get(day) ?? null,
        asked: asked
          ? {
              status: asked.status,
              time: asked.startsAt && asked.endsAt ? `${asked.startsAt}–${asked.endsAt}` : t("schedule.dayOff"),
            }
          : null,
      });
    }
    const perDay = new Map<string, number>();
    for (const s of shifts) perDay.set(s.day, (perDay.get(s.day) ?? 0) + workMinutes(s));
    const minutes = [...perDay.values()];
    return (
      <div className="mx-auto grid max-w-lg gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{t("schedule.mySchedule")}</h1>
            <p className="mt-1 text-sm text-muted-foreground" data-my-totals>
              {t(approved ? "schedule.myScheduleHint" : "schedule.myRosterHint", { month: f.monthLong(month) })}{" "}
              {t("schedule.myTotals", {
                days: t("roster.dayCount", { count: perDay.size }),
                hours: hoursText(minutes.reduce((a, b) => a + b, 0)),
                overtime: hoursText(minutes.reduce((a, b) => a + Math.max(0, b - rules.normalDayMinutes), 0)),
              })}
            </p>
          </div>
          {nav}
        </div>
        <MySchedule days={days} today={today} />
      </div>
    );
  }

  const policies = await getLeavePolicies(db, pharmacy.id);
  const used = profile ? (await leaveUsed(db, pharmacy.id, month.slice(0, 4), [profile.id])).get(profile.id) : undefined;
  // No staff profile yet: nothing says they are new.
  const service = profile ? await serviceMonthsOn(db, profile.id, last) : 1200;
  const requests = profile
    ? await db
        .select()
        .from(leaveRequests)
        .where(
          and(
            eq(leaveRequests.pharmacyId, pharmacy.id),
            eq(leaveRequests.profileId, profile.id),
            gte(leaveRequests.startDate, first),
            lte(leaveRequests.startDate, last),
          ),
        )
    : [];
  const { open: usual } = usualOpening(monthDays.map((day) => ({ open: openOn(day) })));
  const times = usual && shiftTimes(usual, rules);
  return (
    <div className="mx-auto grid max-w-lg gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("schedule.myWishes")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("schedule.myWishesHint", { month: f.monthLong(month) })}</p>
        </div>
        {nav}
      </div>
      <WishesForm
        // What was sent last is where the form starts, also after a manager's answer.
        key={`${month}|${wish?.sentAt.getTime() ?? ""}|${requests.map((r) => r.id + r.status).join()}`}
        month={month}
        days={monthDays.map((day) => ({ day, holiday: holidays.get(day) ?? null, closed: usual !== null && !openOn(day), past: day < today }))}
        daysOffLimit={home.scheduleDaysOff}
        shiftTimes={times && { morning: spanText(times.morning), evening: spanText(times.evening) }}
        kinds={REQUEST_LEAVE_KINDS.map((kind) => ({
          kind,
          afterMonths: service !== null && service >= policies[kind].minServiceMonths ? null : policies[kind].minServiceMonths || null,
          paid: policies[kind].paidDays > 0 ? { left: policies[kind].paidDays - (used?.get(kind)?.paidDays ?? 0), of: policies[kind].paidDays } : null,
        }))}
        approvedLeave={Object.fromEntries(leave)}
        requests={requests
          .filter((r) => r.status !== "approved")
          .map(({ kind, startDate, endDate, status }) => ({ kind, startDate, endDate, status }))}
        sent={
          wish
            ? { pref: wish.pref, otDays: wish.otDays, daysOff: wish.daysOff.filter((d) => !leave.has(d)), note: wish.note ?? "" }
            : null
        }
      />
    </div>
  );
}
