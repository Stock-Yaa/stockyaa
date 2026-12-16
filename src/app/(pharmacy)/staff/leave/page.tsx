import { and, desc, eq, gte, inArray, lte } from "drizzle-orm";
import { CalendarOff, Settings } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { Badge } from "@/components/ui/card";
import { FilterSelect } from "@/components/ui/list-controls";
import { EmptyState, PageHeader, Toolbar } from "@/components/ui/page";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { getDb } from "@/db";
import { LEAVE_KINDS, leaveRecords } from "@/db/schema";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { todayInTimezone } from "@/lib/dates";
import { getFormat } from "@/lib/format-server";
import { getLeavePolicies, leaveUsed, serviceMonthsOn } from "@/lib/leave";
import { pageTitle } from "@/lib/metadata";
import { LEAVE_LABEL } from "@/lib/staff-labels";
import { DeleteLeaveButton, RecordLeaveButton } from "./leave-forms";
import { leavePeople } from "./people";

export const generateMetadata = pageTitle("leave.title");

/**
 * Leave (Module 4, phase C): what each person has taken this year and the
 * paid days left of each legal entitlement. Managers and admins record
 * leave; staff see only their own.
 */
export default async function LeavePage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const { user, pharmacy, branch } = await requirePharmacy();
  const [t, f, db, params] = await Promise.all([getT(), getFormat(pharmacy), getDb(), searchParams]);
  const canManage = user.role !== "staff";
  const today = todayInTimezone(pharmacy.timezone);
  const thisYear = Number(today.slice(0, 4));
  const years = [thisYear - 1, thisYear, thisYear + 1];
  const year = years.includes(Number(params.year)) ? Number(params.year) : thisYear;
  // Entitlements are checked on the last day of a past year, today otherwise.
  const asOf = year < thisYear ? `${year}-12-31` : today;

  const people = await leavePeople(db, pharmacy.id, user, branch);
  const profileIds = people.flatMap((p) => (p.profileId ? [p.profileId] : []));
  const nameOf = new Map(people.flatMap((p) => (p.profileId ? [[p.profileId, p.name] as const] : [])));
  const [policies, used, records, service] = await Promise.all([
    getLeavePolicies(db, pharmacy.id),
    leaveUsed(db, pharmacy.id, String(year), profileIds),
    profileIds.length === 0
      ? []
      : db
          .select()
          .from(leaveRecords)
          .where(
            and(
              eq(leaveRecords.pharmacyId, pharmacy.id),
              inArray(leaveRecords.profileId, profileIds),
              gte(leaveRecords.startDate, `${year}-01-01`),
              lte(leaveRecords.startDate, `${year}-12-31`),
            ),
          )
          .orderBy(desc(leaveRecords.startDate)),
    Promise.all(profileIds.map(async (id) => [id, await serviceMonthsOn(db, id, asOf)] as const)).then((rows) => new Map(rows)),
  ]);
  const kinds = LEAVE_KINDS.filter((k) => k !== "unpaid");
  const days = (n: number) => t("leave.daysValue", { days: f.number(n) });

  return (
    <>
      <PageHeader title={t("leave.title")} description={canManage ? t("leave.description") : t("leave.myDescription")}>
        {user.role === "admin" && (
          <Link href="/staff/settings#leave" className={buttonClass({ variant: "outline" })}>
            <Settings />
            {t("leave.policiesTitle")}
          </Link>
        )}
        {canManage && <RecordLeaveButton people={people.map((p) => ({ key: p.key, name: p.name }))} today={today} />}
      </PageHeader>

      <Toolbar>
        <FilterSelect
          param="year"
          aria-label={t("roster.year")}
          options={years.map((y) => ({ value: y === thisYear ? "" : String(y), label: String(y) }))}
        />
      </Toolbar>

      <section className="mb-8">
        <h2 className="mb-2 font-semibold">{t("leave.balances")}</h2>
        <Table>
          <THead>
            <tr>
              <TH>{t("leave.person")}</TH>
              {kinds.map((k) => (
                <TH key={k}>{t(LEAVE_LABEL[k])}</TH>
              ))}
              <TH>{t("leave.kind_unpaid")}</TH>
            </tr>
          </THead>
          <TBody>
            {people.map((p) => {
              const mine = p.profileId ? used.get(p.profileId) : undefined;
              const months = p.profileId ? (service.get(p.profileId) ?? null) : null;
              return (
                <TR key={p.key} data-leave-person={p.name}>
                  <TD className="font-medium">{p.name}</TD>
                  {kinds.map((k) => {
                    const policy = policies[k];
                    const use = mine?.get(k) ?? { days: 0, paidDays: 0 };
                    const eligible = policy.minServiceMonths === 0 || (months !== null && months >= policy.minServiceMonths);
                    const left = Math.max(0, policy.paidDays - use.paidDays);
                    return (
                      <TD key={k} className="text-sm" data-leave-cell={k}>
                        <p className="tabular-nums">
                          {t("leave.used")}: {days(use.days)}
                        </p>
                        {eligible ? (
                          <p className={left > 0 ? "text-xs text-muted-foreground" : "text-xs text-warning"}>
                            {t("leave.left")}: <span data-leave-left={left}>{days(left)}</span>
                            {policy.allowanceDays === null && ` · ${t("leave.asNeeded")}`}
                          </p>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            {t("leave.notYetEligible", { months: policy.minServiceMonths })}
                          </p>
                        )}
                      </TD>
                    );
                  })}
                  <TD className="text-sm tabular-nums">{days(mine?.get("unpaid")?.days ?? 0)}</TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      </section>

      <section>
        <h2 className="mb-2 font-semibold">{t("leave.records", { year })}</h2>
        {records.length === 0 ? (
          <EmptyState icon={CalendarOff} title={t("leave.noRecords", { year })} />
        ) : (
          <Table>
            <THead>
              <tr>
                <TH>{t("leave.person")}</TH>
                <TH>{t("leave.kind")}</TH>
                <TH>{t("leave.from")}</TH>
                <TH>{t("leave.to")}</TH>
                <TH className="text-right">{t("leave.days")}</TH>
                <TH>{t("leave.paid")}</TH>
                <TH>{t("leave.note")}</TH>
                {canManage && <TH className="w-12" />}
              </tr>
            </THead>
            <TBody>
              {records.map((r) => (
                <TR key={r.id} data-leave-record={r.kind}>
                  <TD className="font-medium">{nameOf.get(r.profileId) ?? "—"}</TD>
                  <TD>{t(LEAVE_LABEL[r.kind])}</TD>
                  <TD className="whitespace-nowrap tabular-nums">{f.day(r.startDate)}</TD>
                  <TD className="whitespace-nowrap tabular-nums">{f.day(r.endDate)}</TD>
                  <TD className="text-right tabular-nums">{f.number(r.days)}</TD>
                  <TD>
                    <Badge tone={r.paidDays >= r.days ? "success" : r.paidDays > 0 ? "warning" : "muted"} data-leave-paid={r.paidDays}>
                      {t("leave.paidOf", { paid: f.number(r.paidDays), days: f.number(r.days) })}
                    </Badge>
                  </TD>
                  <TD className="max-w-56 text-sm text-muted-foreground">{r.note ?? ""}</TD>
                  {canManage && (
                    <TD className="text-right">
                      <DeleteLeaveButton id={r.id} />
                    </TD>
                  )}
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </section>
    </>
  );
}
