import { and, eq } from "drizzle-orm";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonClass } from "@/components/ui/button";
import { Badge, Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { getDb } from "@/db";
import { staffProfiles, type PayrollStatus } from "@/db/schema";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { isMonth, monthDays } from "@/lib/commission";
import { todayInTimezone } from "@/lib/dates";
import { getFormat } from "@/lib/format-server";
import { pageTitle } from "@/lib/metadata";
import { DEDUCTION_KINDS, EARNING_KINDS, type PayLine } from "@/lib/payroll";
import { loadPayroll, payrollRun, visibleSlips } from "@/lib/payroll-data";
import { getPayrollRules } from "@/lib/payroll-rules";
import { PAY_LABEL } from "@/lib/staff-labels";
import { STATUS_TONE } from "../../columns";
import {
  AddLineButton,
  DeleteAdvanceButton,
  DeleteLineButton,
  PrintSlipButton,
  RecordAdvanceButton,
} from "../../payroll-forms";
import { lineText } from "../../slip-text";

export const generateMetadata = pageTitle("payroll.payslip");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * One person's payslip for a month, printable (Thai or English, the app's
 * language). Staff see their own once the month is locked; managers their
 * branch's; admins anyone's. While the month is open, managers add lines and
 * advances here.
 */
export default async function PayslipPage({ params }: { params: Promise<{ month: string; profileId: string }> }) {
  const { month, profileId } = await params;
  if (!isMonth(month) || !UUID.test(profileId)) notFound();
  const { user, pharmacy, branch, branches } = await requirePharmacy();
  const [t, f, db] = await Promise.all([getT(), getFormat(pharmacy), getDb()]);
  const today = todayInTimezone(pharmacy.timezone);
  if (month > today.slice(0, 7)) notFound();

  const [profile] = await db
    .select({ id: staffProfiles.id, userId: staffProfiles.userId })
    .from(staffProfiles)
    .where(and(eq(staffProfiles.id, profileId), eq(staffProfiles.pharmacyId, pharmacy.id)));
  if (!profile) notFound();
  const isStaff = user.role === "staff";
  if (isStaff && profile.userId !== user.id) notFound();

  if (isStaff) {
    const run = await payrollRun(db, pharmacy.id, month);
    if (run?.status !== "locked") {
      return (
        <>
          <PageHeader title={t("payroll.payslip")}>
            <Link href="/staff/payroll" className={buttonClass({ variant: "outline" })}>
              <ArrowLeft />
              {t("payroll.back")}
            </Link>
          </PageHeader>
          <p className="text-muted-foreground" data-slip-pending>
            {t("payroll.notApproved", { month: f.monthLong(month) })}
          </p>
        </>
      );
    }
  }

  const rules = await getPayrollRules(db, pharmacy.id);
  const payroll = await loadPayroll(db, { pharmacyId: pharmacy.id, month, timeZone: pharmacy.timezone, rules });
  const branchFilter = user.role === "admin" ? null : branch.id;
  const slip = visibleSlips(payroll.slips, user, branchFilter).find((s) => s.profileId === profileId);
  if (!slip) notFound();

  const status: PayrollStatus = payroll.run?.status ?? "draft";
  const locked = status === "locked";
  const canEdit = !locked && !isStaff;
  const days = monthDays(month);
  const branchName = slip.branchId ? (branches.find((b) => b.id === slip.branchId)?.name ?? "—") : t("payroll.allBranches");
  const earnings = slip.lines.filter((l) => EARNING_KINDS.includes(l.kind));
  const deductions = slip.lines.filter((l) => DEDUCTION_KINDS.includes(l.kind));
  const employer = slip.lines.find((l) => l.kind === "sso_employer");

  const lineRow = (line: PayLine, index: number, sign: 1 | -1) => {
    const text = lineText(line, t, f);
    const removable = canEdit && line.sourceId;
    return (
      <TR key={`${line.kind}-${index}`} data-slip-line={line.kind}>
        <TD className="font-medium">{text.label}</TD>
        <TD className="text-sm text-muted-foreground">{text.detail}</TD>
        <TD className="text-right tabular-nums" data-amount={line.amount}>
          {f.money(sign * line.amount)}
        </TD>
        {canEdit && (
          <TD className="w-12 text-right print:hidden">
            {removable &&
              (line.kind === "advance" ? <DeleteAdvanceButton id={line.sourceId!} /> : <DeleteLineButton id={line.sourceId!} />)}
          </TD>
        )}
      </TR>
    );
  };

  return (
    <>
      <div className="print:hidden">
        <PageHeader title={t("payroll.payslip")}>
          <Link href={`/staff/payroll?month=${month}`} className={buttonClass({ variant: "outline" })}>
            <ArrowLeft />
            {t("payroll.back")}
          </Link>
          {canEdit && <AddLineButton month={month} profileId={slip.profileId} name={slip.name} />}
          {canEdit && <RecordAdvanceButton people={[{ id: slip.profileId, name: slip.name }]} today={today} profileId={slip.profileId} />}
          <PrintSlipButton />
        </PageHeader>
      </div>

      <Card className="mx-auto max-w-3xl print:border-0 print:shadow-none" data-payslip>
        <CardContent className="grid gap-6 p-6">
          <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
            <div>
              <p className="text-lg font-semibold">{pharmacy.name}</p>
              {pharmacy.address && <p className="text-sm text-muted-foreground">{pharmacy.address}</p>}
              {pharmacy.taxId && <p className="text-sm text-muted-foreground">{pharmacy.taxId}</p>}
            </div>
            <div className="text-right">
              <p className="text-lg font-semibold">{t("payroll.slipFor", { month: f.monthLong(month) })}</p>
              <Badge tone={STATUS_TONE[status]} data-slip-status={status}>
                {t(`payroll.status_${status}`)}
              </Badge>
            </div>
          </header>

          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">{t("payroll.employee")}</dt>
              <dd className="font-medium" data-slip-name>
                {slip.name}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("payroll.branch")}</dt>
              <dd>{branchName}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("payroll.period")}</dt>
              <dd data-slip-period>
                {slip.fromDay === days.from && slip.toDay === days.to
                  ? t("payroll.fullMonth")
                  : `${f.day(slip.fromDay)} – ${f.day(slip.toDay)}`}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("payroll.payType")}</dt>
              <dd>{slip.payType ? t(PAY_LABEL[slip.payType]) : "—"}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">{t("payroll.bank")}</dt>
              <dd>{slip.bankAccount ? `${slip.bankName ?? ""} ${slip.bankAccount}`.trim() : t("payroll.noBank")}</dd>
            </div>
          </dl>

          {!locked && <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">{t("payroll.draftSlip")}</p>}

          <section>
            <h2 className="mb-2 font-semibold">{t("payroll.earnings")}</h2>
            <Table>
              <THead>
                <tr>
                  <TH>{t("payroll.item")}</TH>
                  <TH>{t("payroll.detail")}</TH>
                  <TH className="text-right">{t("payroll.amount")}</TH>
                  {canEdit && <TH className="print:hidden" />}
                </tr>
              </THead>
              <TBody>
                {earnings.map((line, i) => lineRow(line, i, 1))}
                <TR className="font-semibold">
                  <TD>{t("payroll.grossPay")}</TD>
                  <TD />
                  <TD className="text-right tabular-nums" data-slip-gross>
                    {f.money(slip.totals.gross)}
                  </TD>
                  {canEdit && <TD className="print:hidden" />}
                </TR>
              </TBody>
            </Table>
          </section>

          <section>
            <h2 className="mb-2 font-semibold">{t("payroll.deductionsTitle")}</h2>
            <Table>
              <THead>
                <tr>
                  <TH>{t("payroll.item")}</TH>
                  <TH>{t("payroll.detail")}</TH>
                  <TH className="text-right">{t("payroll.amount")}</TH>
                  {canEdit && <TH className="print:hidden" />}
                </tr>
              </THead>
              <TBody>
                {deductions.map((line, i) => lineRow(line, i, -1))}
                <TR className="font-semibold">
                  <TD>{t("payroll.totalDeductions")}</TD>
                  <TD />
                  <TD className="text-right tabular-nums" data-slip-deductions>
                    {f.money(slip.totals.deductions)}
                  </TD>
                  {canEdit && <TD className="print:hidden" />}
                </TR>
              </TBody>
            </Table>
          </section>

          <div className="flex items-center justify-between rounded-lg bg-primary/10 px-4 py-3">
            <span className="text-lg font-semibold">{t("payroll.netPay")}</span>
            <span className="text-2xl font-bold tabular-nums" data-slip-net>
              {f.money(slip.totals.net)}
            </span>
          </div>

          {employer && (
            <p className="text-sm text-muted-foreground" data-slip-employer>
              {t("payroll.employerNote", {
                pct: f.number(employer.rate),
                wage: f.money(employer.quantity),
                amount: f.money(employer.amount),
              })}
            </p>
          )}
        </CardContent>
      </Card>
    </>
  );
}
