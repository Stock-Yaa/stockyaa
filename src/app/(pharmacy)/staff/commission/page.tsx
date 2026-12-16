import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { HandCoins } from "lucide-react";
import { Badge } from "@/components/ui/card";
import { FilterSelect } from "@/components/ui/list-controls";
import { EmptyState, PageHeader, Toolbar } from "@/components/ui/page";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { getDb } from "@/db";
import { staffProfiles, users } from "@/db/schema";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import {
  getPayrollRules,
  isMonth,
  ownSalesCommission,
  shiftMonth,
  shopSplitPools,
  shopSplitShares,
  type BaseTotals,
} from "@/lib/commission";
import { monthHours } from "@/lib/time-clock";
import { todayInTimezone } from "@/lib/dates";
import type { Format } from "@/lib/format";
import { getFormat } from "@/lib/format-server";
import { pageTitle } from "@/lib/metadata";
import { REPORT_BRANCH_PARAM, resolveReportScope } from "@/lib/report-scope";
import { round2 } from "@/lib/utils";
import { CommissionSettingsButton, StaffRateButton } from "./commission-forms";

export const generateMetadata = pageTitle("commission.title");

/** How many past months the month picker offers. */
const MONTHS_BACK = 24;

/** Amount with the number of bills under it. */
function Amount({ totals, label, f }: { totals: BaseTotals; label: string; f: Format }) {
  return (
    <>
      {f.money(totals.amount)}
      {totals.count > 0 && <p className="text-xs text-muted-foreground">{label}</p>}
    </>
  );
}

/**
 * Monthly commission (Module 4, phase A). Admins see every branch (or one)
 * and set rates; managers see their branch; staff see only their own line.
 */
export default async function CommissionPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; [REPORT_BRANCH_PARAM]?: string }>;
}) {
  const { user, pharmacy, branch, branches } = await requirePharmacy();
  const [t, f, db, params] = await Promise.all([getT(), getFormat(pharmacy), getDb(), searchParams]);
  const view = resolveReportScope(params[REPORT_BRANCH_PARAM], { user, branch, branches }, t);
  const isAdmin = user.role === "admin";
  const ownOnly = user.role === "staff";

  const thisMonth = todayInTimezone(pharmacy.timezone).slice(0, 7);
  const month = isMonth(params.month) && params.month <= thisMonth ? params.month : thisMonth;
  const monthOptions = Array.from({ length: MONTHS_BACK + 1 }, (_, i) => shiftMonth(thisMonth, -i)).map((m, i) => ({
    value: i === 0 ? "" : m,
    label: f.monthLong(m),
  }));
  const rules = await getPayrollRules(db, pharmacy.id);
  const methodLabel = t(rules.commissionMethod === "own_sales" ? "commission.methodOwn" : "commission.methodShop");

  const header = (
    <>
      <PageHeader title={t("commission.title")} description={t("commission.description")}>
        {isAdmin && (
          <CommissionSettingsButton
            method={rules.commissionMethod}
            defaultPct={rules.defaultCommissionPct}
            branches={branches.map((b) => ({ id: b.id, name: b.name, pct: b.shopCommissionPct }))}
          />
        )}
      </PageHeader>
      <Toolbar>
        <FilterSelect param="month" aria-label={t("commission.month")} options={monthOptions} />
        {view.options && (
          <FilterSelect param={REPORT_BRANCH_PARAM} aria-label={t("branches.current")} options={view.options} />
        )}
        <Badge tone="info">{t("commission.methodIs", { method: methodLabel })}</Badge>
        <Badge tone="muted">{t("commission.defaultIs", { pct: f.number(rules.defaultCommissionPct) })}</Badge>
      </Toolbar>
      {ownOnly && <p className="mb-4 text-sm text-muted-foreground">{t("commission.ownOnly")}</p>}
    </>
  );

  if (rules.commissionMethod === "shop_split") {
    const pools = await shopSplitPools(
      db,
      view.scope,
      month,
      pharmacy.timezone,
      rules,
      new Map(branches.map((b) => [b.id, b.shopCommissionPct])),
    );
    const names = new Map(branches.map((b) => [b.id, b.name]));
    // Pools are shared by the paid hours of the time clock, branch by branch.
    const hours = await monthHours(db, view.scope, month, pharmacy.timezone, rules);
    const [myProfile] = await db
      .select({ id: staffProfiles.id })
      .from(staffProfiles)
      .where(and(eq(staffProfiles.userId, user.id), eq(staffProfiles.pharmacyId, pharmacy.id)));
    const allShares = shopSplitShares(pools, hours);
    const shares = (ownOnly ? allShares.filter((s) => s.profileId === myProfile?.id) : allShares);
    const shareNames = shares.length
      ? await db
          .select({ id: staffProfiles.id, name: staffProfiles.name, userName: users.name })
          .from(staffProfiles)
          .leftJoin(users, eq(users.id, staffProfiles.userId))
          .where(and(eq(staffProfiles.pharmacyId, pharmacy.id), inArray(staffProfiles.id, shares.map((s) => s.profileId))))
      : [];
    const nameOfProfile = new Map(shareNames.map((r) => [r.id, r.userName ?? r.name]));
    shares.sort((a, b) => b.amount - a.amount);
    const hoursText = (minutes: number) =>
      t("timeClock.duration", { h: Math.floor(minutes / 60), m: String(Math.round(minutes) % 60).padStart(2, "0") });
    const sharesTable = (
      <section className="mt-6">
        <h2 className="mb-2 font-semibold">{t("commission.shares")}</h2>
        {shares.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("commission.noHours")}</p>
        ) : (
          <Table>
            <THead>
              <tr>
                <TH>{t("commission.staff")}</TH>
                <TH className="text-right">{t("commission.hoursWorked")}</TH>
                <TH className="text-right">{t("commission.commission")}</TH>
              </tr>
            </THead>
            <TBody>
              {shares.map((share) => (
                <TR key={share.profileId}>
                  <TD className="font-medium">{nameOfProfile.get(share.profileId) ?? "—"}</TD>
                  <TD className="text-right tabular-nums">{hoursText(share.minutes)}</TD>
                  <TD className="text-right font-semibold tabular-nums">{f.money(share.amount)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        <p className="mt-2 text-sm text-muted-foreground">{t("commission.sharesHint")}</p>
      </section>
    );
    if (ownOnly) return <>{header}{sharesTable}</>;
    return (
      <>
        {header}
        {pools.length === 0 ? (
          <EmptyState icon={HandCoins} title={t("commission.empty")} hint={t("commission.emptyHint")} />
        ) : (
          <>
            <Table>
              <THead>
                <tr>
                  <TH>{t("commission.branch")}</TH>
                  <TH className="text-right">{t("commission.sales")}</TH>
                  <TH className="text-right">{t("commission.refunds")}</TH>
                  <TH className="text-right">{t("commission.base")}</TH>
                  <TH className="text-right">{t("commission.rate")}</TH>
                  <TH className="text-right">{t("commission.pool")}</TH>
                </tr>
              </THead>
              <TBody>
                {pools.map((p) => (
                  <TR key={p.branchId}>
                    <TD className="font-medium">{names.get(p.branchId) ?? "—"}</TD>
                    <TD className="text-right tabular-nums">
                      <Amount totals={p.sales} label={t("commission.salesCount", { count: p.sales.count })} f={f} />
                    </TD>
                    <TD className="text-right tabular-nums">
                      <Amount totals={p.refunds} label={t("commission.refundsCount", { count: p.refunds.count })} f={f} />
                    </TD>
                    <TD className="text-right tabular-nums">{f.money(p.base)}</TD>
                    <TD className="text-right tabular-nums">{f.number(p.pct)}%</TD>
                    <TD className="text-right font-semibold tabular-nums">{f.money(p.pool)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            {sharesTable}
          </>
        )}
      </>
    );
  }

  const all = await ownSalesCommission(db, view.scope, month, pharmacy.timezone, rules);
  const lines = (ownOnly ? all.filter((l) => l.userId === user.id) : all).sort(
    (a, b) => b.commission - a.commission || b.base - a.base,
  );
  const ids = lines.flatMap((l) => (l.userId ? [l.userId] : []));
  const [people, profiles] = ids.length
    ? await Promise.all([
        db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(and(eq(users.pharmacyId, pharmacy.id), inArray(users.id, ids))),
        db
          .select({ userId: staffProfiles.userId, pct: staffProfiles.commissionPct })
          .from(staffProfiles)
          .where(
            and(eq(staffProfiles.pharmacyId, pharmacy.id), isNotNull(staffProfiles.userId), inArray(staffProfiles.userId, ids)),
          ),
      ])
    : [[], []];
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const ownPct = new Map(profiles.map((p) => [p.userId!, p.pct]));
  const sum = (pick: (l: (typeof lines)[number]) => number) => round2(lines.reduce((s, l) => s + pick(l), 0));

  return (
    <>
      {header}
      {lines.length === 0 ? (
        <EmptyState
          icon={HandCoins}
          title={ownOnly ? t("commission.noSalesYou") : t("commission.empty")}
          hint={t("commission.emptyHint")}
        />
      ) : (
        <Table>
          <THead>
            <tr>
              <TH>{t("commission.staff")}</TH>
              <TH className="text-right">{t("commission.sales")}</TH>
              <TH className="text-right">{t("commission.refunds")}</TH>
              <TH className="text-right">{t("commission.base")}</TH>
              <TH className="text-right">{t("commission.rate")}</TH>
              <TH className="text-right">{t("commission.commission")}</TH>
              {isAdmin && <TH className="w-12" />}
            </tr>
          </THead>
          <TBody>
            {lines.map((line) => {
              const name = line.userId ? (nameOf.get(line.userId) ?? t("commission.unknownSeller")) : t("commission.unknownSeller");
              const own = line.userId ? (ownPct.get(line.userId) ?? null) : null;
              return (
                <TR key={line.userId ?? "none"}>
                  <TD className="font-medium">{name}</TD>
                  <TD className="text-right tabular-nums">
                    <Amount totals={line.sales} label={t("commission.salesCount", { count: line.sales.count })} f={f} />
                  </TD>
                  <TD className="text-right tabular-nums">
                    <Amount
                      totals={line.refunds}
                      label={t("commission.refundsCount", { count: line.refunds.count })}
                      f={f}
                    />
                  </TD>
                  <TD className="text-right tabular-nums">{f.money(line.base)}</TD>
                  <TD className="text-right tabular-nums">
                    {line.pct === null ? (
                      "—"
                    ) : (
                      <>
                        {f.number(line.pct)}%
                        {own === null && (
                          <p className="text-xs text-muted-foreground">{t("commission.defaultTag")}</p>
                        )}
                      </>
                    )}
                  </TD>
                  <TD className="text-right font-semibold tabular-nums">{f.money(line.commission)}</TD>
                  {isAdmin && (
                    <TD className="text-right">
                      {line.userId && nameOf.has(line.userId) && (
                        <StaffRateButton
                          userId={line.userId}
                          name={name}
                          pct={own}
                          defaultPct={rules.defaultCommissionPct}
                        />
                      )}
                    </TD>
                  )}
                </TR>
              );
            })}
            {lines.length > 1 && (
              <TR className="bg-muted/40 font-semibold">
                <TD>{t("commission.total")}</TD>
                <TD className="text-right tabular-nums">{f.money(sum((l) => l.sales.amount))}</TD>
                <TD className="text-right tabular-nums">{f.money(sum((l) => l.refunds.amount))}</TD>
                <TD className="text-right tabular-nums">{f.money(sum((l) => l.base))}</TD>
                <TD />
                <TD className="text-right tabular-nums">{f.money(sum((l) => l.commission))}</TD>
                {isAdmin && <TD />}
              </TR>
            )}
          </TBody>
        </Table>
      )}
    </>
  );
}
