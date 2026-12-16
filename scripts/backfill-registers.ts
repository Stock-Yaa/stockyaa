// One-time backfill of the ข.ย.9 register (Module 5, section 7.6): an entry for
// every drug line of every purchase already received. Safe to run again (lines
// with an entry are skipped). Run it after non-drug products are classified.
//
//   npm run registers:backfill -- <pharmacyId | all>            (dry run: counts only)
//   npm run registers:backfill -- <pharmacyId | all> --apply    (writes the entries)
//
// Uses DATABASE_URL (npm run loads .env.local); without it, the local PGlite database.
import { eq } from "drizzle-orm";
import { getDb } from "../src/db";
import { pharmacies } from "../src/db/schema";
import { backfillPurchaseEntries } from "../src/lib/registers";

async function main() {
  const target = process.argv[2];
  const apply = process.argv.includes("--apply");
  if (!target) {
    console.error("Usage: registers:backfill -- <pharmacyId | all> [--apply]");
    process.exit(1);
  }
  const db = await getDb();
  const list = await db
    .select({ id: pharmacies.id, name: pharmacies.name, timezone: pharmacies.timezone })
    .from(pharmacies)
    .where(target === "all" ? undefined : eq(pharmacies.id, target));
  if (list.length === 0) {
    console.error("No pharmacy found.");
    process.exit(1);
  }
  for (const pharmacy of list) {
    const result = await backfillPurchaseEntries(db, pharmacy, { dryRun: !apply });
    console.log(
      `${pharmacy.name}: ${result.lines} received lines without an entry; ${result.written} drug lines ${apply ? "written" : "would be written"}; ${result.skippedNonDrug} non-drug lines skipped.`,
    );
  }
  if (!apply) console.log("Dry run: nothing written. Add --apply to write the entries.");
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
