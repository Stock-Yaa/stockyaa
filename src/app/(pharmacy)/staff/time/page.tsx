import { and, desc, eq, gte, lt } from "drizzle-orm";
import { AlertTriangle, Clock } from "lucide-react";
import { Badge, Card } from "@/components/ui/card";
import { FilterSelect } from "@/components/ui/list-controls";
import { EmptyState, PageHeader, Toolbar } from "@/components/ui/page";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { getDb } from "@/db";
import { staffProfiles, timeEntries, users, type ClockSource } from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { inScope } from "@/lib/branches";
import { isMonth, monthDays, shiftMonth } from "@/lib/commission";
import { localDateTime, todayInTimezone, zonedDayStart, zonedRange } from "@/lib/dates";
import { getFormat } from "@/lib/format-server";
import { pageTitle } from "@/lib/metadata";
import { entryChecks } from "@/lib/overtime";
import { getPayrollRules } from "@/lib/payroll-rules";
import { REPORT_BRANCH_PARAM, resolveReportScope } from "@/lib/report-scope";
import { clockPeople, entryMinutes, needsFix } from "@/lib/time-clock";
import { EntryButton, OvertimeButton, PinClockForm, SelfClockButton } from "./time-forms";

export const generateMetadata = pageTitle("timeClock.title");

const MONTHS_BACK = 12;
/** Most entries listed for one month. */
const LIMIT = 1000;

const SOURCE_LABEL: Record<ClockSource, MessageKey> = {
  self: "timeClock.sourceSelf",
  pin: "timeClock.sourcePin",
  drawer: "timeClock.sourceDrawer",
  manager: "timeClock.sourceManager",
  auto: "timeClock.sourceAuto",
};

/**
 * Time clock (Module 4, phase B): clock in and out (own login or PIN at the
 * shop's device), who is in now, and the month's hours. Managers add and
 * fix entries of their branch; staff see only their own hours.
 */
export default async function TimeClockPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; [REPORT_BRANCH_PARAM]?: string }>;
}) {
  const { user, pharmacy, branch, branches } = await requirePharmacy();
  const [t, f, db, params] = await Promise.all([getT(), getFormat(pharmacy), getDb(), searchParams]);
  const view = resolveReportScope(params[REPORT_BRANCH_PARAM], { user, branch, branches }, t);
  const canManage = user.role !== "staff";
  const today = todayInTimezone(pharmacy.timezone);
  const todayStart = zonedDayStart(today, pharmacy.timezone);
  const thisMonth = today.slice(0, 7);
  const month = isMonth(params.month) && params.month <= thisMonth ? params.month : thisMonth;
  const monthOptions = Array.from({ length: MONTHS_BACK + 1 }, (_, i) => shiftMonth(thisMonth, -i)).map((m, i) => ({
    value: i === 0 ? "" : m,
    label: f.monthLong(m),
  }));

  const rules = await getPayrollRules(db, pharmacy.id);
  const breakRule = t("timeClock.breakRule", { minutes: rules.breakMinutes, hours: f.number(rules.breakAfterHours) });
  const people = await clockPeople(db, pharmacy.id, branch, today);
  const me = people.find((p) => p.key === `u:${user.id}`);
  const [myProfile] = await db
    .select({ id: staffProfiles.id })
    .from(staffProfiles)
    .where(and(eq(staffProfiles.userId, user.id), eq(staffProfiles.pharmacyId, pharmacy.id)));
  const meInToday = !!me?.inSince && me.inSince >= todayStart;
  const inNow = people.filter((p) => p.inSince && p.inBranchId === branch.id && p.inSince >= todayStart);

  const { from, to } = monthDays(month);
  const { start, end } = zonedRange(from, to, pharmacy.timezone);
  const ownOnly = !canManage;
  const entries =
    ownOnly && !myProfile
      ? []
      : await db
          .select({
            id: timeEntries.id,
            branchId: timeEntries.branchId,
            profileId: timeEntries.profileId,
            clockIn: timeEntries.clockIn,
            clockOut: timeEntries.clockOut,
            inSource: timeEntries.inSource,
            outSource: timeEntries.outSource,
            breakMinutes: timeEntries.breakMinutes,
            note: timeEntries.note,
            otApprovedMinutes: timeEntries.otApprovedMinutes,
            profileName: staffProfiles.name,
            userName: users.name,
          })
          .from(timeEntries)
          .innerJoin(staffProfiles, eq(staffProfiles.id, timeEntries.profileId))
          .leftJoin(users, eq(users.id, staffProfiles.userId))
          .where(
            and(
              inScope(timeEntries, view.scope),
              gte(timeEntries.clockIn, start),
              lt(timeEntries.clockIn, end),
              ownOnly ? eq(timeEntries.profileId, myProfile!.id) : undefined,
            ),
          )
          .orderBy(desc(timeEntries.clockIn))
          .limit(LIMIT);

  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const showBranch = view.scope.branchId === null;
  const tz = pharmacy.timezone;
  const duration = (minutes: number) =>
    t("timeClock.duration", { h: Math.floor(minutes / 60), m: String(minutes % 60).padStart(2, "0") });

  // The month per person: paid time, days and entries to fix.
  const summary = new Map<string, { name: string; minutes: number; days: Set<string>; toFix: number }>();
  for (const e of entries) {
    const line = summary.get(e.profileId) ?? { name: e.userName ?? e.profileName, minutes: 0, days: new Set(), toFix: 0 };
    if (needsFix(e, todayStart)) line.toFix += 1;
    else line.minutes += entryMinutes(e, rules);
    line.days.add(localDateTime(e.clockIn, tz).slice(0, 10));
    summary.set(e.profileId, line);
  }
  const summaryRows = [...summary.values()].sort((a, b) => a.name.localeCompare(b.name));
  const toFix = entries.filter((e) => needsFix(e, todayStart)).length;
  const checks = await entryChecks(db, pharmacy.id, entries, tz, rules, todayStart);
  const toReview = entries.filter((e) => e.otApprovedMinutes === null && (checks.get(e.id)?.extraMinutes ?? 0) > 0).length;

  return (
    <>
      <PageHeader title={t("timeClock.title")} description={t("timeClock.description")}>
        {canManage && (
          <EntryButton people={people.map((p) => ({ key: p.key, name: p.name }))} breakRule={breakRule} />
        )}
      </PageHeader>

      <div className="mb-6 grid gap-4 lg:grid-cols-3">
        <Card className="grid content-start gap-3 p-5">
          <h2 className="font-semibold">{t("timeClock.you")}</h2>
          <p className="text-sm text-muted-foreground">
            {meInToday
              ? t("timeClock.youIn", { time: f.time(me!.inSince!) })
              : t("timeClock.youOut", { branch: branch.name })}
          </p>
          <SelfClockButton clockedIn={meInToday} />
          <p className="text-xs text-muted-foreground">{t("timeClock.selfHint")}</p>
        </Card>
        <Card className="p-5">
          <h2 className="mb-3 font-semibold">{t("timeClock.pinTitle")}</h2>
          <PinClockForm
            people={people.map((p) => ({
              key: p.key,
              name: p.name,
              hasPin: p.hasPin,
              inSince: p.inSince && p.inSince >= todayStart ? p.inSince.toISOString() : null,
            }))}
          />
        </Card>
        <Card className="grid content-start gap-3 p-5">
          <h2 className="font-semibold">{t("timeClock.inNow", { branch: branch.name })}</h2>
          {inNow.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("timeClock.nobodyIn")}</p>
          ) : (
            <ul className="grid gap-2 text-sm">
              {inNow.map((p) => (
                <li key={p.key} className="flex items-center justify-between gap-2">
                  <span className="font-medium">{p.name}</span>
                  <Badge tone="success">{t("timeClock.since", { time: f.time(p.inSince!) })}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Toolbar>
        <FilterSelect param="month" aria-label={t("timeClock.month")} options={monthOptions} />
        {view.options && (
          <FilterSelect param={REPORT_BRANCH_PARAM} aria-label={t("branches.current")} options={view.options} />
        )}
        {toFix > 0 && (
          <Badge tone="danger">
            <AlertTriangle className="mr-1 size-3" />
            {t("timeClock.toFixCount", { count: toFix })}
          </Badge>
        )}
        {toReview > 0 && (
          <Badge tone="warning" data-ot-to-review={toReview}>
            {t("roster.otReviewCount", { count: toReview })}
          </Badge>
        )}
      </Toolbar>
      {ownOnly && <p className="mb-4 text-sm text-muted-foreground">{t("timeClock.ownOnly")}</p>}

      {entries.length === 0 ? (
        <EmptyState icon={Clock} title={t("timeClock.empty")} hint={t("timeClock.emptyHint")} />
      ) : (
        <div className="grid gap-6">
          <section>
            <h2 className="mb-2 font-semibold">{t("timeClock.monthTotals", { month: f.monthLong(month) })}</h2>
            <Table>
              <THead>
                <tr>
                  <TH>{t("timeClock.person")}</TH>
                  <TH className="text-right">{t("timeClock.days")}</TH>
                  <TH className="text-right">{t("timeClock.paidTime")}</TH>
                  <TH className="text-right">{t("timeClock.toFix")}</TH>
                </tr>
              </THead>
              <TBody>
                {summaryRows.map((row) => (
                  <TR key={row.name}>
                    <TD className="font-medium">{row.name}</TD>
                    <TD className="text-right tabular-nums">{f.number(row.days.size)}</TD>
                    <TD className="text-right font-semibold tabular-nums">{duration(row.minutes)}</TD>
                    <TD className="text-right">
                      {row.toFix > 0 ? <Badge tone="danger">{f.number(row.toFix)}</Badge> : "—"}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </section>

          <section>
            <h2 className="mb-2 font-semibold">{t("timeClock.entries")}</h2>
            <Table>
              <THead>
                <tr>
                  <TH>{t("timeClock.day")}</TH>
                  <TH>{t("timeClock.person")}</TH>
                  {showBranch && <TH>{t("commission.branch")}</TH>}
                  <TH>{t("timeClock.in")}</TH>
                  <TH>{t("timeClock.out")}</TH>
                  <TH className="text-right">{t("timeClock.break")}</TH>
                  <TH className="text-right">{t("timeClock.paidTime")}</TH>
                  <TH>{t("roster.rosterCheck")}</TH>
                  <TH>{t("timeClock.note")}</TH>
                  {canManage && <TH className="w-12" />}
                </tr>
              </THead>
              <TBody>
                {entries.map((e) => {
                  const fix = needsFix(e, todayStart);
                  const open = !e.clockOut;
                  const span = e.clockOut ? (e.clockOut.getTime() - e.clockIn.getTime()) / 60000 : 0;
                  const paid = entryMinutes(e, rules);
                  const breakTaken = e.clockOut && !fix ? Math.max(0, Math.floor(span) - paid) : null;
                  const name = e.userName ?? e.profileName;
                  return (
                    <TR key={e.id}>
                      <TD className="whitespace-nowrap">{f.date(e.clockIn)}</TD>
                      <TD className="font-medium">{name}</TD>
                      {showBranch && <TD>{branchName.get(e.branchId) ?? "—"}</TD>}
                      <TD className="whitespace-nowrap tabular-nums">
                        {f.time(e.clockIn)}
                        <p className="text-xs text-muted-foreground">{t(SOURCE_LABEL[e.inSource])}</p>
                      </TD>
                      <TD className="whitespace-nowrap tabular-nums">
                        {fix ? (
                          <Badge tone="danger">{t("timeClock.missedOut")}</Badge>
                        ) : open ? (
                          <Badge tone="success">{t("timeClock.stillIn")}</Badge>
                        ) : (
                          <>
                            {f.time(e.clockOut!)}
                            {localDateTime(e.clockOut!, tz).slice(0, 10) !== localDateTime(e.clockIn, tz).slice(0, 10) && (
                              <span className="ml-1 text-xs text-muted-foreground">{t("timeClock.nextDay")}</span>
                            )}
                            {e.outSource && (
                              <p className="text-xs text-muted-foreground">{t(SOURCE_LABEL[e.outSource])}</p>
                            )}
                          </>
                        )}
                      </TD>
                      <TD className="text-right tabular-nums">
                        {breakTaken === null ? "—" : t("timeClock.minutes", { m: breakTaken })}
                      </TD>
                      <TD className="text-right font-semibold tabular-nums">{fix || open ? "—" : duration(paid)}</TD>
                      <TD className="text-sm" data-roster-check={e.id}>
                        {(() => {
                          const check = checks.get(e.id);
                          if (!check) return "—";
                          const extra = check.extraMinutes;
                          return (
                            <div className="flex flex-wrap items-center gap-1">
                              {!check.rostered && <Badge tone="muted">{t("roster.notRostered")}</Badge>}
                              {check.rostered && !check.lateMinutes && !check.earlyMinutes && !extra && (
                                <Badge tone="success">{t("roster.onRoster")}</Badge>
                              )}
                              {check.lateMinutes > 0 && (
                                <Badge tone="danger">{t("roster.late", { minutes: check.lateMinutes })}</Badge>
                              )}
                              {check.earlyMinutes > 0 && (
                                <Badge tone="danger">{t("roster.early", { minutes: check.earlyMinutes })}</Badge>
                              )}
                              {check.plannedOtMinutes > 0 && (
                                <Badge tone="info">{t("roster.plannedOt", { time: duration(check.plannedOtMinutes) })}</Badge>
                              )}
                              {extra > 0 && (
                                <>
                                  <Badge tone="warning">{t("roster.extra", { time: duration(extra) })}</Badge>
                                  {e.otApprovedMinutes === null ? (
                                    <Badge tone="warning" data-ot-state="pending">{t("roster.otToReview")}</Badge>
                                  ) : e.otApprovedMinutes > 0 ? (
                                    <Badge tone="success" data-ot-state="paid">
                                      {t("roster.otPaid", { time: duration(e.otApprovedMinutes) })}
                                    </Badge>
                                  ) : (
                                    <Badge tone="muted" data-ot-state="unpaid">{t("roster.otNotPaidShort")}</Badge>
                                  )}
                                  {canManage && e.branchId === branch.id && (
                                    <OvertimeButton
                                      entryId={e.id}
                                      name={name}
                                      day={f.date(e.clockIn)}
                                      extraMinutes={extra}
                                      approvedMinutes={e.otApprovedMinutes}
                                      extraText={duration(extra)}
                                    />
                                  )}
                                </>
                              )}
                            </div>
                          );
                        })()}
                      </TD>
                      <TD className="max-w-56 text-sm text-muted-foreground">{e.note ?? ""}</TD>
                      {canManage && (
                        <TD className="text-right">
                          {e.branchId === branch.id && (
                            <EntryButton
                              entry={{
                                id: e.id,
                                name,
                                clockIn: localDateTime(e.clockIn, tz),
                                // A clock-out the app made up is not shown as a real time.
                                clockOut: e.clockOut && e.outSource !== "auto" ? localDateTime(e.clockOut, tz) : "",
                                breakMinutes: e.breakMinutes,
                                note: e.note,
                              }}
                              breakRule={breakRule}
                            />
                          )}
                        </TD>
                      )}
                    </TR>
                  );
                })}
              </TBody>
            </Table>
            {entries.length >= LIMIT && (
              <p className="mt-2 text-sm text-muted-foreground">{t("timeClock.limited", { count: LIMIT })}</p>
            )}
          </section>
        </div>
      )}
    </>
  );
}
