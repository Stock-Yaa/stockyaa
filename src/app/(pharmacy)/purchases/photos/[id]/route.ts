import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { purchasePhotos, purchases } from "@/db/schema";
import { requirePharmacy } from "@/lib/auth";
import { branchScope, inScope } from "@/lib/branches";
import { getFile } from "@/lib/storage";
import { requiredId } from "@/lib/validation";

/** A bill photo of a purchase of the current branch, from private storage. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { pharmacy, branch } = await requirePharmacy();
  const { id } = await params;
  if (!requiredId.safeParse(id).success) notFound();
  const db = await getDb();
  const [photo] = await db
    .select({ path: purchasePhotos.path })
    .from(purchasePhotos)
    .innerJoin(purchases, eq(purchases.id, purchasePhotos.purchaseId))
    .where(
      and(
        eq(purchasePhotos.id, id),
        eq(purchasePhotos.pharmacyId, pharmacy.id),
        inScope(purchases, branchScope(branch)),
      ),
    )
    .limit(1);
  // Keys are always "<pharmacyId>/…": a row can only point into its own pharmacy's files.
  if (!photo?.path.startsWith(`${pharmacy.id}/`)) notFound();
  const file = await getFile(photo.path);
  if (!file) notFound();
  return new Response(Buffer.from(file.body), {
    headers: {
      "Content-Type": file.contentType,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
