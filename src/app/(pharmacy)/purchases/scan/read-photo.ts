import type { BillPage } from "@/lib/bill-read";

/* Sending photos to ./read/route.ts from the browser, and the answers it gives. */

// Hosts refuse bigger requests (Vercel: 4.5 MB) before the route sees them.
export const MAX_PHOTO_BYTES = 4_000_000;

export type ReadFailed = { ok: false; message: string };
/** `photoId` is the stored photo (purchase_photos), or null when it was not kept. */
export type BillReading = { ok: true; page: BillPage; photoId: string | null };
export type PackReading = {
  ok: true;
  batchNumber: string | null;
  expiryDate: string | null;
  unclear: boolean;
};

async function send(kind: "bill" | "pack", photo: File): Promise<unknown> {
  const body = new FormData();
  body.set("kind", kind);
  body.set("photo", photo);
  const response = await fetch("/purchases/scan/read", { method: "POST", body });
  // A signed-out user is sent to the sign-in page, which is not JSON.
  if (!response.ok || response.redirected) throw new Error(`Reading failed (${response.status})`);
  return response.json();
}

/** Reads one page of a bill. Throws when the server cannot be reached. */
export const readBillPhoto = (photo: File) => send("bill", photo) as Promise<BillReading | ReadFailed>;

/** Reads the lot number and expiry date off a pack. The photo is not kept. */
export const readPackPhoto = (photo: File) => send("pack", photo) as Promise<PackReading | ReadFailed>;

/** Runs at most `max` jobs at once; the others wait their turn. */
export function limitJobs(max: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async function run<T>(job: () => Promise<T>): Promise<T> {
    if (running < max) running++;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await job();
    } finally {
      const next = waiting.shift();
      // The place goes straight to the next job.
      if (next) next();
      else running--;
    }
  };
}
