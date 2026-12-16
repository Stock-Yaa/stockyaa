import { asc, eq } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { saleLimitRules } from "@/db/schema";
import type { LimitRule } from "./sale-limits";

/** The sale limits in force (platform-wide data, edited by the super admin). */
export async function activeLimitRules(db: DbOrTx): Promise<LimitRule[]> {
  return db
    .select({
      id: saleLimitRules.id,
      flag: saleLimitRules.flag,
      formGroup: saleLimitRules.formGroup,
      maxUnits: saleLimitRules.maxUnits,
      maxVolumeMl: saleLimitRules.maxVolumeMl,
      minBuyerAge: saleLimitRules.minBuyerAge,
      messageTh: saleLimitRules.messageTh,
      messageEn: saleLimitRules.messageEn,
    })
    .from(saleLimitRules)
    .where(eq(saleLimitRules.active, true))
    .orderBy(asc(saleLimitRules.flag), asc(saleLimitRules.formGroup));
}
