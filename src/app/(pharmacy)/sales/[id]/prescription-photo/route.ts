import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { salePrescriptions, sales } from "@/db/schema";
import { requirePharmacy } from "@/lib/auth";
import { branchScope, inScope } from "@/lib/branches";
import { getFile } from "@/lib/storage";
import { requiredId } from "@/lib/validation";

/** The prescription photo of a sale of the current branch, from private storage. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { pharmacy, branch } = await requirePharmacy();
  const { id } = await params;
  if (!requiredId.safeParse(id).success) notFound();
  const db = await getDb();
  const [rx] = await db
    .select({ path: salePrescriptions.imagePath })
    .from(salePrescriptions)
    .innerJoin(sales, eq(sales.id, salePrescriptions.saleId))
    .where(and(eq(salePrescriptions.saleId, id), eq(salePrescriptions.pharmacyId, pharmacy.id), inScope(sales, branchScope(branch))))
    .limit(1);
  // Keys are always "<pharmacyId>/…": a row can only point into its own pharmacy's files.
  if (!rx?.path || !rx.path.startsWith(`${pharmacy.id}/`)) notFound();
  const file = await getFile(rx.path);
  if (!file) notFound();
  return new Response(Buffer.from(file.body), {
    headers: {
      "Content-Type": file.contentType,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
