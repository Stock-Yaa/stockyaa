import { and, asc, desc, eq, ne } from "drizzle-orm";
import { redirect } from "next/navigation";
import { Badge } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { getDb } from "@/db";
import { otRateHistory, salaryHistory, staffEmployments, staffProfiles, users, type StaffProfile } from "@/db/schema";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { todayInTimezone } from "@/lib/dates";
import { getFormat } from "@/lib/format-server";
import { pageTitle } from "@/lib/metadata";
import { getPayrollRules } from "@/lib/payroll-rules";
import { ROLE_LABEL } from "@/lib/roles";
import { minimumOt, rowOn } from "@/lib/roster";
import { POSITION_LABEL, WEEKDAY_LABEL } from "@/lib/staff-labels";
import { StaffFormButton, type StaffFormValues } from "./staff-form";

export const generateMetadata = pageTitle("staff.title");

type Row = {
  key: string;
  name: string;
  role: "admin" | "manager" | "staff" | null;
  isActive: boolean;
  branchName: string | null;
  profile: StaffProfile | null;
};

/**
 * Staff (Module 4, phase B): everyone who works in the pharmacy, with or
 * without a login, and what payroll needs about them. Admins only.
 */
export default async function StaffPage() {
  const { user, pharmacy, branches } = await requirePharmacy();
  if (user.role !== "admin") redirect("/staff/time");
  const [t, f, db] = await Promise.all([getT(), getFormat(pharmacy), getDb()]);
  const today = todayInTimezone(pharmacy.timezone);

  const people = await db
    .select({ id: users.id, name: users.name, role: users.role, branchId: users.branchId, isActive: users.isActive })
    .from(users)
    .where(and(eq(users.pharmacyId, pharmacy.id), ne(users.role, "superadmin")))
    .orderBy(asc(users.name));
  const profiles = await db
    .select()
    .from(staffProfiles)
    .where(eq(staffProfiles.pharmacyId, pharmacy.id))
    .orderBy(asc(staffProfiles.name));
  const periods = await db
    .select()
    .from(staffEmployments)
    .where(eq(staffEmployments.pharmacyId, pharmacy.id))
    .orderBy(desc(staffEmployments.startDate));
  const rates = await db
    .select()
    .from(salaryHistory)
    .where(eq(salaryHistory.pharmacyId, pharmacy.id))
    .orderBy(desc(salaryHistory.effectiveFrom));

  const otRates = await db
    .select()
    .from(otRateHistory)
    .where(eq(otRateHistory.pharmacyId, pharmacy.id))
    .orderBy(desc(otRateHistory.effectiveFrom));
  const rules = await getPayrollRules(db, pharmacy.id);

  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const profileOfUser = new Map(profiles.filter((p) => p.userId).map((p) => [p.userId!, p]));
  const rows: Row[] = [
    ...people.map((u) => ({
      key: `u:${u.id}`,
      name: u.name,
      role: u.role === "admin" || u.role === "manager" ? u.role : ("staff" as const),
      isActive: u.isActive,
      branchName: u.role === "admin" ? t("staff.allBranches") : u.branchId ? (branchName.get(u.branchId) ?? null) : null,
      profile: profileOfUser.get(u.id) ?? null,
    })),
    ...profiles
      .filter((p) => !p.userId)
      .map((p) => ({
        key: `p:${p.id}`,
        name: p.name,
        role: null,
        isActive: true,
        branchName: p.branchId ? (branchName.get(p.branchId) ?? null) : t("staff.anyBranch"),
        profile: p,
      })),
  ];

  const branchOptions = branches.filter((b) => b.isActive).map((b) => ({ id: b.id, name: b.name }));
  const valuesOf = (row: Row): StaffFormValues => {
    const p = row.profile;
    const mine = p ? periods.filter((e) => e.profileId === p.id) : [];
    const myRates = p ? rates.filter((r) => r.profileId === p.id) : [];
    const myOt = p
      ? otRates
          .filter((r) => r.profileId === p.id)
          .map(({ mode, rate, holidayRate, effectiveFrom }) => ({ mode, rate, holidayRate, from: effectiveFrom }))
      : [];
    const ot = rowOn(myOt, today);
    const current = myRates.find((r) => r.effectiveFrom <= today) ?? myRates.at(-1);
    return {
      person: row.key,
      name: row.name,
      hasLogin: row.role !== null,
      branchId: p?.branchId ?? null,
      positions: p?.positions ?? [],
      weeklyDayOff: p?.weeklyDayOff ?? null,
      startDate: mine[0]?.startDate ?? "",
      endDate: mine[0]?.endDate ?? "",
      ended: !!mine[0]?.endDate,
      periods: mine.map((e) => ({ startDate: e.startDate, endDate: e.endDate })),
      payType: current?.payType ?? "monthly",
      payAmount: current?.amount ?? null,
      rates: myRates.map((r) => ({ payType: r.payType, amount: r.amount, effectiveFrom: r.effectiveFrom })),
      otMode: ot?.mode ?? "multiplier",
      otRate: ot?.rate ?? null,
      otHolidayRate: ot?.holidayRate ?? null,
      otRates: myOt,
      inSso: p?.inSso ?? true,
      nationalId: p?.nationalId ?? "",
      whtType: p?.whtType ?? "none",
      whtValue: p?.whtValue ?? null,
      bankName: p?.bankName ?? "",
      bankAccount: p?.bankAccount ?? "",
      hasPin: !!p?.pinHash,
    };
  };
  const status = (row: Row) => {
    const p = row.profile;
    const mine = p ? periods.filter((e) => e.profileId === p.id) : [];
    const latest = mine[0];
    if (!latest) return <Badge tone="warning">{t("staff.notSetUp")}</Badge>;
    if (latest.startDate > today) return <Badge tone="info">{t("staff.startsOn", { date: f.day(latest.startDate) })}</Badge>;
    if (latest.endDate && latest.endDate < today) return <Badge tone="muted">{t("staff.leftOn", { date: f.day(latest.endDate) })}</Badge>;
    return (
      <>
        <Badge tone="success">{t("staff.employed")}</Badge>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {latest.endDate
            ? t("staff.period", { from: f.day(latest.startDate), to: f.day(latest.endDate) })
            : t("staff.since", { date: f.day(latest.startDate) })}
        </p>
      </>
    );
  };

  /** The fixed overtime rate under the pay, with a warning when it is below the legal minimum. */
  const otNote = (values: StaffFormValues) => {
    if (values.otMode !== "fixed" || values.otRate === null) return null;
    const least = minimumOt(values.rates.map((r) => ({ ...r, from: r.effectiveFrom })), today, rules);
    const low = least
      ? values.otRate < least.workday
        ? least.workday
        : values.otHolidayRate !== null && values.otHolidayRate < least.holiday
          ? least.holiday
          : null
      : null;
    return (
      <>
        <p className="text-xs text-muted-foreground">
          {t(values.otHolidayRate === null ? "staff.otPerHour" : "staff.otPerHourHoliday", {
            rate: f.money(values.otRate),
            holiday: f.money(values.otHolidayRate),
          })}
        </p>
        {low !== null && (
          <p className="text-xs text-warning" data-ot-low>
            {t("staff.otBelowMinimum", { amount: f.number(low) })}
          </p>
        )}
      </>
    );
  };

  const newValues: StaffFormValues = {
    ...valuesOf({ key: "new", name: "", role: null, isActive: true, branchName: null, profile: null }),
  };

  return (
    <>
      <PageHeader title={t("staff.title")} description={t("staff.description")}>
        <StaffFormButton values={newValues} branches={branchOptions} today={today} rules={rules} />
      </PageHeader>
      <Table>
        <THead>
          <tr>
            <TH>{t("staff.name")}</TH>
            <TH>{t("staff.branch")}</TH>
            <TH>{t("staff.positions")}</TH>
            <TH className="text-right">{t("staff.pay")}</TH>
            <TH>{t("staff.employment")}</TH>
            <TH className="w-12" />
          </tr>
        </THead>
        <TBody>
          {rows.map((row) => {
            const values = valuesOf(row);
            return (
              <TR key={row.key} className={row.isActive ? undefined : "opacity-60"}>
                <TD>
                  <p className="font-medium">{row.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {row.role ? t(ROLE_LABEL[row.role]) : t("staff.noLogin")}
                    {!row.isActive && ` · ${t("staff.loginOff")}`}
                    {values.weeklyDayOff !== null && ` · ${t("staff.dayOffIs", { day: t(WEEKDAY_LABEL[values.weeklyDayOff]) })}`}
                  </p>
                </TD>
                <TD>{row.branchName ?? "—"}</TD>
                <TD>
                  <div className="flex flex-wrap gap-1">
                    {values.positions.length === 0
                      ? "—"
                      : values.positions.map((p) => (
                          <Badge key={p} tone="muted">
                            {t(POSITION_LABEL[p as keyof typeof POSITION_LABEL])}
                          </Badge>
                        ))}
                  </div>
                </TD>
                <TD className="text-right tabular-nums">
                  {values.payAmount === null
                    ? "—"
                    : t(values.payType === "monthly" ? "staff.perMonth" : "staff.perHour", {
                        amount: f.money(values.payAmount),
                      })}
                  {otNote(values)}
                </TD>
                <TD>{status(row)}</TD>
                <TD className="text-right">
                  <StaffFormButton values={values} branches={branchOptions} today={today} rules={rules} />
                </TD>
              </TR>
            );
          })}
        </TBody>
      </Table>
      <p className="mt-3 text-sm text-muted-foreground">{t("staff.footnote")}</p>
    </>
  );
}
