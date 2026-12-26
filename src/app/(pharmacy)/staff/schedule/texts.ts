import type { Translate } from "@/i18n/messages";
import type { Format } from "@/lib/format";
import { hoursText, weekdayOf } from "@/lib/roster";
import { dayListText, spanText } from "@/lib/roster-calendar";
import type { PersonProblem, WishReason } from "@/lib/schedule";
import type { ScheduleView } from "@/lib/schedule-data";
import { DAY_SHORT } from "@/lib/staff-labels";

/* Words for a schedule, shared by the manager's page and a person's own. */

const both = (names: string[], t: Translate) =>
  names.length < 2 ? names.join("") : t("roster.listAnd", { list: names.slice(0, -1).join(", "), last: names[names.length - 1] });

/** Why someone works on a day they asked to have off. */
export function reasonText(reason: WishReason, t: Translate, nameOf: (id: string) => string, limits: { daysOff: number; maxRun: number }): string {
  switch (reason.why) {
    case "leave":
      return t("schedule.whyLeave", { names: both(reason.ids.map(nameOf), t), count: reason.ids.length });
    case "off":
      return t("schedule.whyOff", { names: both(reason.ids.map(nameOf), t), count: reason.ids.length });
    case "noOvertime":
      return t("schedule.whyNoOvertime", { names: both(reason.ids.map(nameOf), t), count: reason.ids.length });
    case "alone":
      return t("schedule.whyAlone");
    case "short":
      return t("schedule.whyShort");
    case "daysOff":
      return t("schedule.whyDaysOff", { count: limits.daysOff });
    case "limits":
      return t("schedule.whyLimits", { max: limits.maxRun });
  }
}

export const shortDay = (day: string, t: Translate, f: Format) => `${t(DAY_SHORT[weekdayOf(day)])} ${f.dayShort(day)}`;

export function personProblemText(p: PersonProblem, name: string, view: Pick<ScheduleView, "rules">, t: Translate, f: Format): string {
  const list = (days: readonly string[]) => dayListText(days, f.dayShort, t);
  switch (p.problem) {
    case "daysOff":
      return t("schedule.problemDaysOff", { name, count: p.count, expected: p.expected });
    case "run":
      return t("schedule.problemRun", { name, days: p.days, max: view.rules.maxRun });
    case "cap":
      return t("schedule.problemCap", { name, hours: hoursText(p.minutes), week: f.dayShort(p.week), cap: hoursText(view.rules.capWeekMinutes) });
    case "overtime":
      return t("schedule.problemOvertime", { name, days: list(p.days) });
    case "leave":
      return t("schedule.problemLeave", { name, days: list(p.days) });
    case "away":
      return t("schedule.problemAway", { name, days: list(p.days) });
    case "notEmployed":
      return t("schedule.problemNotEmployed", { name, days: list(p.days) });
  }
}

/** The weekdays someone agreed to overtime on, in words. */
export function overtimeText(otDays: readonly number[], t: Translate): string {
  if (otDays.length === 0) return t("schedule.no");
  if (otDays.length === 7) return t("schedule.anyDay");
  const week = [1, 2, 3, 4, 5, 6, 0];
  if (otDays.length === 6) return t("schedule.anyDayExcept", { day: t(DAY_SHORT[week.find((d) => !otDays.includes(d))!]) });
  return t("schedule.onDays", { days: both(week.filter((d) => otDays.includes(d)).map((d) => t(DAY_SHORT[d])), t) });
}

/** A person's day in a few words: the times, or a day off. */
export const shiftsText = (shifts: readonly { start: number; end: number }[], t: Translate) =>
  shifts.length > 0 ? shifts.map(spanText).join(", ") : t("schedule.dayOff");
