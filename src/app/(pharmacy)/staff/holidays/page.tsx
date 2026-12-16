import { and, asc, count, eq, gte, lte } from "drizzle-orm";
import { PartyPopper } from "lucide-react";
import { notFound } from "next/navigation";
import { Badge, Card } from "@/components/ui/card";
import { FilterSelect } from "@/components/ui/list-controls";
import { EmptyState, PageHeader, Toolbar } from "@/components/ui/page";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { getDb } from "@/db";
import { publicHolidays } from "@/db/schema";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { todayInTimezone } from "@/lib/dates";
import { getFormat } from "@/lib/format-server";
import { pageTitle } from "@/lib/metadata";
import { WEEKDAY_LABEL } from "@/lib/staff-labels";
import { weekdayOf } from "@/lib/roster";
import { CopyYearButton, DeleteHolidayButton, HolidayForm } from "./holiday-forms";

export const generateMetadata = pageTitle("roster.holidaysTitle");

/** The law asks for at least this many public holidays a year. */
const MIN_HOLIDAYS = 13;

/** The pharmacy's public holiday calendar (one for every branch). Admins only. */
export default async function HolidaysPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const { user, pharmacy } = await requirePharmacy();
  if (user.role !== "admin") notFound();
  const [t, f, db, params] = await Promise.all([getT(), getFormat(pharmacy), getDb(), searchParams]);
  const thisYear = Number(todayInTimezone(pharmacy.timezone).slice(0, 4));
  const years = [thisYear - 1, thisYear, thisYear + 1];
  const year = years.includes(Number(params.year)) ? Number(params.year) : thisYear;

  const inYear = (y: number) =>
    and(eq(publicHolidays.pharmacyId, pharmacy.id), gte(publicHolidays.day, `${y}-01-01`), lte(publicHolidays.day, `${y}-12-31`));
  const [rows, [previous]] = await Promise.all([
    db.select().from(publicHolidays).where(inYear(year)).orderBy(asc(publicHolidays.day)),
    db.select({ n: count() }).from(publicHolidays).where(inYear(year - 1)),
  ]);

  return (
    <>
      <PageHeader title={t("roster.holidaysTitle")} description={t("roster.holidaysDescription")}>
        {previous.n > 0 && <CopyYearButton from={year - 1} />}
      </PageHeader>
      <Toolbar>
        <FilterSelect
          param="year"
          aria-label={t("roster.year")}
          options={years.map((y) => ({ value: y === thisYear ? "" : String(y), label: String(y) }))}
        />
        <Badge tone={rows.length >= MIN_HOLIDAYS ? "success" : "warning"} data-holiday-count={rows.length}>
          {t("roster.holidaysCount", { count: rows.length })}
        </Badge>
        {rows.length < MIN_HOLIDAYS && <span className="text-sm text-muted-foreground">{t("roster.minHolidaysHint")}</span>}
      </Toolbar>

      <Card className="mb-6 p-5">
        <HolidayForm year={String(year)} />
      </Card>

      {rows.length === 0 ? (
        <EmptyState
          icon={PartyPopper}
          title={t("roster.noHolidays", { year })}
          hint={t("roster.noHolidaysHint")}
        />
      ) : (
        <Table>
          <THead>
            <tr>
              <TH>{t("roster.holidayDate")}</TH>
              <TH>{t("roster.day")}</TH>
              <TH>{t("roster.holidayName")}</TH>
              <TH className="w-12" />
            </tr>
          </THead>
          <TBody>
            {rows.map((h) => (
              <TR key={h.id} data-holiday={h.day}>
                <TD className="whitespace-nowrap tabular-nums">{f.day(h.day)}</TD>
                <TD>{t(WEEKDAY_LABEL[weekdayOf(h.day)])}</TD>
                <TD className="font-medium">{h.name}</TD>
                <TD className="text-right">
                  <DeleteHolidayButton id={h.id} />
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </>
  );
}
