import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { staffProfiles } from "@/db/schema";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { isMonth } from "@/lib/commission";
import type { CsvCell } from "@/lib/csv";
import { todayInTimezone } from "@/lib/dates";
import { loadPayroll, visibleSlips } from "@/lib/payroll-data";
import { getPayrollRules } from "@/lib/payroll-rules";
import { REPORT_BRANCH_PARAM, resolveReportScope } from "@/lib/report-scope";
import { round2 } from "@/lib/utils";
import { xlsxResponse } from "@/lib/xlsx";
import { COLUMNS, sumKinds, taken } from "../columns";

/**
 * Payroll downloads as Excel: `file=bank` (transfer list), `file=sso`
 * (social security: ID number, wage counted and contributions) or `file=summary`.
 * Managers get their branch's people; a month not yet locked is marked draft.
 */
export async function GET(request: Request) {
  const { user, pharmacy, branch, branches } = await requirePharmacy();
  const t = await getT();
  if (user.role === "staff") return new Response(t("payroll.managersOnly"), { status: 403 });
  const url = new URL(request.url);
  const month = url.searchParams.get("month") ?? "";
  const file = url.searchParams.get("file");
  const today = todayInTimezone(pharmacy.timezone);
  if (!isMonth(month) || month > today.slice(0, 7) || (file !== "bank" && file !== "sso" && file !== "summary")) {
    return new Response(t("common.notFound"), { status: 404 });
  }

  const db = await getDb();
  const rules = await getPayrollRules(db, pharmacy.id);
  const payroll = await loadPayroll(db, { pharmacyId: pharmacy.id, month, timeZone: pharmacy.timezone, rules });
  const view = resolveReportScope(url.searchParams.get(REPORT_BRANCH_PARAM) ?? undefined, { user, branch, branches }, t);
  const branchFilter = user.role === "admin" ? (view.options ? view.scope.branchId : null) : branch.id;
  const slips = visibleSlips(payroll.slips, user, branchFilter);
  const branchName = (id: string | null) => (id ? (branches.find((b) => b.id === id)?.name ?? "") : t("payroll.allBranches"));
  // File names stay ASCII (HTTP headers).
  const draft = payroll.run?.status === "locked" ? "" : "-draft";

  let rows: CsvCell[][];
  let money: number[];
  let sheetName: string;
  if (file === "bank") {
    rows = [
      [t("payroll.col_name"), t("payroll.col_branch"), t("payroll.col_bank"), t("payroll.col_account"), t("payroll.col_net")],
      ...slips.map((s): CsvCell[] => [s.name, branchName(s.branchId), s.bankName, s.bankAccount, s.totals.net]),
      [t("payroll.total"), null, null, null, round2(slips.reduce((sum, s) => sum + s.totals.net, 0))],
    ];
    money = [4];
    sheetName = t("payroll.sheetBank");
  } else if (file === "sso") {
    const insured = slips.filter((s) => s.totals.ssoEmployee > 0 || s.totals.ssoEmployer > 0);
    // Read from the profile even for a locked month, so an ID added or corrected later still shows.
    const idRows = insured.length
      ? await db
          .select({ id: staffProfiles.id, nationalId: staffProfiles.nationalId })
          .from(staffProfiles)
          .where(
            and(
              eq(staffProfiles.pharmacyId, pharmacy.id),
              inArray(staffProfiles.id, insured.map((s) => s.profileId)),
            ),
          )
      : [];
    const nationalIds = new Map(idRows.map((r) => [r.id, r.nationalId]));
    const sum = (pick: (s: (typeof insured)[number]) => number) => round2(insured.reduce((total, s) => total + pick(s), 0));
    rows = [
      [t("payroll.col_name"), t("payroll.col_nationalId"), t("payroll.col_wage"), t("payroll.col_employee"), t("payroll.col_employer"), t("payroll.col_total")],
      ...insured.map((s): CsvCell[] => [
        s.name,
        nationalIds.get(s.profileId) ?? null,
        s.totals.ssoWage,
        s.totals.ssoEmployee,
        s.totals.ssoEmployer,
        round2(s.totals.ssoEmployee + s.totals.ssoEmployer),
      ]),
      [
        t("payroll.total"),
        null,
        sum((s) => s.totals.ssoWage),
        sum((s) => s.totals.ssoEmployee),
        sum((s) => s.totals.ssoEmployer),
        sum((s) => s.totals.ssoEmployee + s.totals.ssoEmployer),
      ],
    ];
    money = [2, 3, 4, 5];
    sheetName = t("payroll.sheetSso");
  } else {
    const keys = ["base", "ot", "commission", "other"] as const;
    const deducted = ["sso", "advances", "tax", "deductions"] as const;
    const line = (label: string, branchText: string, values: number[]): CsvCell[] => [label, branchText, ...values];
    const valuesOf = (s: (typeof slips)[number]) => [
      ...keys.map((k) => sumKinds(s.lines, COLUMNS[k])),
      s.totals.gross,
      ...deducted.map((k) => taken(sumKinds(s.lines, COLUMNS[k]))),
      s.totals.net,
      s.totals.ssoEmployer,
    ];
    const all = slips.map(valuesOf);
    rows = [
      [
        t("payroll.col_name"),
        t("payroll.col_branch"),
        t("payroll.basePay"),
        t("payroll.otHoliday"),
        t("payroll.commission"),
        t("payroll.other"),
        t("payroll.gross"),
        t("payroll.sso"),
        t("payroll.advances"),
        t("payroll.tax"),
        t("payroll.deductions"),
        t("payroll.net"),
        t("payroll.employerSso"),
      ],
      ...slips.map((s, i) => line(s.name, branchName(s.branchId), all[i])),
      line(
        t("payroll.total"),
        "",
        all[0] ? all[0].map((_, c) => round2(all.reduce((sum, v) => sum + v[c], 0))) : [],
      ),
    ];
    money = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    sheetName = t("payroll.sheetSummary");
  }
  return xlsxResponse(`payroll-${file}-${month}${draft}.xlsx`, rows, { sheetName, moneyColumns: money });
}
