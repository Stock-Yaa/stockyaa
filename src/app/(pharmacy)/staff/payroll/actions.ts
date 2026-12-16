"use server";

import { and, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import {
  MANUAL_LINE_KINDS,
  payrollLines,
  payrollRuns,
  payrollSlips,
  salaryAdvances,
  staffEmployments,
  staffProfiles,
  timeEntries,
  users,
  type Branch,
  type PayrollRun,
} from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";
import { getT } from "@/i18n/server";
import { fieldErrorsFrom, type ActionState } from "@/lib/action";
import { branchChanged } from "@/lib/active-branch";
import { writeAudit } from "@/lib/audit";
import { requirePharmacy } from "@/lib/auth";
import { isMonth, monthDays } from "@/lib/commission";
import { addDays, isCalendarDay, todayInTimezone, zonedRange } from "@/lib/dates";
import { getFormat } from "@/lib/format-server";
import { employedOn } from "@/lib/payroll";
import { draftPayroll, runMonth } from "@/lib/payroll-data";
import { lockedMonthMessage } from "@/lib/payroll-lock";
import { getPayrollRules } from "@/lib/payroll-rules";
import { checkbox, formToObject, optionalText, requiredId, requiredText } from "@/lib/validation";

const PAGE = "/staff/payroll";
const refresh = () => revalidatePath(PAGE, "layout");

/** The month's run, made when first needed (a review, a hand-entered line). */
async function ensureRun(tx: DbOrTx, pharmacyId: string, month: string): Promise<PayrollRun> {
  await tx.insert(payrollRuns).values({ pharmacyId, month: runMonth(month) }).onConflictDoNothing();
  const [run] = await tx
    .select()
    .from(payrollRuns)
    .where(and(eq(payrollRuns.pharmacyId, pharmacyId), eq(payrollRuns.month, runMonth(month))))
    .for("update");
  return run;
}

/**
 * Whether a manager may handle this person's pay: someone of their branch
 * (home branch) or who clocked hours in it in the month. Admins: anyone.
 */
async function mayHandle(
  db: DbOrTx,
  viewer: { role: string },
  pharmacy: { id: string; timezone: string },
  branch: Pick<Branch, "id">,
  profileId: string,
  month: string,
): Promise<{ name: string } | null> {
  const [person] = await db
    .select({
      name: staffProfiles.name,
      userName: users.name,
      userId: staffProfiles.userId,
      profileBranch: staffProfiles.branchId,
      userBranch: users.branchId,
    })
    .from(staffProfiles)
    .leftJoin(users, eq(users.id, staffProfiles.userId))
    .where(and(eq(staffProfiles.id, profileId), eq(staffProfiles.pharmacyId, pharmacy.id)));
  if (!person) return null;
  const name = person.userName ?? person.name;
  if (viewer.role === "admin") return { name };
  const home = person.userId ? person.userBranch : person.profileBranch;
  if (home === branch.id) return { name };
  const { from, to } = monthDays(month);
  const { start, end } = zonedRange(from, to, pharmacy.timezone);
  const [worked] = await db
    .select({ id: timeEntries.id })
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.pharmacyId, pharmacy.id),
        eq(timeEntries.branchId, branch.id),
        eq(timeEntries.profileId, profileId),
        gte(timeEntries.clockIn, start),
        lt(timeEntries.clockIn, end),
      ),
    )
    .limit(1);
  return worked ? { name } : null;
}

const monthSchema = z.string().refine((v) => isMonth(v), "common.invalidChoice");

/** A manager marks the month as reviewed (overtime approved, lines added). */
export async function markReviewed(month: string, branchId: string): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (user.role === "staff") return { ok: false, message: t("payroll.managersOnly") };
  if (branchId !== branch.id) return { ok: false, message: t("branches.changedElsewhere") };
  if (!monthSchema.safeParse(month).success) return { ok: false, message: t("common.notFound") };
  const db = await getDb();
  const outcome = await db.transaction(async (tx): Promise<ActionState> => {
    const run = await ensureRun(tx, pharmacy.id, month);
    if (run.status === "locked") return { ok: false, message: t("payroll.alreadyLocked") };
    await tx
      .update(payrollRuns)
      .set({ status: "reviewed", reviewedBy: user.id, reviewedAt: new Date() })
      .where(eq(payrollRuns.id, run.id));
    await writeAudit(tx, {
      pharmacyId: pharmacy.id,
      entity: "payroll_run",
      entityId: run.id,
      action: "update",
      before: { status: run.status },
      after: { status: "reviewed" },
      userId: user.id,
    });
    return { ok: true, message: t("payroll.reviewedDone") };
  });
  if (outcome?.ok) refresh();
  return outcome;
}

/**
 * The owner approves and locks the month: every payslip is stored as it is
 * now, advances are marked as deducted, and the month can no longer change.
 * Only after the month has ended, and with no missed clock-outs left.
 */
export async function lockPayroll(month: string): Promise<ActionState> {
  const { user, pharmacy } = await requirePharmacy();
  const t = await getT();
  if (user.role !== "admin") return { ok: false, message: t("payroll.adminsOnly") };
  if (!monthSchema.safeParse(month).success) return { ok: false, message: t("common.notFound") };
  const f = await getFormat(pharmacy);
  const { to } = monthDays(month);
  const today = todayInTimezone(pharmacy.timezone);
  if (today <= to) return { ok: false, message: t("payroll.lockNotEnded", { day: f.day(addDays(to, 1)) }) };

  const db = await getDb();
  const rules = await getPayrollRules(db, pharmacy.id);
  const outcome = await db.transaction(async (tx): Promise<ActionState> => {
    const run = await ensureRun(tx, pharmacy.id, month);
    if (run.status === "locked") return { ok: false, message: t("payroll.alreadyLocked") };
    const payroll = await draftPayroll(tx, { pharmacyId: pharmacy.id, month, timeZone: pharmacy.timezone, rules, run });
    const toFix = payroll.slips.reduce((sum, s) => sum + s.issues.toFix, 0);
    if (toFix > 0) return { ok: false, message: t("payroll.lockToFix", { count: toFix }) };
    if (payroll.slips.length === 0) return { ok: false, message: t("payroll.lockEmpty") };

    const computed = payroll.slips.flatMap((slip) =>
      slip.lines
        .filter((line) => !line.sourceId || line.kind === "advance")
        .map((line) => ({
          pharmacyId: pharmacy.id,
          runId: run.id,
          profileId: slip.profileId,
          kind: line.kind,
          fromDay: line.fromDay,
          toDay: line.toDay,
          quantity: line.quantity,
          rate: line.rate === null ? null : Math.round(line.rate * 10000) / 10000,
          multiplier: line.multiplier,
          amount: line.amount,
          note: line.note,
          manual: false,
          ssoWage: false,
          createdBy: user.id,
        })),
    );
    if (computed.length) await tx.insert(payrollLines).values(computed);
    await tx.insert(payrollSlips).values(
      payroll.slips.map((slip) => ({
        pharmacyId: pharmacy.id,
        runId: run.id,
        profileId: slip.profileId,
        name: slip.name,
        branchId: slip.branchId,
        payType: slip.payType,
        bankName: slip.bankName,
        bankAccount: slip.bankAccount,
        fromDay: slip.fromDay,
        toDay: slip.toDay,
        gross: slip.totals.gross,
        deductions: slip.totals.deductions,
        net: slip.totals.net,
        ssoWage: slip.totals.ssoWage,
        ssoEmployee: slip.totals.ssoEmployee,
        ssoEmployer: slip.totals.ssoEmployer,
      })),
    );
    const advanceIds = payroll.slips.flatMap((s) => s.lines.filter((l) => l.kind === "advance" && l.sourceId).map((l) => l.sourceId!));
    if (advanceIds.length) {
      await tx
        .update(salaryAdvances)
        .set({ runId: run.id })
        .where(and(eq(salaryAdvances.pharmacyId, pharmacy.id), inArray(salaryAdvances.id, advanceIds), isNull(salaryAdvances.runId)));
    }
    await tx
      .update(payrollRuns)
      .set({ status: "locked", lockedBy: user.id, lockedAt: new Date() })
      .where(eq(payrollRuns.id, run.id));
    await writeAudit(tx, {
      pharmacyId: pharmacy.id,
      entity: "payroll_run",
      entityId: run.id,
      action: "update",
      before: { status: run.status },
      after: {
        status: "locked",
        people: payroll.slips.length,
        gross: payroll.slips.reduce((sum, s) => sum + s.totals.gross, 0),
        net: payroll.slips.reduce((sum, s) => sum + s.totals.net, 0),
      },
      userId: user.id,
    });
    return { ok: true, message: t("payroll.locked", { month: f.monthLong(month) }) };
  });
  if (outcome?.ok) refresh();
  return outcome;
}

const lineSchema = z
  .object({
    month: monthSchema,
    profileId: requiredId,
    kind: z.enum(MANUAL_LINE_KINDS, { error: "common.required" }),
    amount: z.preprocess(
      (v) => (typeof v === "string" && v.trim() !== "" ? Number(v) : undefined),
      z.number({ error: "common.invalidNumber" }).refine((n) => Number.isFinite(n) && Math.abs(n) < 10_000_000, "common.invalidNumber"),
    ),
    note: requiredText(200),
    ssoWage: checkbox,
  })
  .refine((v) => v.amount !== 0, { path: ["amount"], message: "payroll.amountNotZero" })
  .refine((v) => v.kind === "adjustment" || v.amount > 0, { path: ["amount"], message: "common.mustNotBeNegative" });

/**
 * A manager adds a line to a payslip: an addition (bonus, allowance, unused
 * leave paid out), a deduction, or an adjustment correcting a locked month.
 */
export async function addPayrollLine(formData: FormData): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (user.role === "staff") return { ok: false, message: t("payroll.managersOnly") };
  if (branchChanged(formData, branch)) return { ok: false, message: t("branches.changedElsewhere") };
  const parsed = lineSchema.safeParse(formToObject(formData));
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)) };
  const v = parsed.data;
  const amount = Math.round((v.kind === "deduction" ? -v.amount : v.amount) * 100) / 100;

  const db = await getDb();
  const person = await mayHandle(db, user, pharmacy, branch, v.profileId, v.month);
  if (!person) return { ok: false, message: t("common.notFound") };
  const f = await getFormat(pharmacy);
  const outcome = await db.transaction(async (tx): Promise<ActionState> => {
    const run = await ensureRun(tx, pharmacy.id, v.month);
    if (run.status === "locked") return { ok: false, message: t("payroll.monthLocked", { month: f.monthLong(v.month) }) };
    const [line] = await tx
      .insert(payrollLines)
      .values({
        pharmacyId: pharmacy.id,
        runId: run.id,
        profileId: v.profileId,
        kind: v.kind,
        amount,
        note: v.note,
        manual: true,
        ssoWage: v.kind !== "deduction" && v.ssoWage,
        createdBy: user.id,
      })
      .returning();
    await writeAudit(tx, {
      pharmacyId: pharmacy.id,
      branchId: branch.id,
      entity: "payroll_line",
      entityId: line.id,
      action: "create",
      after: { month: v.month, profileId: v.profileId, kind: v.kind, amount, note: v.note, ssoWage: line.ssoWage },
      userId: user.id,
    });
    return { ok: true, message: t("payroll.lineAdded") };
  });
  if (outcome?.ok) refresh();
  return outcome;
}

/** A manager removes a hand-entered line from a month that is not locked. */
export async function deletePayrollLine(id: string, branchId: string): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (user.role === "staff") return { ok: false, message: t("payroll.managersOnly") };
  if (branchId !== branch.id) return { ok: false, message: t("branches.changedElsewhere") };
  if (!requiredId.safeParse(id).success) return { ok: false, message: t("common.notFound") };
  const db = await getDb();
  const f = await getFormat(pharmacy);
  const outcome = await db.transaction(async (tx): Promise<ActionState> => {
    const [row] = await tx
      .select({ line: payrollLines, status: payrollRuns.status, month: payrollRuns.month })
      .from(payrollLines)
      .innerJoin(payrollRuns, eq(payrollRuns.id, payrollLines.runId))
      .where(and(eq(payrollLines.id, id), eq(payrollLines.pharmacyId, pharmacy.id), eq(payrollLines.manual, true)))
      .for("update");
    if (!row) return { ok: false, message: t("common.notFound") };
    const month = row.month.slice(0, 7);
    if (row.status === "locked") return { ok: false, message: t("payroll.monthLocked", { month: f.monthLong(month) }) };
    if (!(await mayHandle(tx, user, pharmacy, branch, row.line.profileId, month))) {
      return { ok: false, message: t("common.notFound") };
    }
    await tx.delete(payrollLines).where(eq(payrollLines.id, id));
    await writeAudit(tx, {
      pharmacyId: pharmacy.id,
      branchId: branch.id,
      entity: "payroll_line",
      entityId: id,
      action: "delete",
      before: { month, profileId: row.line.profileId, kind: row.line.kind, amount: row.line.amount, note: row.line.note },
      userId: user.id,
    });
    return { ok: true, message: t("payroll.lineDeleted") };
  });
  if (outcome?.ok) refresh();
  return outcome;
}

const advanceSchema = z.object({
  profileId: requiredId,
  day: z.string().refine(isCalendarDay, "common.invalidDate"),
  amount: z.preprocess(
    (v) => (typeof v === "string" && v.trim() !== "" ? Number(v) : undefined),
    z
      .number({ error: "common.invalidNumber" })
      .positive("common.invalidNumber")
      .refine((n) => n < 10_000_000, "common.invalidNumber"),
  ),
  note: optionalText(200),
});

/** A manager records pay advanced during the month; payroll deducts it. */
export async function recordAdvance(formData: FormData): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (user.role === "staff") return { ok: false, message: t("payroll.managersOnly") };
  if (branchChanged(formData, branch)) return { ok: false, message: t("branches.changedElsewhere") };
  const parsed = advanceSchema.safeParse(formToObject(formData));
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)) };
  const v = parsed.data;
  const amount = Math.round(v.amount * 100) / 100;

  const db = await getDb();
  const person = await mayHandle(db, user, pharmacy, branch, v.profileId, v.day.slice(0, 7));
  if (!person) return { ok: false, fieldErrors: { profileId: t("common.notFound") } };
  const periods = await db
    .select({ start: staffEmployments.startDate, end: staffEmployments.endDate })
    .from(staffEmployments)
    .where(and(eq(staffEmployments.profileId, v.profileId), eq(staffEmployments.pharmacyId, pharmacy.id)));
  if (!employedOn(periods, v.day)) {
    return { ok: false, fieldErrors: { day: t("payroll.advanceNotEmployed", { name: person.name }) } };
  }
  const f = await getFormat(pharmacy);
  const outcome = await db.transaction(async (tx): Promise<ActionState> => {
    const locked = await lockedMonthMessage(tx, pharmacy, v.day);
    if (locked) return { ok: false, fieldErrors: { day: locked } };
    const [row] = await tx
      .insert(salaryAdvances)
      .values({ pharmacyId: pharmacy.id, profileId: v.profileId, day: v.day, amount, note: v.note, createdBy: user.id })
      .returning();
    await writeAudit(tx, {
      pharmacyId: pharmacy.id,
      branchId: branch.id,
      entity: "salary_advance",
      entityId: row.id,
      action: "create",
      after: { profileId: v.profileId, day: v.day, amount, note: v.note },
      userId: user.id,
    });
    return { ok: true, message: t("payroll.advanceSaved", { month: f.monthLong(v.day.slice(0, 7)) }) };
  });
  if (outcome?.ok) refresh();
  return outcome;
}

/** A manager removes an advance not yet deducted by a locked month. */
export async function deleteAdvance(id: string, branchId: string): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (user.role === "staff") return { ok: false, message: t("payroll.managersOnly") };
  if (branchId !== branch.id) return { ok: false, message: t("branches.changedElsewhere") };
  if (!requiredId.safeParse(id).success) return { ok: false, message: t("common.notFound") };
  const db = await getDb();
  const outcome = await db.transaction(async (tx): Promise<ActionState> => {
    const [row] = await tx
      .select()
      .from(salaryAdvances)
      .where(and(eq(salaryAdvances.id, id), eq(salaryAdvances.pharmacyId, pharmacy.id)))
      .for("update");
    if (!row) return { ok: false, message: t("common.notFound") };
    const locked = row.runId ? await lockedMonthMessage(tx, pharmacy, row.day) : null;
    if (row.runId) return { ok: false, message: locked ?? t("payroll.alreadyLocked") };
    if (!(await mayHandle(tx, user, pharmacy, branch, row.profileId, row.day.slice(0, 7)))) {
      return { ok: false, message: t("common.notFound") };
    }
    await tx.delete(salaryAdvances).where(eq(salaryAdvances.id, id));
    await writeAudit(tx, {
      pharmacyId: pharmacy.id,
      branchId: branch.id,
      entity: "salary_advance",
      entityId: id,
      action: "delete",
      before: { profileId: row.profileId, day: row.day, amount: row.amount, note: row.note },
      userId: user.id,
    });
    return { ok: true, message: t("payroll.advanceDeleted") };
  });
  if (outcome?.ok) refresh();
  return outcome;
}

