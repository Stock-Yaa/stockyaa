import type { LeaveKind } from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";
import type { Format } from "@/lib/format";
import type { PayLine } from "@/lib/payroll";
import { LEAVE_LABEL } from "@/lib/staff-labels";

type T = (key: MessageKey, values?: Record<string, string | number>) => string;

const twoPlaces = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Rates and quantities with two decimals, as on a payslip ("322.58"). */
export const two = (value: number) => twoPlaces.format(value);
const factor = (value: number | null) => String(value ?? 1);

/** What a payslip line is, and how it was worked out ("22 days × 322.58"). */
export function lineText(line: PayLine, t: T, f: Format): { label: string; detail: string } {
  const x = factor(line.multiplier);
  const short = (day: string | null) => (day ? f.dayShort(day) : "");
  const range = { from: short(line.fromDay), to: short(line.toDay) };
  switch (line.kind) {
    case "base":
      return {
        label: t("payroll.line_base"),
        detail:
          line.rate === null
            ? t("payroll.detailFullMonth")
            : t(line.note === "capped" ? "payroll.detailCapped" : "payroll.detailDays", {
                ...range,
                days: f.number(line.quantity),
                rate: two(line.rate),
              }),
      };
    case "unpaid_leave":
    case "paid_leave": {
      const kind = line.note && line.note in LEAVE_LABEL ? t(LEAVE_LABEL[line.note as LeaveKind]) : "";
      return {
        label: t(line.kind === "unpaid_leave" ? "payroll.line_unpaid_leave" : "payroll.line_paid_leave"),
        detail: t("payroll.detailLeave", { kind, ...range, days: f.number(line.quantity), rate: two(line.rate ?? 0) }),
      };
    }
    case "hourly":
      return {
        label: t("payroll.line_hourly"),
        detail: t("payroll.detailHoursPlain", { hours: two(line.quantity ?? 0), rate: two(line.rate ?? 0) }),
      };
    case "ot":
    case "holiday":
    case "holiday_ot":
      // Overtime at the person's fixed rate: "10 h × 160 = 1,600".
      if (line.multiplier === null && line.kind !== "holiday") {
        return {
          label: t(line.kind === "ot" ? "payroll.line_ot_fixed" : "payroll.line_holiday_ot_fixed"),
          detail: t("payroll.detailHoursFixed", {
            hours: f.number(line.quantity),
            rate: f.number(line.rate),
            amount: f.number(line.amount),
          }),
        };
      }
      return {
        label: t(`payroll.line_${line.kind}`, { x }),
        detail: t("payroll.detailHours", { hours: two(line.quantity ?? 0), rate: two(line.rate ?? 0), x }),
      };
    case "commission":
      return {
        label: t("payroll.line_commission"),
        detail:
          line.note === "shop"
            ? t("payroll.detailShopShare", { hours: two(line.quantity ?? 0) })
            : t("payroll.detailOwnSales", { pct: f.number(line.rate), base: f.money(line.quantity) }),
      };
    case "sso":
    case "sso_employer":
      return {
        label: t(`payroll.line_${line.kind}`),
        detail: t("payroll.detailSso", { pct: f.number(line.rate), wage: f.money(line.quantity) }),
      };
    case "wht":
      return {
        label: t("payroll.line_wht"),
        detail:
          line.rate === null
            ? t("payroll.detailWhtFixed")
            : t("payroll.detailWhtPercent", { pct: f.number(line.rate), gross: f.money(line.quantity) }),
      };
    case "advance":
      return {
        label: t("payroll.line_advance"),
        detail: [t("payroll.detailAdvance", { day: f.day(line.fromDay) }), line.note].filter(Boolean).join(" · "),
      };
    default:
      return { label: t(`payroll.line_${line.kind}`), detail: line.note ?? "" };
  }
}
