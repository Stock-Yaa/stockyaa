"use client";

import { ClipboardPen } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { useFormAction } from "@/components/ui/use-form-action";
import { useT } from "@/i18n/client";
import { completeBatch } from "../../actions";

export type BatchToComplete = {
  id: string;
  productName: string;
  batchNumber: string | null;
  expiryDate: string | null;
  manufacturer: string | null;
};

/** "Complete" button for one batch, with the dialog for its lot, expiry and manufacturer. */
export function CompleteBatchButton({ batch }: { batch: BatchToComplete }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const { onSubmit, pending, errors } = useFormAction(completeBatch, { onSuccess: close });

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <ClipboardPen />
        {t("inventory.completeBatch")}
      </Button>

      <Modal
        open={open}
        onClose={close}
        title={t("inventory.completeBatch")}
        description={batch.productName}
      >
        <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
          <input type="hidden" name="batchId" value={batch.id} />
          <Field
            label={t("inventory.batchNumber")}
            htmlFor="batchNumber"
            error={errors.batchNumber}
            required
          >
            <Input
              id="batchNumber"
              name="batchNumber"
              maxLength={100}
              defaultValue={batch.batchNumber ?? ""}
              required
              autoFocus
            />
          </Field>
          <Field
            label={t("inventory.expiryDate")}
            htmlFor="expiryDate"
            error={errors.expiryDate}
            required
          >
            <Input
              id="expiryDate"
              name="expiryDate"
              type="date"
              defaultValue={batch.expiryDate ?? ""}
              required
            />
          </Field>
          <Field
            label={t("inventory.manufacturer")}
            htmlFor="manufacturer"
            error={errors.manufacturer}
            hint={t("inventory.manufacturerHint")}
            className="sm:col-span-2"
          >
            <Input
              id="manufacturer"
              name="manufacturer"
              maxLength={200}
              defaultValue={batch.manufacturer ?? ""}
            />
          </Field>
          <div className="sm:col-span-2">
            <ModalFooter>
              <Button variant="outline" onClick={close} disabled={pending}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? t("common.saving") : t("common.save")}
              </Button>
            </ModalFooter>
          </div>
        </form>
      </Modal>
    </>
  );
}
