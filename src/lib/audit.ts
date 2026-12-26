import type { DbOrTx } from "@/db";
import { auditLog } from "@/db/schema";

/**
 * Records a change to something that must stay traceable (a time entry, a
 * salary): who, when, and the values before and after. Rows are never edited.
 */
export async function writeAudit(
  tx: DbOrTx,
  input: {
    pharmacyId: string;
    branchId?: string | null;
    entity: "time_entry" | "salary" | "ot_rate" | "employment" | "staff_profile" | "payroll_run" | "payroll_line" | "salary_advance";
    entityId: string;
    action: "create" | "update" | "delete";
    before?: Record<string, unknown> | null;
    after?: Record<string, unknown> | null;
    userId: string | null;
  },
): Promise<void> {
  await tx.insert(auditLog).values({
    pharmacyId: input.pharmacyId,
    branchId: input.branchId ?? null,
    entity: input.entity,
    entityId: input.entityId,
    action: input.action,
    before: input.before ?? null,
    after: input.after ?? null,
    userId: input.userId,
  });
}
