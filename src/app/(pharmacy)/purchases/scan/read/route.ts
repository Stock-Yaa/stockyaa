import { after } from "next/server";
import { getDb } from "@/db";
import type { MessageKey } from "@/i18n/messages";
import { getT } from "@/i18n/server";
import { AI_PROVIDER_INFO, type AiProvider } from "@/lib/ai-providers";
import { requirePharmacy } from "@/lib/auth";
import { keepBillPhoto, removeUnusedBillPhotos } from "@/lib/bill-photos";
import {
  BILL_INSTRUCTIONS,
  PACK_INSTRUCTIONS,
  billPageSchema,
  packSchema,
  parsePrintedDate,
} from "@/lib/bill-read";
import { todayInTimezone } from "@/lib/dates";
import { readPhoto, type VisionError } from "@/lib/photo-reader";
import { MAX_PHOTO_BYTES, type BillReading, type PackReading, type ReadFailed } from "../read-photo";

/*
 * POST /purchases/scan/read: reads a photo of a bill's page (kind "bill") or of
 * a pack (kind "pack"). A route and not a server action, because the browser
 * sends server actions one at a time and a bill has many pages.
 *
 * Nothing here touches stock: the result fills a form, and createPurchase
 * (../../actions) saves what a person checked. The AI is paid for by the
 * pharmacy's own key, at the provider it chose (OpenAI or Anthropic).
 */

// Reading a dense page can take longer than a host's default limit.
export const maxDuration = 120;

const PHOTO_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

const ERROR_KEYS: Record<VisionError, MessageKey> = {
  noKey: "billScan.noKey",
  keyUnreadable: "aiSettings.keyUnreadable",
  keyRejected: "aiSettings.testUnauthorized",
  noModel: "aiSettings.noModel",
  noCredit: "billScan.noCredit",
  spendLimit: "billScan.spendLimit",
  tooBusy: "billScan.tooBusy",
  unreachable: "billScan.unreachable",
  failed: "billScan.readFailed",
};

export async function POST(request: Request) {
  const { pharmacy } = await requirePharmacy();
  const t = await getT();
  const failed = (key: MessageKey) => Response.json({ ok: false, message: t(key) } satisfies ReadFailed);
  const notRead = ({ error, provider }: { error: VisionError; provider: AiProvider }) =>
    Response.json({
      ok: false,
      message: t(ERROR_KEYS[error], { provider: AI_PROVIDER_INFO[provider].name }),
    } satisfies ReadFailed);
  // Each reading costs the pharmacy money: only its own pages may ask for one.
  if (request.headers.get("sec-fetch-site") === "cross-site") return new Response(null, { status: 403 });

  const formData = await request.formData().catch(() => null);
  const file = formData?.get("photo");
  if (!(file instanceof File) || file.size === 0 || !PHOTO_TYPES[file.type]) return failed("billScan.photoInvalid");
  if (file.size > MAX_PHOTO_BYTES) return failed("billScan.photoTooLarge");
  const photo = new Uint8Array(await file.arrayBuffer());
  const db = await getDb();

  if (formData?.get("kind") === "pack") {
    const result = await readPhoto(db, pharmacy.id, {
      instructions: PACK_INSTRUCTIONS,
      schemaName: "medicine_pack",
      schema: packSchema,
      photo,
      mimeType: file.type,
    });
    if (!result.ok) return notRead(result);
    const { lot, expiry, unclear } = result.data;
    const expiryDate = parsePrintedDate(expiry, todayInTimezone(pharmacy.timezone));
    const batchNumber = lot?.trim().slice(0, 100) || null;
    if (!batchNumber && !expiryDate) return failed("billScan.packUnreadable");
    return Response.json({
      ok: true,
      batchNumber,
      expiryDate,
      unclear: unclear || !batchNumber || !expiryDate,
    } satisfies PackReading);
  }

  const result = await readPhoto(db, pharmacy.id, {
    instructions: BILL_INSTRUCTIONS,
    schemaName: "supplier_bill",
    schema: billPageSchema,
    photo,
    mimeType: file.type,
  });
  if (!result.ok) return notRead(result);
  const page = result.data;
  if (!page.is_supplier_bill) return failed("billScan.notABill");
  // Returned goods must never be added to stock.
  if (page.is_credit_note) return failed("billScan.creditNote");
  if (page.lines.length === 0) return failed("billScan.noLines");
  // The buyer's tax number is on the bill too, and must not become the supplier's.
  const digits = (value: string | null) => value?.replace(/\D/g, "") || null;
  if (digits(page.supplier_tax_id) === digits(pharmacy.taxId)) page.supplier_tax_id = null;

  const photoId = await keepBillPhoto(db, pharmacy.id, {
    body: photo,
    type: file.type,
    extension: PHOTO_TYPES[file.type],
  });
  after(() => removeUnusedBillPhotos(db, pharmacy.id));
  return Response.json({ ok: true, page, photoId } satisfies BillReading);
}
