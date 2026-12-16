import { and, desc, eq, inArray } from "drizzle-orm";
import { AlertTriangle, Banknote, Download, HandCoins, Landmark, Timer, Wallet } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { Badge, Card, CardContent, StatCard } from "@/components/ui/card";
import { FilterSelect } from "@/components/ui/list-controls";
import { EmptyState, PageHeader, Toolbar } from "@/components/ui/page";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { getDb } from "@/db";
import { payrollRuns, payrollSlips, staffProfiles, users, type PayrollLineKind, type PayrollStatus } from "@/db/schema";
import { COLUMNS, STATUS_TONE, sumKinds, taken } from "./columns";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { isMonth, monthDays, shiftMonth } from "@/lib/commission";
import { todayInTimezone } from "@/lib/dates";
import { getFormat } from "@/lib/format-server";
import { pageTitle } from "@/lib/metadata";
import { loadPayroll, visibleSlips, type Payslip } from "@/lib/payroll-data";
import { getPayrollRules } from "@/lib/payroll-rules";
import { REPORT_BRANCH_PARAM, resolveReportScope } from "@/lib/report-scope";
import { round2 } from "@/lib/utils";
import { LockButton, MarkReviewedButton, RecordAdvanceButton } from "./payroll-forms";

export const generateMetadata = pageTitle("payroll.title");

const MONTHS_BACK = 24;

/**
 * Month-end payroll (Module 4, phase D). Managers and admins see the month's
 * payslips (managers: their branch), review and add lines; admins approve
 * and lock. Staff see their own payslips of approved months.
 */
export default async function PayrollPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; [REPORT_BRANCH_PARAM]?: string }>;
}) {
  const { user, pharmacy, branch, branches } = await requirePharmacy();
  const [t, f, db, params] = await Promise.all([getT(), getFormat(pharmacy), getDb(), searchParams]);
  const today = todayInTimezone(pharmacy.timezone);

  if (user.role === "staff") {
    const mine = await db
      .select({ month: payrollRuns.month, net: payrollSlips.net, profileId: payrollSlips.profileId })
      .from(payrollSlips)
      .innerJoin(payrollRuns, eq(payrollRuns.id, payrollSlips.runId))
      .innerJoin(staffProfiles, eq(staffProfiles.id, payrollSlips.profileId))
      .where(
        and(
          eq(payrollSlips.pharmacyId, pharmacy.id),
          eq(staffProfiles.userId, user.id),
          eq(payrollRuns.status, "locked"),
        ),
      )
      .orderBy(desc(payrollRuns.month));
    return (
      <>
        <PageHeader title={t("payroll.title")} description={t("payroll.myDescription")} />
        {mine.length === 0 ? (
          <EmptyState icon={Banknote} title={t("payroll.noPayslips")} hint={t("payroll.noPayslipsBody")} />
        ) : (
          <Table>
            <THead>
              <tr>
                <TH>{t("payroll.month")}</TH>
                <TH className="text-right">{t("payroll.net")}</TH>
                <TH className="w-24" />
              </tr>
            </THead>
            <TBody>
              {mine.map((row) => (
                <TR key={row.month} data-my-slip={row.month.slice(0, 7)}>
                  <TD className="font-medium">{f.monthLong(row.month.slice(0, 7))}</TD>
                  <TD className="text-right font-semibold tabular-nums">{f.money(row.net)}</TD>
                  <TD className="text-right">
                    <Link
                      href={`/staff/payroll/${row.month.slice(0, 7)}/${row.profileId}`}
                      className={buttonClass({ variant: "outline", size: "sm" })}
                    >
                      {t("payroll.viewSlip")}
                    </Link>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </>
    );
  }

  const isAdmin = user.role === "admin";
  const view = resolveReportScope(params[REPORT_BRANCH_PARAM], { user, branch, branches }, t);
  // Admins of a single branch see everyone (owners and people without a branch too).
  const branchFilter = isAdmin ? (view.options ? view.scope.branchId : null) : branch.id;
  const thisMonth = today.slice(0, 7);
  const month = isMonth(params.month) && params.month <= thisMonth ? params.month : thisMonth;
  const monthOptions = Array.from({ length: MONTHS_BACK + 1 }, (_, i) => shiftMonth(thisMonth, -i)).map((m, i) => ({
    value: i === 0 ? "" : m,
    label: f.monthLong(m),
  }));
  const rules = await getPayrollRules(db, pharmacy.id);
  const payroll = await loadPayroll(db, { pharmacyId: pharmacy.id, month, timeZone: pharmacy.timezone, rules });
  const slips = visibleSlips(payroll.slips, user, branchFilter);
  const run = payroll.run;
  const status: PayrollStatus = run?.status ?? "draft";
  const locked = status === "locked";
  const days = monthDays(month);

  const actorIds = [run?.reviewedBy, run?.lockedBy].filter((id): id is string => !!id);
  const actors = actorIds.length
    ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, actorIds))
    : [];
  const actorName = (id: string | null | undefined) => actors.find((a) => a.id === id)?.name ?? "—";

  const total = (kinds: readonly PayrollLineKind[]) => round2(slips.reduce((sum, s) => sum + sumKinds(s.lines, kinds), 0));
  const sumOf = (pick: (s: Payslip) => number) => round2(slips.reduce((sum, s) => sum + pick(s), 0));
  const gross = sumOf((s) => s.totals.gross);
  const employerSso = sumOf((s) => s.totals.ssoEmployer);

  const unreviewed = slips.reduce((sum, s) => sum + s.issues.unreviewed, 0);
  const toFix = slips.reduce((sum, s) => sum + s.issues.toFix, 0);
  const noPay = slips.filter((s) => s.issues.noPay);
  const negative = slips.filter((s) => s.totals.net < 0);
  const outside = isAdmin ? payroll.notOnPayroll : [];
  const hasIssues = !locked && (unreviewed > 0 || toFix > 0 || noPay.length > 0 || negative.length > 0 || outside.length > 0);

  const exportHref = (file: string) => {
    const query = new URLSearchParams({ month, file });
    if (branchFilter && isAdmin) query.set(REPORT_BRANCH_PARAM, branchFilter);
    return `/staff/payroll/export?${query}`;
  };
  const periodText = (s: Payslip) =>
    s.fromDay === days.from && s.toDay === days.to
      ? t("payroll.fullMonth")
      : `${f.dayShort(s.fromDay ?? days.from)} – ${f.dayShort(s.toDay ?? days.to)}`;

  return (
    <>
      <PageHeader title={t("payroll.title")} description={t("payroll.description")}>
        {!locked && (
          <RecordAdvanceButton people={slips.map((s) => ({ id: s.profileId, name: s.name }))} today={today} />
        )}
        {!locked && status === "draft" && slips.length > 0 && <MarkReviewedButton month={month} />}
        {isAdmin && !locked && slips.length > 0 && <LockButton month={month} monthLabel={f.monthLong(month)} />}
      </PageHeader>
      <Toolbar>
        <FilterSelect param="month" aria-label={t("payroll.month")} options={monthOptions} />
        {view.options && (
          <FilterSelect param={REPORT_BRANCH_PARAM} aria-label={t("branches.current")} options={view.options} />
        )}
        <Badge tone={STATUS_TONE[status]} data-payroll-status={status}>
          {t(`payroll.status_${status}`)}
        </Badge>
      </Toolbar>
      <p className="mb-4 text-sm text-muted-foreground" data-payroll-note>
        {locked && run?.lockedAt
          ? t("payroll.lockedNote", { date: f.dateTime(run.lockedAt), name: actorName(run.lockedBy) })
          : status === "reviewed" && run?.reviewedAt
            ? `${t("payroll.reviewedNote", { date: f.dateTime(run.reviewedAt), name: actorName(run.reviewedBy) })} ${t("payroll.draftNote")}`
            : t("payroll.draftNote")}
      </p>

      {hasIssues && (
        <Card className="mb-6 border-warning/40" data-payroll-issues>
          <CardContent className="grid gap-2 p-4 text-sm">
            <p className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="size-4 text-warning" />
              {t("payroll.issues")}
            </p>
            {unreviewed > 0 && (
              <p data-issue="unreviewed">
                {t("payroll.unreviewed", { count: unreviewed })}{" "}
                <Link href="/staff/time" className="text-primary underline">
                  {t("payroll.reviewTime")}
                </Link>
              </p>
            )}
            {toFix > 0 && (
              <p data-issue="to-fix">
                {t("payroll.toFix", { count: toFix })}{" "}
                <Link href="/staff/time" className="text-primary underline">
                  {t("payroll.reviewTime")}
                </Link>
              </p>
            )}
            {noPay.map((s) => (
              <p key={s.profileId} data-issue="no-pay">
                {t("payroll.noPay", { name: s.name })}
              </p>
            ))}
            {outside.map((p) => (
              <p key={p.profileId} data-issue="not-on-payroll">
                {t("payroll.notOnPayroll", { name: p.name })}
              </p>
            ))}
            {negative.map((s) => (
              <p key={s.profileId} data-issue="negative">
                {t("payroll.negativeNet", { name: s.name })}
              </p>
            ))}
            {isAdmin && (noPay.length > 0 || outside.length > 0) && (
              <Link href="/staff" className="text-primary underline">
                {t("payroll.setUpStaff")}
              </Link>
            )}
          </CardContent>
        </Card>
      )}

      {slips.length === 0 ? (
        <EmptyState icon={Banknote} title={t("payroll.noStaff")} hint={t("payroll.noStaffBody")} />
      ) : (
        <>
          <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-payroll-summary>
            <StatCard label={t("payroll.totalGross")} value={f.money(gross)} hint={t("payroll.people", { count: slips.length })} icon={Wallet} />
            <StatCard label={t("payroll.totalNet")} value={f.money(sumOf((s) => s.totals.net))} icon={Banknote} tone="success" />
            <StatCard label={t("payroll.totalOt")} value={f.money(total(COLUMNS.ot))} icon={Timer} tone="warning" />
            <StatCard label={t("payroll.totalCommission")} value={f.money(total(COLUMNS.commission))} icon={HandCoins} tone="info" />
            <StatCard label={t("payroll.employerSso")} value={f.money(employerSso)} icon={Landmark} />
            <StatCard
              label={t("payroll.employerCost")}
              value={f.money(round2(gross + employerSso))}
              hint={t("payroll.employerCostHint")}
              icon={Landmark}
            />
          </div>

          <Table>
            <THead>
              <tr>
                <TH>{t("payroll.staff")}</TH>
                <TH>{t("payroll.period")}</TH>
                <TH className="text-right">{t("payroll.basePay")}</TH>
                <TH className="text-right">{t("payroll.otHoliday")}</TH>
                <TH className="text-right">{t("payroll.commission")}</TH>
                <TH className="text-right">{t("payroll.other")}</TH>
                <TH className="text-right">{t("payroll.gross")}</TH>
                <TH className="text-right">{t("payroll.sso")}</TH>
                <TH className="text-right">{t("payroll.advances")}</TH>
                <TH className="text-right">{t("payroll.tax")}</TH>
                <TH className="text-right">{t("payroll.deductions")}</TH>
                <TH className="text-right">{t("payroll.net")}</TH>
              </tr>
            </THead>
            <TBody>
              {slips.map((s) => (
                <TR key={s.profileId} data-payroll-row={s.name}>
                  <TD className="font-medium">
                    <Link href={`/staff/payroll/${month}/${s.profileId}`} className="text-primary hover:underline">
                      {s.name}
                    </Link>
                  </TD>
                  <TD className="text-sm whitespace-nowrap text-muted-foreground">{periodText(s)}</TD>
                  {(["base", "ot", "commission", "other"] as const).map((key) => (
                    <TD key={key} className="text-right whitespace-nowrap tabular-nums" data-col={key}>
                      {f.money(sumKinds(s.lines, COLUMNS[key]))}
                    </TD>
                  ))}
                  <TD className="text-right font-medium tabular-nums" data-col="gross">
                    {f.money(s.totals.gross)}
                  </TD>
                  {(["sso", "advances", "tax", "deductions"] as const).map((key) => (
                    <TD key={key} className="text-right whitespace-nowrap tabular-nums text-muted-foreground" data-col={key}>
                      {f.money(taken(sumKinds(s.lines, COLUMNS[key])))}
                    </TD>
                  ))}
                  <TD className="text-right font-semibold tabular-nums" data-col="net">
                    {f.money(s.totals.net)}
                  </TD>
                </TR>
              ))}
              <TR className="bg-muted/40 font-semibold" data-payroll-total>
                <TD>{t("payroll.total")}</TD>
                <TD />
                {(["base", "ot", "commission", "other"] as const).map((key) => (
                  <TD key={key} className="text-right whitespace-nowrap tabular-nums">
                    {f.money(total(COLUMNS[key]))}
                  </TD>
                ))}
                <TD className="text-right whitespace-nowrap tabular-nums">{f.money(gross)}</TD>
                {(["sso", "advances", "tax", "deductions"] as const).map((key) => (
                  <TD key={key} className="text-right whitespace-nowrap tabular-nums">
                    {f.money(taken(total(COLUMNS[key])))}
                  </TD>
                ))}
                <TD className="text-right whitespace-nowrap tabular-nums">{f.money(sumOf((s) => s.totals.net))}</TD>
              </TR>
            </TBody>
          </Table>

          <section className="mt-6">
            <h2 className="mb-2 font-semibold">{t("payroll.exports")}</h2>
            <div className="flex flex-wrap gap-2">
              <a href={exportHref("bank")} className={buttonClass({ variant: "outline" })} data-export="bank">
                <Download />
                {t("payroll.bankList")}
              </a>
              <a href={exportHref("sso")} className={buttonClass({ variant: "outline" })} data-export="sso">
                <Download />
                {t("payroll.ssoFile")}
              </a>
              <a href={exportHref("summary")} className={buttonClass({ variant: "outline" })} data-export="summary">
                <Download />
                {t("payroll.summaryFile")}
              </a>
            </div>
          </section>
        </>
      )}
    </>
  );
}
