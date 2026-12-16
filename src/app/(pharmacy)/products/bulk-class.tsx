"use client";

import { Scale } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { useFormAction } from "@/components/ui/use-form-action";
import { LEGAL_CLASSES } from "@/db/schema";
import { useT } from "@/i18n/client";
import { LEGAL_CLASS_LABEL } from "@/lib/legal-class-labels";
import { bulkSetLegalClass } from "./actions";

/*
 * Bulk "set legal class" on the Products page (admins). Each row has a
 * checkbox marked data-bulk-class; the bar reads the ticked ones when opened.
 */

const SELECTOR = "input[data-bulk-class]";

function boxes(): HTMLInputElement[] {
  return [...document.querySelectorAll<HTMLInputElement>(SELECTOR)];
}

/** The row checkbox. */
export function BulkClassCheckbox({ productId, label }: { productId: string; label: string }) {
  return (
    <input
      type="checkbox"
      data-bulk-class=""
      value={productId}
      aria-label={label}
      className="size-4 accent-primary"
    />
  );
}

/** The header checkbox: ticks or clears every row on the page. */
export function BulkClassSelectAll() {
  const t = useT();
  return (
    <input
      type="checkbox"
      aria-label={t("legalClass.selectAll")}
      className="size-4 accent-primary"
      onChange={(event) => {
        for (const box of boxes()) {
          box.checked = event.target.checked;
          box.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }}
    />
  );
}

/** "N selected · Set legal class" and its dialog. */
export function BulkClassBar({ today }: { today: string }) {
  const t = useT();
  const [count, setCount] = useState(0);
  const [selected, setSelected] = useState<string[] | null>(null);

  useEffect(() => {
    const onChange = (event: Event) => {
      if ((event.target as Element | null)?.matches?.(SELECTOR)) {
        setCount(boxes().filter((box) => box.checked).length);
      }
    };
    document.addEventListener("change", onChange);
    return () => document.removeEventListener("change", onChange);
  }, []);

  const { onSubmit, pending, errors } = useFormAction(bulkSetLegalClass, {
    onSuccess: () => {
      for (const box of boxes()) box.checked = false;
      setCount(0);
      setSelected(null);
    },
  });

  return (
    <>
      <div className="flex items-center gap-2">
        {count > 0 && (
          <span className="text-sm text-muted-foreground tabular-nums">{t("legalClass.selected", { count })}</span>
        )}
        <Button
          variant="outline"
          disabled={count === 0}
          onClick={() => setSelected(boxes().filter((box) => box.checked).map((box) => box.value))}
        >
          <Scale />
          {t("legalClass.bulkButton")}
        </Button>
      </div>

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
