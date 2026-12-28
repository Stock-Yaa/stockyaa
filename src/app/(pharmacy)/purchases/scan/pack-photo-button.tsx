"use client";

import { Camera, Loader2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/client";
import { shrinkPhoto } from "@/lib/shrink-photo";
import { readPackPhoto, type PackReading } from "./read-photo";

/** Takes a photo of a pack and fills in the lot number and expiry date read from it. */
export function PackPhotoButton({ onRead }: { onRead: (reading: Pick<PackReading, "batchNumber" | "expiryDate">) => void }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function read(file: File) {
    setBusy(true);
    try {
      const result = await readPackPhoto(await shrinkPhoto(file, "pack.jpg"));
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      onRead(result);
      if (result.unclear) toast.warning(t("billScan.packUnclear"));
      else toast.success(t("billScan.packRead"));
    } catch {
      toast.error(t("billScan.unreachable"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void read(file);
        }}
      />
      <Button variant="outline" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? <Loader2 className="animate-spin" /> : <Camera />}
        {busy ? t("billScan.readingPack") : t("billScan.packPhoto")}
      </Button>
    </>
  );
}
