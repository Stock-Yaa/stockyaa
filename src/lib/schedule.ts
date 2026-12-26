import type { ShiftPref } from "@/db/schema";
import { clockSpan, formatClock, plusDays, weekdayOf, weekStartOf, type RosterPerson, type SlotRule, type Span } from "./roster";

/*
 * Builds a month's draft schedule from what staff asked for, with fixed
 * rules. Pure: the same input always gives the same schedule.
 *
 * For every week it tries the possible days off, scores the month, and keeps
 * the best (lower = better). With one or two people every combination is
 * tried; with more, people are improved one by one and pair by pair until
 * nothing gets better.
 *
 * Never broken: approved leave, the days off a month, no overtime on a day
 * someone did not agree to, the weekly limit on overtime and holiday work.
 * Then, in this order: someone there at every opening hour; no more than
 * `maxRun` days in a row; a pharmacist and the branch's staffing rules; a day
 * off in every full week; day-off wishes; less overtime; preferred shifts.
 */

const EMPTY_DAY = 1000;
const GAP = 400;
const RUN_OVER = 200;
const NO_PHARMACIST = 150;
const SHORT_STAFFED = 100;
const NO_DAY_OFF = 60;
const WISH_MISSED = 30;
const USUAL_DAY_OFF = 10;
const TOO_MANY = 10;
const OVERTIME = 3;
const RUN_AT_LIMIT = 2;
const WISH_KEPT = -1;
/** Spreads days off when more people are there than needed. */
const CROWDED_DAY_OFF = 0.3;
const CAP_OVER = 1500;
const DAY_OFF_MISSING = 5000;

/** Longest shift the draft gives one person to keep the shop open. */
const LONGEST_SHIFT = 16 * 60;
/** Up to this many people at work, every split between morning and evening is tried. */
const TRY_ALL_SPLITS = 8;

export type ShiftName = "morning" | "evening" | "full";

export type ScheduleDay = {
  day: string;
  open: Span | null;
  /** A public holiday: a day the branch closes for it is extra to the days off. */
  publicHoliday: boolean;
  /** People there who are not in the schedule (rostered by hand). */
  others: (Span & Pick<RosterPerson, "pharmacist" | "positions">)[];
};

export type SchedulePerson = Pick<RosterPerson, "pharmacist" | "positions"> & {
  id: string;
  pref: ShiftPref;
  /** Weekdays they agree to overtime on (0 = Sunday). */
  otDays: readonly number[];
  wishes: ReadonlySet<string>;
  /** Approved leave. */
  leave: ReadonlySet<string>;
  /** Working in another branch. */
  away: ReadonlySet<string>;
  notEmployed: ReadonlySet<string>;
  /** Usual weekday off: kept free where possible, as working it is paid as holiday work. */
  weeklyDayOff: number | null;
  /** Days worked in a row just before the first day. */
  runBefore: number;
  /** Days off in the period, closed days included. */
  daysOff: number;
  /** Overtime and holiday minutes already rostered, by week (its Monday). */
  extraBefore: ReadonlyMap<string, number>;
};

export type ScheduleRules = {
  normalDayMinutes: number;
  /** Unpaid break in a shift longer than `breakAfterMinutes`. */
  breakMinutes: number;
  breakAfterMinutes: number;
  capWeekMinutes: number;
  maxRun: number;
  requirePharmacist: boolean;
  slots: readonly SlotRule[];
};

/** Person id -> day -> shift. No shift: off, on leave, away or closed. */
export type SchedulePlan = Map<string, Map<string, Span>>;

// ---------------------------------------------------------------------------
// Shifts of a day
// ---------------------------------------------------------------------------

/** The unpaid break of a shift from the schedule. */
export const scheduleBreak = (span: Span, rules: Pick<ScheduleRules, "breakMinutes" | "breakAfterMinutes">) =>
  span.end - span.start > rules.breakAfterMinutes ? rules.breakMinutes : 0;

/**
 * The day's shifts: a normal day's work from opening, the same to closing,
 * and the whole opening time. When the branch opens no longer than one shift
 * they are all the same.
 */
export function shiftTimes(open: Span, rules: Pick<ScheduleRules, "normalDayMinutes" | "breakMinutes" | "breakAfterMinutes">): Record<ShiftName, Span> {
  const plain = { start: 0, end: rules.normalDayMinutes };
  const length = rules.normalDayMinutes + scheduleBreak(plain, rules);
  return {
    morning: { start: open.start, end: Math.min(open.end, open.start + length) },
    evening: { start: Math.max(open.start, open.end - length), end: open.end },
    full: { ...open },
  };
}

const sameSpan = (a: Span, b: Span) => a.start === b.start && a.end === b.end;

/** Which of the day's shifts this is, if any. */
export function shiftNameOf(span: Span, times: Record<ShiftName, Span> | null): ShiftName | null {
  if (!times) return null;
  return (["morning", "evening", "full"] as const).find((name) => sameSpan(times[name], span)) ?? null;
}

/** What a day is set to in the dialog. */
export const DAY_CHOICES = ["morning", "evening", "full", "other", "off"] as const;
export type DayChoice = (typeof DAY_CHOICES)[number];

/** The times of a choice: null = off; "invalid" when they cannot be read. */
export function choiceSpan(
  choice: DayChoice,
  times: Record<ShiftName, Span> | null,
  startsAt: string,
  endsAt: string,
): Span | null | "invalid" {
  if (choice === "off") return null;
  if (choice === "other") return clockSpan(startsAt, endsAt) ?? "invalid";
  return times ? times[choice] : "invalid";
}

/** The opening span most days have, to name the shifts of a month. */
export function usualOpening(days: readonly { open: Span | null }[]): { open: Span | null; everyDay: boolean } {
  const counts = new Map<string, { open: Span; count: number }>();
  for (const { open } of days) {
    if (!open) continue;
    const key = `${open.start}-${open.end}`;
    counts.set(key, { open, count: (counts.get(key)?.count ?? 0) + 1 });
  }
  const best = [...counts.values()].sort((a, b) => b.count - a.count)[0];
  return { open: best?.open ?? null, everyDay: best?.count === days.length };
}

/** Overtime (all of it on a holiday) in a shift, in minutes. */
export function extraMinutes(span: Span, holidayDay: boolean, rules: ScheduleRules): number {
  const work = Math.max(0, span.end - span.start - scheduleBreak(span, rules));
  return holidayDay ? work : Math.max(0, work - rules.normalDayMinutes);
}

/** Work on this day is paid as holiday work for this person. */
export const holidayFor = (day: Pick<ScheduleDay, "day" | "publicHoliday">, person: Pick<SchedulePerson, "weeklyDayOff">) =>
  day.publicHoliday || (person.weeklyDayOff !== null && weekdayOf(day.day) === person.weeklyDayOff);

/** The person agreed to overtime that day. */
export const agreedOvertime = (person: Pick<SchedulePerson, "otDays">, day: string) => person.otDays.includes(weekdayOf(day));

/** Open, employed, not on leave and not in another branch. */
export const canWork = (person: SchedulePerson, day: ScheduleDay) =>
  day.open !== null && !person.leave.has(day.day) && !person.away.has(day.day) && !person.notEmployed.has(day.day);

/** The branch is closed on a day that counts as one of the person's days off. */
const closedOff = (person: SchedulePerson, day: ScheduleDay) =>
  day.open === null && !day.publicHoliday && !person.leave.has(day.day) && !person.away.has(day.day) && !person.notEmployed.has(day.day);

/** Days off the person should end up with: closed days alone can be more than the rule asks. */
export const daysOffExpected = (person: SchedulePerson, days: readonly ScheduleDay[]) =>
  Math.max(person.daysOff, days.filter((d) => closedOff(person, d)).length);

/** The person's days off in a plan: no work, and no leave, other branch or closure for a public holiday. */
export const daysOffOf = (person: SchedulePerson, days: readonly ScheduleDay[], works: (day: string) => boolean) =>
  days.filter((d) => !works(d.day) && (canWork(person, d) || closedOff(person, d))).map((d) => d.day);

// ---------------------------------------------------------------------------
// The best shifts for the people at work on one day
// ---------------------------------------------------------------------------

type Split = { cost: number; gap: number; short: number };
type DayResult = Split & {
  /** Who works the whole opening time (index), or -1. */
  full: number;
};

/** Scores one day for any set of people, remembering what it has worked out. */
class DayModel {
  readonly times: Record<ShiftName, Span> | null;
  readonly openMinutes: number;
  /** One shift covers the whole opening time. */
  readonly single: boolean;
  private readonly parts: {
    span: Span;
    minutes: number;
    people: number;
    pharmacists: number;
    assistants: number;
    cashiers: number;
    need: { people: number; pharmacists: number; assistants: number; cashiers: number };
    max: number;
  }[] = [];
  private readonly cache = new Map<string, DayResult>();

  constructor(
    readonly info: ScheduleDay,
    private readonly persons: readonly SchedulePerson[],
    private readonly rules: ScheduleRules,
  ) {
    const { open } = info;
    this.times = open ? shiftTimes(open, rules) : null;
    this.openMinutes = open ? open.end - open.start : 0;
    this.single = !!this.times && sameSpan(this.times.morning, this.times.full);
    if (!open || !this.times) return;
    const slots = rules.slots.flatMap((rule) => {
      const span = rule.weekdays.includes(weekdayOf(info.day)) ? clockSpan(rule.slotStart, rule.slotEnd) : null;
      return span ? [{ span, rule }] : [];
    });
    const cuts = new Set([open.start, open.end]);
    for (const s of [this.times.morning, this.times.evening, ...info.others, ...slots.map((x) => x.span)]) {
      for (const at of [s.start, s.end]) if (at > open.start && at < open.end) cuts.add(at);
    }
    const points = [...cuts].sort((a, b) => a - b);
    for (let i = 0; i < points.length - 1; i++) {
      const span = { start: points[i], end: points[i + 1] };
      const inside = (s: Span) => s.start <= span.start && s.end >= span.end;
      const active = slots.filter((x) => inside(x.span)).map((x) => x.rule);
      const there = info.others.filter(inside);
      const most = (pick: (r: SlotRule) => number) => Math.max(0, ...active.map(pick));
      this.parts.push({
        span,
        minutes: span.end - span.start,
        people: there.length,
        pharmacists: there.filter((p) => p.pharmacist).length,
        assistants: there.filter((p) => p.positions.includes("assistant")).length,
        cashiers: there.filter((p) => p.positions.includes("cashier")).length,
        need: {
          people: most((r) => r.minPeople),
          pharmacists: Math.max(rules.requirePharmacist ? 1 : 0, most((r) => r.pharmacists)),
          assistants: most((r) => r.assistants),
          cashiers: most((r) => r.cashiers),
        },
        max: Math.min(Infinity, ...active.flatMap((r) => (r.maxPeople === null ? [] : [r.maxPeople]))),
      });
    }
  }

  /** The cover when each of `workers` has the named shift. */
  split(workers: readonly number[], shifts: readonly ShiftName[]): Split {
    let gap = 0;
    let pharmacist = 0;
    let short = 0;
    let over = 0;
    for (const part of this.parts) {
      let { people, pharmacists, assistants, cashiers } = part;
      for (let i = 0; i < workers.length; i++) {
        const span = this.times![shifts[i]];
        if (span.start > part.span.start || span.end < part.span.end) continue;
        const person = this.persons[workers[i]];
        people += 1;
        if (person.pharmacist) pharmacists += 1;
        if (person.positions.includes("assistant")) assistants += 1;
        if (person.positions.includes("cashier")) cashiers += 1;
      }
      if (people === 0) gap += part.minutes;
      if (pharmacists < part.need.pharmacists) pharmacist += part.minutes;
      if (people < part.need.people || assistants < part.need.assistants || cashiers < part.need.cashiers) short += part.minutes;
      if (people > part.max) over += part.minutes;
    }
    const total = this.openMinutes || 1;
    const cost =
      (gap === 0 ? 0 : gap === this.openMinutes ? EMPTY_DAY : GAP + gap / 60) +
      (pharmacist / total) * NO_PHARMACIST +
      (short / total) * SHORT_STAFFED +
      (over / total) * TOO_MANY;
    return { cost, gap, short: pharmacist + short };
  }

  /**
   * The best the people can do. Someone works the whole opening time only
   * when they agreed to overtime and the shop would otherwise be empty.
   */
  best(workers: readonly number[]): DayResult {
    if (!this.times) return { cost: 0, gap: 0, short: 0, full: -1 };
    const key = workers.join();
    const known = this.cache.get(key);
    if (known) return known;
    let best: DayResult = { ...this.bestSplit(workers, -1), full: -1 };
    if (best.gap > 0 && !this.single && this.openMinutes <= LONGEST_SHIFT) {
      const without = best;
      for (const p of workers) {
        if (!agreedOvertime(this.persons[p], this.info.day)) continue;
        const tried = this.bestSplit(workers, p);
        const cost = tried.cost + OVERTIME;
        if (tried.gap < without.gap && cost < best.cost) best = { ...tried, cost, full: p };
      }
    }
    this.cache.set(key, best);
    return best;
  }

  private bestSplit(workers: readonly number[], full: number): Split {
    let best: Split | null = null;
    for (const shifts of this.splits(workers, full)) {
      const tried = this.split(workers, shifts);
      if (!best || tried.cost < best.cost) best = tried;
    }
    return best!;
  }

  /** The ways to divide the people over morning and evening worth trying. */
  *splits(workers: readonly number[], full: number): Generator<ShiftName[]> {
    const free = workers.filter((p) => p !== full).length;
    const make = (evening: (i: number) => boolean) => {
      let i = 0;
      return workers.map((p): ShiftName => (p === full ? "full" : evening(i++) ? "evening" : "morning"));
    };
    if (free <= TRY_ALL_SPLITS) {
      for (let bits = 0; bits < 1 << free; bits++) yield make((i) => ((bits >> i) & 1) === 1);
      return;
    }
    // A large team: blocks and alternations are plenty to find a covered day.
    for (let size = 1; size <= free; size++) {
      for (let at = 0; at < size * 2; at++) yield make((i) => Math.floor((i + at) / size) % 2 === 1);
    }
  }
}

// ---------------------------------------------------------------------------
// Days off
// ---------------------------------------------------------------------------

/** One way to take days off in a week. */
type WeekChoice = {
  /** Day index in the week -> works in this branch. */
  work: boolean[];
  off: number;
  cost: number;
  /** Days at work before the first rest day, the longest run between two, and after the last (-1 = no rest). */
  lead: number;
  inner: number;
  trail: number;
};

const runCost = (run: number, maxRun: number) =>
  run > maxRun ? RUN_OVER * (run - maxRun) : run === maxRun ? RUN_AT_LIMIT : 0;

/** What a week costs the person, whoever else is there. */
function personWeekCost(person: SchedulePerson, week: readonly ScheduleDay[], work: readonly boolean[]): number {
  let cost = 0;
  let free = 0;
  let off = 0;
  week.forEach((day, i) => {
    if (!canWork(person, day)) return;
    free += 1;
    if (!work[i]) off += 1;
    if (person.wishes.has(day.day)) cost += work[i] ? WISH_MISSED : WISH_KEPT;
    else if (person.weeklyDayOff === weekdayOf(day.day) && work[i]) cost += USUAL_DAY_OFF;
  });
  if (week.length === 7 && free === 7 && off === 0) cost += NO_DAY_OFF;
  return cost;
}

/** The days off to try in a week: none, one or two (three when many are needed); more only if they asked for them. */
function weekChoices(person: SchedulePerson, week: readonly ScheduleDay[], most: number): WeekChoice[] {
  const free = week.flatMap((day, i) => (canWork(person, day) ? [i] : []));
  const sets: number[][] = [];
  const pick = (from: number, chosen: number[]) => {
    sets.push(chosen);
    if (chosen.length === most) return;
    for (let i = from; i < free.length; i++) pick(i + 1, [...chosen, free[i]]);
  };
  pick(0, []);
  const asked = free.filter((i) => person.wishes.has(week[i].day));
  for (let bits = 1; bits < 1 << asked.length; bits++) {
    const wanted = asked.filter((_, i) => (bits >> i) & 1);
    if (wanted.length > most) sets.push(wanted);
  }
  return sets.map((off) => {
    const work = week.map((day, i) => canWork(person, day) && !off.includes(i));
    // Work in another branch is work too.
    const busy = week.map((day, i) => work[i] || person.away.has(day.day));
    const first = busy.indexOf(false);
    const last = busy.lastIndexOf(false);
    let inner = 0;
    let run = 0;
    for (let i = first + 1; i < last; i++) {
      run = busy[i] ? run + 1 : 0;
      inner = Math.max(inner, run);
    }
    return {
      work,
      off: off.length,
      cost: personWeekCost(person, week, work),
      lead: first < 0 ? week.length : first,
      inner,
      trail: first < 0 ? -1 : week.length - 1 - last,
    };
  });
}

/** Runs of work are told apart up to this length. */
const RUNS = 20;

class Builder {
  readonly models: DayModel[];
  private readonly weeks: number[][] = [];
  /** Person -> day index -> works in this branch. */
  readonly work: boolean[][];
  /** Days off still to give: closed days already count. */
  private readonly quota: number[];
  private readonly mostPerWeek: number;

  constructor(
    readonly days: readonly ScheduleDay[],
    readonly people: readonly SchedulePerson[],
    readonly rules: ScheduleRules,
  ) {
    this.models = days.map((day) => new DayModel(day, people, rules));
    days.forEach((day, i) => {
      if (i === 0 || weekdayOf(day.day) === 1) this.weeks.push([]);
      this.weeks[this.weeks.length - 1].push(i);
    });
    this.work = people.map((p) => days.map((day) => canWork(p, day)));
    this.quota = people.map((p) => {
      const closed = days.filter((d) => closedOff(p, d)).length;
      return Math.max(0, Math.min(p.daysOff - closed, days.filter((d) => canWork(p, d)).length));
    });
    this.mostPerWeek = Math.max(0, ...this.quota) > this.weeks.length * 2 - 2 ? 3 : 2;
  }

  private workersOn(day: number): number[] {
    return this.people.flatMap((_, p) => (this.work[p][day] ? [p] : []));
  }

  /** A day's cover, with the cost of many people off at once. */
  private dayCost(day: number, workers: readonly number[]): { cost: number; full: number } {
    const { cost, full } = this.models[day].best(workers);
    const off = this.people.filter((p) => canWork(p, this.days[day])).length - workers.length;
    return { cost: cost + CROWDED_DAY_OFF * off * off, full };
  }

  /** The person's overtime and holiday minutes that day when working it. */
  private extra(p: number, day: number, full: boolean): number {
    const times = this.models[day].times;
    if (!times) return 0;
    return extraMinutes(full ? times.full : times.morning, holidayFor(this.days[day], this.people[p]), this.rules);
  }

  /** The whole month's score. */
  cost(): number {
    let total = 0;
    for (const week of this.weeks) {
      const extra = this.people.map((p) => p.extraBefore.get(weekStartOf(this.days[week[0]].day)) ?? 0);
      for (const day of week) {
        const workers = this.workersOn(day);
        const { cost, full } = this.dayCost(day, workers);
        total += cost;
        for (const p of workers) extra[p] += this.extra(p, day, p === full);
      }
      for (const minutes of extra) if (minutes > this.rules.capWeekMinutes) total += CAP_OVER;
      this.people.forEach((person, p) => {
        total += personWeekCost(person, week.map((i) => this.days[i]), week.map((i) => this.work[p][i]));
      });
    }
    this.people.forEach((person, p) => {
      let run = person.runBefore;
      let off = 0;
      this.days.forEach((day, i) => {
        const busy = this.work[p][i] || person.away.has(day.day);
        if (busy) run += 1;
        else {
          total += runCost(run, this.rules.maxRun);
          run = 0;
        }
        if (!this.work[p][i] && canWork(person, day)) off += 1;
      });
      total += runCost(run, this.rules.maxRun) + DAY_OFF_MISSING * Math.abs(this.quota[p] - off);
    });
    return total;
  }

  /** The best days off of one or two people while everyone else stays as they are. */
  improve(group: readonly number[]): boolean {
    const before = this.cost();
    const saved = group.map((p) => [...this.work[p]]);
    const two = group.length === 2;
    const quota = [this.quota[group[0]], two ? this.quota[group[1]] : 0];
    const widthN = [quota[0] + 1, quota[1] + 1];
    const size = RUNS * widthN[0] * RUNS * widthN[1];
    const { maxRun, capWeekMinutes } = this.rules;

    const choices = this.weeks.map((week) =>
      group.map((p) => weekChoices(this.people[p], week.map((i) => this.days[i]), this.mostPerWeek)),
    );
    // Days off each can still take after a week: states that cannot reach the number are dropped.
    const reach = [0, 1].map((g) => {
      const left = new Array<number>(this.weeks.length + 1).fill(0);
      if (g < group.length) for (let w = this.weeks.length - 1; w >= 0; w--) left[w] = left[w + 1] + Math.max(...choices[w][g].map((c) => c.off));
      return left;
    });

    let cost = new Float64Array(size).fill(Infinity);
    const runOf = (p: number) => Math.min(RUNS - 1, this.people[p].runBefore);
    const at = (r0: number, n0: number, r1: number, n1: number) => ((r0 * widthN[0] + n0) * RUNS + r1) * widthN[1] + n1;
    let active = [at(runOf(group[0]), 0, two ? runOf(group[1]) : 0, 0)];
    cost[active[0]] = 0;
    const cameFrom: { state: Int32Array; pick: Int32Array }[] = [];
    const picks: [WeekChoice, WeekChoice | null][][] = [];

    this.weeks.forEach((week, w) => {
      const others = week.map((day) => this.workersOn(day).filter((p) => !group.includes(p)));
      // What each day costs with neither, the first, the second or both at work.
      const table = week.map((day, i) =>
        [0, 1, 2, 3].map((bits) => {
          const workers = [...others[i], ...group.filter((_, g) => (bits >> g) & 1)].sort((x, y) => x - y);
          const result = this.dayCost(day, workers);
          return { cost: result.cost, extra: group.map((p, g) => ((bits >> g) & 1 ? this.extra(p, day, result.full === p) : 0)) };
        }),
      );
      const start = group.map((p) => this.people[p].extraBefore.get(weekStartOf(this.days[week[0]].day)) ?? 0);
      const second: (WeekChoice | null)[] = two ? choices[w][1] : [null];
      const pairs: { a: WeekChoice; b: WeekChoice | null; cost: number }[] = [];
      for (const a of choices[w][0]) {
        for (const b of second) {
          let sum = a.cost + (b?.cost ?? 0);
          let extra0 = start[0];
          let extra1 = start[1] ?? 0;
          for (let i = 0; i < week.length; i++) {
            const day = table[i][(a.work[i] ? 1 : 0) | (b?.work[i] ? 2 : 0)];
            sum += day.cost;
            extra0 += day.extra[0];
            extra1 += day.extra[1] ?? 0;
          }
          if (extra0 > capWeekMinutes) sum += CAP_OVER;
          if (two && extra1 > capWeekMinutes) sum += CAP_OVER;
          pairs.push({ a, b, cost: sum });
        }
      }
      picks.push(pairs.map(({ a, b }) => [a, b]));

      const next = new Float64Array(size).fill(Infinity);
      const back = { state: new Int32Array(size).fill(-1), pick: new Int32Array(size).fill(-1) };
      const reached: number[] = [];
      const enough = [0, 1].map((g) => quota[g] - reach[g][w + 1]);
      for (const state of active) {
        const n1 = state % widthN[1];
        const r1 = Math.floor(state / widthN[1]) % RUNS;
        const rest = Math.floor(state / widthN[1] / RUNS);
        const n0 = rest % widthN[0];
        const r0 = Math.floor(rest / widthN[0]);
        for (let i = 0; i < pairs.length; i++) {
          const { a, b, cost: weekCost } = pairs[i];
          const off0 = n0 + a.off;
          const off1 = n1 + (b?.off ?? 0);
          if (off0 > quota[0] || off1 > quota[1]) continue;
          // Too few days off to catch up, when catching up is possible at all.
          if ((off0 < enough[0] && reach[0][0] >= quota[0]) || (off1 < enough[1] && reach[1][0] >= quota[1])) continue;
          const lead0 = r0 + a.lead;
          let sum = cost[state] + weekCost + runCost(a.inner, maxRun);
          let run0 = a.trail;
          if (a.trail < 0) run0 = lead0;
          else sum += runCost(lead0, maxRun);
          let run1 = 0;
          if (b) {
            sum += runCost(b.inner, maxRun);
            const lead1 = r1 + b.lead;
            if (b.trail < 0) run1 = lead1;
            else {
              sum += runCost(lead1, maxRun);
              run1 = b.trail;
            }
          }
          const to = at(Math.min(RUNS - 1, run0), off0, Math.min(RUNS - 1, run1), off1);
          if (sum >= next[to]) continue;
          if (next[to] === Infinity) reached.push(to);
          next[to] = sum;
          back.state[to] = state;
          back.pick[to] = i;
        }
      }
      cameFrom.push(back);
      cost = next;
      active = reached;
    });

    let win = -1;
    let winCost = Infinity;
    for (const state of active) {
      const n1 = state % widthN[1];
      const r1 = Math.floor(state / widthN[1]) % RUNS;
      const rest = Math.floor(state / widthN[1] / RUNS);
      const missing = quota[0] - (rest % widthN[0]) + quota[1] - n1;
      const total =
        cost[state] + runCost(Math.floor(rest / widthN[0]), maxRun) + (two ? runCost(r1, maxRun) : 0) + DAY_OFF_MISSING * missing;
      if (total < winCost) {
        win = state;
        winCost = total;
      }
    }
    if (win < 0) return false;
    for (let w = this.weeks.length - 1; w >= 0; w--) {
      const chosen = picks[w][cameFrom[w].pick[win]];
      group.forEach((p, g) => this.weeks[w].forEach((day, i) => (this.work[p][day] = chosen[g]!.work[i])));
      win = cameFrom[w].state[win];
    }
    if (this.cost() < before - 1e-6) return true;
    group.forEach((p, g) => (this.work[p] = saved[g]));
    return false;
  }

  /** Days off for everyone. */
  solve(): void {
    const n = this.people.length;
    if (n === 0 || this.days.length === 0) return;
    if (n <= 2) {
      this.improve(this.people.map((_, p) => p));
      return;
    }
    const alone = () => this.people.reduce((better, _, p) => this.improve([p]) || better, false);
    for (let round = 0; round < 4 && alone(); round++);
    // Two people swapping days: what one alone cannot find.
    let tries = PAIR_TRIES;
    for (let better = true; better && tries > 0; ) {
      better = false;
      for (let p = 0; p < n && tries > 0; p++) {
        for (let q = p + 1; q < n && tries > 0; q++, tries--) better = this.improve([p, q]) || better;
      }
    }
  }

  /** Shifts for everyone at work: the best cover, then preferred shifts, taking turns. */
  assign(): SchedulePlan {
    const plan: SchedulePlan = new Map(this.people.map((p) => [p.id, new Map<string, Span>()]));
    const liked = this.people.map(() => 0);
    const named = this.people.map(() => new Map<number, ShiftName>());
    this.weeks.forEach((week, w) => {
      for (const day of week) {
        const model = this.models[day];
        const workers = this.workersOn(day);
        if (!model.times || workers.length === 0) continue;
        const { full } = model.best(workers);
        let best: { shifts: ShiftName[]; cost: number; score: number } | null = null;
        for (const shifts of model.splits(workers, full)) {
          const { cost } = model.split(workers, shifts);
          if (best && cost > best.cost + 1e-6) continue;
          const mornings = shifts.filter((s) => s === "morning").length;
          const evenings = shifts.filter((s) => s === "evening").length;
          let score = -5 * Math.max(0, Math.abs(mornings - evenings) - 1);
          workers.forEach((p, i) => {
            if (shifts[i] === "full") return;
            const { pref } = this.people[p];
            if (pref === shifts[i]) score += 1 + 1 / (1 + liked[p]);
            // No preference: the first has mornings one week, the next the other.
            if (((i + w) % 2 === 0) === (shifts[i] === "morning")) score += 0.0001;
          });
          if (!best || cost < best.cost - 1e-6 || score > best.score + 1e-9) best = { shifts, cost, score };
        }
        workers.forEach((p, i) => {
          named[p].set(day, best!.shifts[i]);
          if (workers.length > 1 && this.people[p].pref === best!.shifts[i]) liked[p] += 1;
        });
      }
      this.keepCap(week, named);
    });
    named.forEach((shifts, p) => {
      for (const [day, name] of shifts) plan.get(this.people[p].id)!.set(this.days[day].day, { ...this.models[day].times![name] });
    });
    return plan;
  }

  /** The weekly limit is the law: the last overtime over it is not given, and the empty hours show. */
  private keepCap(week: readonly number[], named: Map<number, ShiftName>[]): void {
    this.people.forEach((person, p) => {
      const minutes = () =>
        week.reduce(
          (sum, day) => (named[p].has(day) ? sum + this.extra(p, day, named[p].get(day) === "full") : sum),
          person.extraBefore.get(weekStartOf(this.days[week[0]].day)) ?? 0,
        );
      for (const day of [...week].reverse()) {
        if (minutes() <= this.rules.capWeekMinutes) return;
        if (named[p].get(day) === "full" && !this.models[day].single) {
          named[p].set(day, person.pref === "evening" ? "evening" : "morning");
        }
      }
    });
  }
}

/** Pairs of people tried before the draft is good enough: keeps a large team within seconds. */
const PAIR_TRIES = 10;

/** The draft for `days` (in order, within one month). */
export function buildSchedule(days: readonly ScheduleDay[], people: readonly SchedulePerson[], rules: ScheduleRules): SchedulePlan {
  const builder = new Builder(days, people, rules);
  builder.solve();
  return builder.assign();
}

// ---------------------------------------------------------------------------
// Reading a schedule
// ---------------------------------------------------------------------------

/** Who works when, whether from the draft or the roster: person id -> day -> shifts. */
export type WorkPlan = ReadonlyMap<string, ReadonlyMap<string, readonly (Span & { work: number })[]>>;

export type WishReason =
  | { why: "leave" | "off"; ids: string[] }
  | { why: "noOvertime"; ids: string[] }
  | { why: "alone" | "short" | "daysOff" | "limits" };

/** Explains why people work on days they asked to have off. */
export function wishReasons(
  days: readonly ScheduleDay[],
  people: readonly SchedulePerson[],
  rules: ScheduleRules,
  plan: WorkPlan,
): (id: string, day: string) => WishReason {
  const models = new Map(days.map((day) => [day.day, new DayModel(day, people, rules)]));
  const works = (p: SchedulePerson, day: string) => (plan.get(p.id)?.get(day)?.length ?? 0) > 0;
  return (id, day) => {
    const model = models.get(day)!;
    const me = people.findIndex((p) => p.id === id);
    const others = people.filter((p) => p.id !== id && !p.notEmployed.has(day));
    const at = people.flatMap((p, i) => (i !== me && works(p, day) ? [i] : []));
    const without = model.best(at);
    if (without.gap > 0) {
      const ids = (list: SchedulePerson[]) => list.map((p) => p.id);
      const onLeave = others.filter((p) => p.leave.has(day) && !works(p, day));
      if (onLeave.length > 0) return { why: "leave", ids: ids(onLeave) };
      const off = others.filter((p) => !p.away.has(day) && !works(p, day));
      if (off.length > 0) return { why: "off", ids: ids(off) };
      const refused = others.filter((p) => works(p, day) && !agreedOvertime(p, day));
      if (refused.length > 0) return { why: "noOvertime", ids: ids(refused) };
      return { why: "alone" };
    }
    if (without.short > model.best([...at, me].sort((x, y) => x - y)).short) return { why: "short" };
    const person = people[me];
    const taken = daysOffOf(person, days, (d) => works(person, d));
    if (taken.length >= person.daysOff && taken.every((d) => person.wishes.has(d))) return { why: "daysOff" };
    return { why: "limits" };
  };
}

export type PersonSummary = {
  days: number;
  workMinutes: number;
  overtimeMinutes: number;
  daysOff: number;
  /** Preferred shifts given, of the days someone else works too; null when none was preferred. */
  shiftWishes: { got: number; of: number } | null;
  dayWishes: { got: number; of: number } | null;
};

export function summarise(
  days: readonly ScheduleDay[],
  people: readonly SchedulePerson[],
  rules: ScheduleRules,
  plan: WorkPlan,
): Map<string, PersonSummary> {
  const shiftsOn = (id: string, day: string) => plan.get(id)?.get(day) ?? [];
  return new Map(
    people.map((person) => {
      const sum = { days: 0, workMinutes: 0, overtimeMinutes: 0 };
      const shifts = { got: 0, of: 0 };
      for (const day of days) {
        const mine = shiftsOn(person.id, day.day);
        if (mine.length === 0) continue;
        const work = mine.reduce((n, s) => n + s.work, 0);
        sum.days += 1;
        sum.workMinutes += work;
        sum.overtimeMinutes += Math.max(0, work - rules.normalDayMinutes);
        if (!people.some((p) => p.id !== person.id && shiftsOn(p.id, day.day).length > 0)) continue;
        shifts.of += 1;
        const times = day.open ? shiftTimes(day.open, rules) : null;
        if (times && person.pref !== "any" && mine.some((s) => sameSpan(s, times[person.pref as ShiftName]))) shifts.got += 1;
      }
      const wished = days.filter((d) => person.wishes.has(d.day));
      return [
        person.id,
        {
          ...sum,
          daysOff: daysOffOf(person, days, (d) => shiftsOn(person.id, d).length > 0).length,
          shiftWishes: person.pref === "any" ? null : shifts,
          dayWishes:
            wished.length === 0
              ? null
              : { got: wished.filter((d) => shiftsOn(person.id, d.day).length === 0).length, of: wished.length },
        },
      ];
    }),
  );
}

export type PersonProblem =
  | { problem: "daysOff"; id: string; count: number; expected: number }
  | { problem: "run"; id: string; days: number }
  | { problem: "cap"; id: string; week: string; minutes: number }
  | { problem: "overtime"; id: string; days: string[] }
  | { problem: "leave" | "away" | "notEmployed"; id: string; days: string[] };

/** What is wrong for a person, whoever is in the shop. */
export function personProblems(
  days: readonly ScheduleDay[],
  people: readonly SchedulePerson[],
  rules: ScheduleRules,
  plan: WorkPlan,
): PersonProblem[] {
  const found: PersonProblem[] = [];
  for (const person of people) {
    const { id } = person;
    const mine = (day: string) => plan.get(id)?.get(day) ?? [];
    const works = (day: string) => mine(day).length > 0;
    const count = daysOffOf(person, days, works).length;
    const expected = daysOffExpected(person, days);
    if (count !== expected) found.push({ problem: "daysOff", id, count, expected });
    let run = person.runBefore;
    let longest = 0;
    const weeks = new Map<string, number>();
    for (const day of days) {
      run = works(day.day) || person.away.has(day.day) ? run + 1 : 0;
      longest = Math.max(longest, run);
      const week = weekStartOf(day.day);
      const work = mine(day.day).reduce((n, s) => n + s.work, 0);
      const extra = holidayFor(day, person) ? work : Math.max(0, work - rules.normalDayMinutes);
      weeks.set(week, (weeks.get(week) ?? person.extraBefore.get(week) ?? 0) + extra);
    }
    if (longest > rules.maxRun) found.push({ problem: "run", id, days: longest });
    for (const [week, minutes] of weeks) if (minutes > rules.capWeekMinutes) found.push({ problem: "cap", id, week, minutes });
    const listed = (test: (day: ScheduleDay) => boolean) => days.filter((d) => works(d.day) && test(d)).map((d) => d.day);
    const overtime = listed((d) => mine(d.day).reduce((n, s) => n + s.work, 0) > rules.normalDayMinutes && !agreedOvertime(person, d.day));
    if (overtime.length > 0) found.push({ problem: "overtime", id, days: overtime });
    for (const [problem, set] of [
      ["leave", person.leave],
      ["away", person.away],
      ["notEmployed", person.notEmployed],
    ] as const) {
      const clash = listed((d) => set.has(d.day));
      if (clash.length > 0) found.push({ problem, id, days: clash });
    }
  }
  return found;
}

/** The limits a changed shift breaks for its person, or breaks further: days in a row, and overtime in a week. */
export function changeProblems(
  days: readonly ScheduleDay[],
  people: readonly SchedulePerson[],
  rules: ScheduleRules,
  plan: WorkPlan,
  change: { id: string; day: string; shift: Span | null },
): PersonProblem[] {
  const { id, day, shift } = change;
  const person = people.filter((p) => p.id === id);
  const mine = new Map(plan.get(id));
  if (shift) mine.set(day, [{ ...shift, work: shift.end - shift.start - scheduleBreak(shift, rules) }]);
  else mine.delete(day);
  const before = personProblems(days, person, rules, plan);
  return personProblems(days, person, rules, new Map([[id, mine]])).filter((p) => {
    if (p.problem === "run") return !before.some((b) => b.problem === "run" && b.days >= p.days);
    if (p.problem === "cap") return !before.some((b) => b.problem === "cap" && b.week === p.week && b.minutes >= p.minutes);
    return false;
  });
}

/** "08:00" and "21:00" of a span, as the roster stores them. */
export const clockTexts = (span: Span) => ({ startsAt: formatClock(span.start), endsAt: formatClock(span.end) });

/** Months staff can send wishes for: this one and the next three. */
export const MONTHS_AHEAD = 3;

/** The month after the one `day` is in. */
export const nextMonthOf = (day: string) => plusDays(`${day.slice(0, 7)}-28`, 4).slice(0, 7);

/** Days off in part of a month, in proportion. */
export const shareOfDaysOff = (perMonth: number, days: number, monthDays: number) => Math.round((perMonth * days) / monthDays);
