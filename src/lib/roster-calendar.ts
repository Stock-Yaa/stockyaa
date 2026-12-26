import type { LeaveKind, RosterKind } from "@/db/schema";
import type { MessageKey, Translate } from "@/i18n/messages";
import { formatClock, plusDays, type Problem, type Segment, type Span } from "./roster";

/*
 * What the roster calendar shows: problems in a day's cover, how urgent they
 * are, days grouped into short lists, and shifts laid side by side. Pure and
 * client-safe: the roster page, its calendar and the tests share it.
 */

/** Days ahead after which a day nobody is rostered for is "not planned yet" rather than a gap to fill. */
export const PLAN_AHEAD_DAYS = 14;

/** Colours for people, --person-1 … --person-12 in globals.css. */
export const PERSON_COLORS = 12;

/** A person's colours as CSS variables, for PAINTED and `border-(--p-line)`. */
export const paint = (color: number) =>
  ({
    "--p": `var(--person-${color})`,
    "--p-fg": `var(--person-${color}-foreground)`,
    "--p-line": `var(--person-${color}-border)`,
  }) as React.CSSProperties;
export const PAINTED = "bg-(--p) text-(--p-fg)";

export type DayIssue = Span & {
  problems: Problem[];
  /** Only too many people: less urgent than a shortage. */
  over: boolean;
  /** For the whole opening time. */
  allDay: boolean;
};

/** past: over, cannot be fixed. now: needs someone. later: not planned yet, not urgent. */
export type IssueState = "past" | "now" | "later";

export type CalendarShift = Span & {
  id: string;
  /** The person's key. */
  person: string;
  /** What the shift is called: the person, or the branch on someone's own roster. */
  title: string;
  color: number;
  day: string;
  startsAt: string;
  endsAt: string;
  breakMinutes: number;
  workMinutes: number;
  kind: RosterKind;
  note: string | null;
};

export type CalendarDay = {
  day: string;
  /** False for the days of other months that fill the first and last week. */
  inside: boolean;
  holiday: string | null;
  open: Span | null;
  /** Opening hours are set and the branch is closed. */
  closed: boolean;
  shifts: CalendarShift[];
  leave: { person: string; title: string; color: number; kind: LeaveKind }[];
  issues: (DayIssue & { state: IssueState })[];
  /** People employed that day with no shift and no leave. */
  off: { person: string; title: string }[];
};

/** The problems of a day's cover, joined where the same problem goes on. A gap is only a gap, whatever rules it also breaks. */
export function dayIssues(segments: readonly Segment[], open: Span | null): DayIssue[] {
  const issues: DayIssue[] = [];
  for (const segment of segments) {
    if (segment.status === "ok") continue;
    const problems: Problem[] = segment.problems.includes("gap") ? ["gap"] : segment.problems;
    const last = issues.at(-1);
    if (last && last.end === segment.start && last.problems.join() === problems.join()) last.end = segment.end;
    else issues.push({ start: segment.start, end: segment.end, problems, over: segment.status === "over", allDay: false });
  }
  for (const issue of issues) {
    issue.allDay = open !== null && issue.start === open.start && issue.end === open.end;
  }
  return issues;
}

/** Nobody is there at all while open. */
export const isEmptyDay = (issue: Pick<DayIssue, "allDay" | "problems">) => issue.allDay && issue.problems[0] === "gap";

export function issueState(day: string, issue: Pick<DayIssue, "allDay" | "problems">, today: string): IssueState {
  if (day < today) return "past";
  return isEmptyDay(issue) && day > plusDays(today, PLAN_AHEAD_DAYS) ? "later" : "now";
}

const SHORT_PROBLEM: Record<Problem, MessageKey> = {
  gap: "roster.noOne",
  noPharmacist: "roster.noPharmacist",
  fewPeople: "roster.fewPeople",
  fewPharmacists: "roster.fewPharmacists",
  fewAssistants: "roster.fewAssistants",
  fewCashiers: "roster.fewCashiers",
  tooMany: "roster.tooMany",
};

export const spanText = (span: Span) => `${formatClock(span.start)}–${formatClock(span.end)}`;
export const problemText = (problems: readonly Problem[], t: Translate) => problems.map((p) => t(SHORT_PROBLEM[p])).join(", ");

/** "No one 17:00–21:00", or a few words for a whole day. */
export function issueText(issue: DayIssue & { state: IssueState }, t: Translate): string {
  if (!isEmptyDay(issue)) {
    const problems = problemText(issue.problems, t);
    return issue.allDay ? t("roster.allDay", { problems }) : `${problems} ${spanText(issue)}`;
  }
  return t(issue.state === "past" ? "roster.noShifts" : issue.state === "later" ? "roster.notPlanned" : "roster.noOneAllDay");
}

/** Consecutive days as runs: 1, 3, 4 -> [1–1], [3–4]. `days` in order. */
export function dayRuns(days: readonly string[]): [string, string][] {
  const runs: [string, string][] = [];
  for (const day of days) {
    const last = runs.at(-1);
    if (last && plusDays(last[1], 1) === day) last[1] = day;
    else runs.push([day, day]);
  }
  return runs;
}

/** Days in words, the month said once: "1 and 3–4 Dec". */
export function dayListText(days: readonly string[], dayShort: (day: string) => string, t: Translate): string {
  const month = (day: string) => day.slice(0, 7);
  const number = (day: string) => String(Number(day.slice(8, 10)));
  const runs = dayRuns(days);
  const parts = runs.map(([from, to], i) => {
    const next = runs[i + 1];
    const end = next && month(next[0]) === month(to) ? number(to) : dayShort(to);
    if (from === to) return end;
    return `${month(from) === month(to) ? number(from) : dayShort(from)}–${end}`;
  });
  if (parts.length < 2) return parts[0] ?? "";
  return t("roster.listAnd", { list: parts.slice(0, -1).join(", "), last: parts[parts.length - 1] });
}

/** Days with the same problem at the same time, as one group each. */
export function groupIssues(days: readonly Pick<CalendarDay, "day" | "issues">[]): { issue: CalendarDay["issues"][number]; days: string[] }[] {
  const groups = new Map<string, { issue: CalendarDay["issues"][number]; days: string[] }>();
  for (const { day, issues } of days) {
    for (const issue of issues) {
      const time = isEmptyDay(issue) && issue.state !== "now" ? "all" : `${issue.start}-${issue.end}`;
      const key = `${issue.state}|${time}|${issue.problems.join()}`;
      const group = groups.get(key);
      if (group) group.days.push(day);
      else groups.set(key, { issue, days: [day] });
    }
  }
  return [...groups.values()];
}

/** Places overlapping spans side by side: each one's lane, and how many lanes its cluster needs. */
export function laneLayout<S extends Span>(spans: readonly S[]): { item: S; lane: number; lanes: number }[] {
  const sorted = [...spans].sort((a, b) => a.start - b.start || a.end - b.end);
  const placed: { item: S; lane: number; lanes: number }[] = [];
  let cluster: typeof placed = [];
  let ends: number[] = [];
  const close = () => {
    for (const p of cluster) p.lanes = ends.length;
    placed.push(...cluster);
    cluster = [];
    ends = [];
  };
  for (const item of sorted) {
    if (ends.length > 0 && Math.max(...ends) <= item.start) close();
    const free = ends.findIndex((end) => end <= item.start);
    const lane = free < 0 ? ends.length : free;
    ends[lane] = item.end;
    cluster.push({ item, lane, lanes: 1 });
  }
  close();
  return placed;
}

/**
 * A colour number (1 … PERSON_COLORS) per person. It follows the person's
 * place in the pharmacy, so it stays the same from month to month; two people
 * only share one when there are more people than colours.
 */
export function personColors(people: readonly { key: string; order: number }[]): Map<string, number> {
  const colors = new Map<string, number>();
  const used = new Set<number>();
  for (const { key, order } of [...people].sort((a, b) => a.order - b.order || a.key.localeCompare(b.key))) {
    let color = order % PERSON_COLORS;
    if (used.size < PERSON_COLORS) while (used.has(color)) color = (color + 1) % PERSON_COLORS;
    used.add(color);
    colors.set(key, color + 1);
  }
  return colors;
}
