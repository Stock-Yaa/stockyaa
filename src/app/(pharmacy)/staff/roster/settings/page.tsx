import { and, asc, eq, gte } from "drizzle-orm";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonClass } from "@/components/ui/button";
import { Badge, Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page";
import { getDb } from "@/db";
import { openingHourDates } from "@/db/schema";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { todayInTimezone } from "@/lib/dates";
import { getFormat } from "@/lib/format-server";
import { pageTitle } from "@/lib/metadata";
import { getPayrollRules } from "@/lib/payroll-rules";
import { branchSetup } from "@/lib/roster-data";
import { WEEKDAY_LABEL } from "@/lib/staff-labels";
import { deleteSpecialDate, deleteStaffingRule, deleteTemplate } from "./actions";
import {
  DeleteRowButton,
  OpeningHoursForm,
  PharmacistRuleToggle,
  ScheduleSettingsForm,
  SpecialDateForm,
  StaffingRuleForm,
  TemplateForm,
  type WeekHours,
} from "./settings-forms";

export const generateMetadata = pageTitle("roster.settingsTitle");

/** Roster settings of the current branch: opening hours, templates and staffing rules. Admins only. */
export default async function RosterSettingsPage() {
  const { user, pharmacy, branch } = await requirePharmacy();
  if (user.role !== "admin") notFound();
  const [t, f, db] = await Promise.all([getT(), getFormat(pharmacy), getDb()]);
  const today = todayInTimezone(pharmacy.timezone);
  const setup = await branchSetup(db, pharmacy.id, branch.id, today, today);
  const specialDates = await db
    .select()
    .from(openingHourDates)
    .where(and(eq(openingHourDates.pharmacyId, pharmacy.id), eq(openingHourDates.branchId, branch.id), gte(openingHourDates.day, today)))
    .orderBy(asc(openingHourDates.day));
  const { normalHoursDay, breakMinutes } = await getPayrollRules(db, pharmacy.id);
  const hours: WeekHours = Object.fromEntries([...setup.weekly.entries()]);

  return (
    <>
      <PageHeader title={t("roster.settingsTitle")} description={t("roster.settingsDescription", { branch: branch.name })}>
        <Link href="/staff/roster" className={buttonClass({ variant: "outline" })}>
          <ArrowLeft />
          {t("common.back")}
        </Link>
      </PageHeader>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card className="p-5">
          <h2 className="font-semibold">{t("roster.openingHours")}</h2>
          <p className="mb-4 text-sm text-muted-foreground">{t("roster.openingHoursHint")}</p>
          <OpeningHoursForm hours={hours} />
        </Card>

        <Card className="p-5" data-pharmacist-rule={branch.requirePharmacist ? "on" : "off"}>
          <h2 className="font-semibold">{t("roster.pharmacistRule")}</h2>
          <p className={branch.requirePharmacist ? "my-3 text-sm text-success" : "my-3 text-sm text-warning"}>
            {branch.requirePharmacist ? t("roster.pharmacistRuleOn") : t("roster.pharmacistRuleOff")}
          </p>
          <PharmacistRuleToggle on={branch.requirePharmacist} />

          <h2 className="mt-8 font-semibold">{t("roster.templates")}</h2>
          <p className="mb-3 text-sm text-muted-foreground">{t("roster.templatesHint")}</p>
          {setup.templates.length === 0 ? (
            <p className="mb-3 text-sm text-muted-foreground">{t("roster.noTemplates")}</p>
          ) : (
            <ul className="mb-3 divide-y divide-border rounded-lg border border-border text-sm">
              {setup.templates.map((x) => (
                <li key={x.id} className="flex items-center justify-between px-3 py-1.5" data-template={x.name}>
                  <span>
                    <span className="font-medium">{x.name}</span> {x.startsAt}–{x.endsAt}
                    <span className="text-muted-foreground"> · {t("roster.breakMinutes")}: {x.breakMinutes}</span>
                  </span>
                  <DeleteRowButton action={deleteTemplate.bind(null, x.id, branch.id)} />
                </li>
              ))}
            </ul>
          )}
          <TemplateForm breakMinutes={breakMinutes} />
        </Card>

        <Card className="scroll-mt-20 p-5 xl:col-span-2" id="schedule">
          <h2 className="font-semibold">{t("schedule.settingsTitle")}</h2>
          <p className="mb-4 text-sm text-muted-foreground">{t("schedule.settingsHint")}</p>
          <ScheduleSettingsForm
            daysOff={branch.scheduleDaysOff}
            maxRun={branch.scheduleMaxRun}
            breakMinutes={branch.scheduleBreakMinutes}
            normalHours={normalHoursDay}
          />
        </Card>

        <Card className="p-5 xl:col-span-2">
          <h2 className="font-semibold">{t("roster.staffingRules")}</h2>
          <p className="mb-3 text-sm text-muted-foreground">{t("roster.staffingRulesHint")}</p>
          {setup.rules.length === 0 ? (
            <p className="mb-3 text-sm text-muted-foreground">{t("roster.noRules")}</p>
          ) : (
            <ul className="mb-4 divide-y divide-border rounded-lg border border-border text-sm">
              {setup.rules.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2" data-staffing-rule>
                  <span className="font-medium tabular-nums">
                    {r.slotStart}–{r.slotEnd}
                  </span>
                  <span className="text-muted-foreground">{r.weekdays.map((d) => t(WEEKDAY_LABEL[d])).join(", ")}</span>
                  <span className="flex flex-wrap gap-1">
                    <Badge>
                      {t("roster.ruleSummary", { people: r.maxPeople ? `${r.minPeople}–${r.maxPeople}` : `≥ ${r.minPeople}` })}
                    </Badge>
                    {r.pharmacists > 0 && <Badge tone="success">{`${t("roster.needPharmacists")} ${r.pharmacists}`}</Badge>}
                    {r.assistants > 0 && <Badge tone="info">{`${t("roster.needAssistants")} ${r.assistants}`}</Badge>}
                    {r.cashiers > 0 && <Badge tone="info">{`${t("roster.needCashiers")} ${r.cashiers}`}</Badge>}
                  </span>
                  <span className="ml-auto">
                    <DeleteRowButton action={deleteStaffingRule.bind(null, r.id, branch.id)} />
                  </span>
                </li>
              ))}
            </ul>
          )}
          <StaffingRuleForm />
        </Card>

        <Card className="p-5 xl:col-span-2">
          <h2 className="font-semibold">{t("roster.specialDates")}</h2>
          <p className="mb-3 text-sm text-muted-foreground">{t("roster.specialDatesHint")}</p>
          {specialDates.length === 0 ? (
            <p className="mb-3 text-sm text-muted-foreground">{t("roster.noSpecialDates")}</p>
          ) : (
            <ul className="mb-4 divide-y divide-border rounded-lg border border-border text-sm">
              {specialDates.map((d) => (
                <li key={d.id} className="flex items-center gap-4 px-3 py-1.5" data-special-date={d.day}>
                  <span className="w-32 font-medium">{f.day(d.day)}</span>
                  <span>{d.opensAt ? `${d.opensAt}–${d.closesAt}` : t("roster.closed")}</span>
                  <span className="text-muted-foreground">{d.note}</span>
                  <span className="ml-auto">
                    <DeleteRowButton action={deleteSpecialDate.bind(null, d.id, branch.id)} />
                  </span>
                </li>
              ))}
            </ul>
          )}
          <SpecialDateForm />
        </Card>
      </div>
    </>
  );
}
