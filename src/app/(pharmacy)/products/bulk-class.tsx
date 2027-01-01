"use client";

import { Scale } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { useFormAction } from "@/components/ui/use-form-action";
import { LEGAL_CLASSES } from "@/db/schema";
import { useT } from "@/i18n/client";
import { LEGAL_CLASS_LABEL } from "@/lib/legal-class-labels";
import { bulkSetLegalClass } from "./actions";
import { useTickedProducts } from "./selection";

/** "Set legal class" for the ticked products (Products page, admins) and its dialog. */
export function BulkClassButton({ today }: { today: string }) {
  const t = useT();
  const { ticked, clear } = useTickedProducts();
  const [selected, setSelected] = useState<string[] | null>(null);

  const { onSubmit, pending, errors } = useFormAction(bulkSetLegalClass, {
    onSuccess: () => {
      clear();
      setSelected(null);
    },
  });

  return (
    <>
      <Button variant="outline" disabled={ticked.size === 0} onClick={() => setSelected([...ticked])}>
        <Scale />
        {t("legalClass.bulkButton")}
      </Button>

      <Modal
        open={selected !== null}
        onClose={() => setSelected(null)}
        title={t("legalClass.bulkTitle", { count: selected?.length ?? 0 })}
        description={t("legalClass.bulkHint")}
      >
        <form onSubmit={onSubmit} className="grid gap-4">
          {selected?.map((id) => <input key={id} type="hidden" name="productIds" value={id} />)}
          <Field label={t("legalClass.field")} htmlFor="bulkLegalClass" error={errors.legalClass} required>
            <Select id="bulkLegalClass" name="legalClass" defaultValue="dangerous" required>
              {LEGAL_CLASSES.map((value) => (
                <option key={value} value={value}>
                  {t(LEGAL_CLASS_LABEL[value])}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={t("legalClass.validFrom")}
            htmlFor="bulkLegalClassFrom"
            error={errors.legalClassFrom}
            hint={t("legalClass.validFromHint")}
            required
          >
            <Input id="bulkLegalClassFrom" name="legalClassFrom" type="date" defaultValue={today} required />
          </Field>
          <Field label={t("legalClass.note")} htmlFor="bulkLegalClassNote" error={errors.legalClassNote}>
            <Input id="bulkLegalClassNote" name="legalClassNote" placeholder={t("legalClass.notePlaceholder")} />
          </Field>
          <ModalFooter>
            <Button variant="outline" onClick={() => setSelected(null)} disabled={pending}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? t("common.saving") : t("common.save")}
            </Button>
          </ModalFooter>
        </form>
      </Modal>
    </>
  );
}
