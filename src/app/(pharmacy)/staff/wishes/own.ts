import type { Branch, RequestLeaveKind, User } from "@/db/schema";
import { isMonth, shiftMonth } from "@/lib/commission";
import { plusDays } from "@/lib/roster";
import { MONTHS_AHEAD } from "@/lib/schedule";

/** The branch whose schedule a person belongs to: their main one, whichever they work in now. */
export const homeBranch = (user: Pick<User, "branchId">, active: Branch, all: readonly Branch[]): Branch =>
  all.find((b) => b.id === user.branchId) ?? active;

/** A month staff can look at or send wishes for: this one and the next few. */
export const wishMonth = (month: string | undefined, today: string): month is string =>
  isMonth(month) && month >= today.slice(0, 7) && month <= shiftMonth(today.slice(0, 7), MONTHS_AHEAD);

/** Days of leave as requests: one per run of days of the same kind. */
export function leaveRuns(leave: ReadonlyMap<string, RequestLeaveKind>): { kind: RequestLeaveKind; startDate: string; endDate: string }[] {
  const runs: { kind: RequestLeaveKind; startDate: string; endDate: string }[] = [];
  for (const [day, kind] of [...leave].sort(([a], [b]) => a.localeCompare(b))) {
    const last = runs.at(-1);
    if (last && last.kind === kind && plusDays(last.endDate, 1) === day) last.endDate = day;
    else runs.push({ kind, startDate: day, endDate: day });
  }
  return runs;
}
