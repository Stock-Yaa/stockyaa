"use client";

import { Camera } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/client";
import { shrinkPhoto } from "@/lib/shrink-photo";
import { uploadPrescriptionPhoto } from "../actions";

/** Takes or picks a photo of the prescription and stores it with the sale. */
export function PrescriptionPhotoButton({ saleId, hasPhoto }: { saleId: string; hasPhoto: boolean }) {
  const t = useT();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [pending, startTransition] = useTransition();

  function upload(file: File) {
    startTransition(async () => {
      const formData = new FormData();
      formData.set("saleId", saleId);
      formData.set("photo", await shrinkPhoto(file), "photo.jpg");
      const result = await uploadPrescriptionPhoto(formData).catch(() => null);
      if (result?.ok) {
        toast.success(result.message);
        router.refresh();
      } else {
        toast.error(result?.message ?? t("common.somethingWrong"));
      }
    });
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
          if (file) upload(file);
        }}
      />
      <Button variant="outline" size="sm" disabled={pending} onClick={() => input.current?.click()}>
        <Camera />
        {hasPhoto ? t("registers.replacePhoto") : t("registers.addPhoto")}
      </Button>
    </>
  );
}
