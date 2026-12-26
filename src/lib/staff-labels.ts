import type { LeaveKind, OtMode, PayType, RosterKind, StaffPosition, WhtType } from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";

/** Labels of the staff profile's choices, for server and client components alike. */

export const POSITION_LABEL: Record<StaffPosition, MessageKey> = {
  pharmacist: "staff.positionPharmacist",
  assistant: "staff.positionAssistant",
  cashier: "staff.positionCashier",
  part_time: "staff.positionPartTime",
};

/** 0 = Sunday … 6 = Saturday. */
export const WEEKDAY_LABEL: MessageKey[] = [
  "staff.day0",
  "staff.day1",
  "staff.day2",
  "staff.day3",
  "staff.day4",
  "staff.day5",
  "staff.day6",
];

/** "Sun" … "Sat". */
export const DAY_SHORT: MessageKey[] = [
  "roster.dayShort0",
  "roster.dayShort1",
  "roster.dayShort2",
  "roster.dayShort3",
  "roster.dayShort4",
  "roster.dayShort5",
  "roster.dayShort6",
];

export const PAY_LABEL: Record<PayType, MessageKey> = { monthly: "staff.payMonthly", hourly: "staff.payHourly" };

/** "staff.otMultiplier" takes {x}, the settings' multiple. */
export const OT_LABEL: Record<OtMode, MessageKey> = { multiplier: "staff.otMultiplier", fixed: "staff.otFixed" };

export const WHT_LABEL: Record<WhtType, MessageKey> = {
  none: "staff.whtNone",
  fixed: "staff.whtFixed",
  percent: "staff.whtPercent",
};

export const LEAVE_LABEL: Record<LeaveKind, MessageKey> = {
  sick: "leave.kind_sick",
  personal: "leave.kind_personal",
  annual: "leave.kind_annual",
  maternity: "leave.kind_maternity",
  paternity: "leave.kind_paternity",
  unpaid: "leave.kind_unpaid",
};

/** Kinds of roster shift. */
export const KIND_LABEL: Record<RosterKind, MessageKey> = {
  normal: "roster.kindNormal",
  planned_ot: "roster.kindPlannedOt",
  holiday: "roster.kindHoliday",
};
