"use client";

import { Pencil, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { usePharmacy } from "@/components/pharmacy-context";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { useFormAction } from "@/components/ui/use-form-action";
import type { Product } from "@/db/schema";
import { useT } from "@/i18n/client";
import type { PhotoRef } from "@/lib/product-images-client";
import { saveProduct } from "./actions";
import { PriceFields } from "./price-fields";
import { ProductPhotos, uploadPhotos, type QueuedPhoto } from "./product-photos";
import { TmtPicker } from "./tmt-picker";
import { LegalClassFields, type LegalClassInfo } from "./legal-class-fields";
import type { TmtSearchResult } from "@/lib/drug-database";

export type CategoryOption = { id: string; name: string };

/** A linked TPU code that is not (or no longer) in the drug database. */
const unknownTmt = (tpuId: number): TmtSearchResult => ({
  tpuId,
  gpuId: 0,
  tradeName: `TPU ${tpuId}`,
  manufacturer: null,
  gpuName: null,
  activeIngredient: null,
  strength: null,
  dosageForm: null,
});

/** "Add product" button, or a pencil icon when editing, plus the form dialog. */
export function ProductFormButton({
  product,
  categories,
  photos = [],
  tmt = null,
  legal = null,
  canEditClass,
  canEditPrices = false,
  today,
  label,
  defaults,
  onCreated,
}: {
  product?: Product;
  categories: CategoryOption[];
  /** The saved product's photos, main first. */
  photos?: PhotoRef[];
  /** The TMT product it is linked to, when it is in the drug database. */
  tmt?: TmtSearchResult | null;
  /** The saved product's legal class, flags and class history. */
  legal?: LegalClassInfo | null;
  /** Only an admin sets the legal class. */
  canEditClass: boolean;
  /** Admins and managers change the prices of a saved product; anyone prices a new one. */
  canEditPrices?: boolean;
  /** Today in the pharmacy's time zone. */
  today: string;
  /** Text of the button that adds a product. */
  label?: string;
  /** What is already known about a new product, e.g. from a supplier's bill. */
  defaults?: { name?: string; barcode?: string | null };
  /** Called with the id of a product just added. */
  onCreated?: (productId: string) => void;
}) {
  const t = useT();
  const router = useRouter();
  const { currency, branch } = usePharmacy();
  const [open, setOpen] = useState(false);
  // Photos picked for a new product, uploaded once it has been created.
  const [queued, setQueued] = useState<QueuedPhoto[]>([]);
  const [uploading, setUploading] = useState(false);

  function close() {
    queued.forEach((q) => URL.revokeObjectURL(q.url));
    setQueued([]);
    setOpen(false);
  }

  const { onSubmit, pending, errors } = useFormAction(saveProduct, {
    onSuccess: async (result) => {
      if (!product && result.id && queued.length > 0) {
        setUploading(true);
        await uploadPhotos(result.id, queued.map((q) => q.file));
        setUploading(false);
        router.refresh();
      }
      if (!product && result.id && onCreated) {
        // Another page's product list does not reload by itself.
        router.refresh();
        onCreated(result.id);
      }
      close();
    },
  });

  return (
    <>
      {product ? (
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("common.edit")}
          onClick={() => setOpen(true)}
        >
          <Pencil />
        </Button>
      ) : (
        <Button onClick={() => setOpen(true)}>
          <Plus />
          {label ?? t("products.add")}
        </Button>
      )}

      <Modal
        open={open}
        onClose={close}
        title={product ? t("products.edit") : t("products.add")}
        size="lg"
      >
        <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
          {product && <input type="hidden" name="id" value={product.id} />}
          <ProductPhotos
            productId={product?.id ?? null}
            photos={photos}
            queued={queued}
            onQueue={setQueued}
          />
          <Field
            label={t("common.name")}
            htmlFor="name"
            error={errors.name}
            required
            className="sm:col-span-2"
          >
            <Input id="name" name="name" defaultValue={product?.name ?? defaults?.name} required autoFocus />
          </Field>
          <TmtPicker
            initial={tmt ?? (product?.tpuId ? unknownTmt(product.tpuId) : null)}
            error={errors.tpuId}
          />
          <Field
            label={t("products.genericName")}
            htmlFor="genericName"
            error={errors.genericName}
          >
            <Input
              id="genericName"
              name="genericName"
              defaultValue={product?.genericName ?? ""}
            />
          </Field>
          <Field label={t("products.category")} htmlFor="categoryId" error={errors.categoryId}>
            <Select
              id="categoryId"
              name="categoryId"
              defaultValue={product?.categoryId ?? ""}
            >
              <option value="">{t("products.noCategory")}</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={t("products.dosageForm")}
            htmlFor="dosageForm"
            error={errors.dosageForm}
          >
            <Input
              id="dosageForm"
              name="dosageForm"
              defaultValue={product?.dosageForm ?? ""}
              placeholder={t("products.dosageFormPlaceholder")}
            />
          </Field>
          <Field label={t("products.strength")} htmlFor="strength" error={errors.strength}>
            <Input
              id="strength"
              name="strength"
              defaultValue={product?.strength ?? ""}
              placeholder={t("products.strengthPlaceholder")}
            />
          </Field>
          <Field
            label={t("products.manufacturer")}
            htmlFor="manufacturer"
            error={errors.manufacturer}
          >
            <Input
              id="manufacturer"
              name="manufacturer"
              defaultValue={product?.manufacturer ?? ""}
            />
          </Field>
          <Field label={t("products.barcode")} htmlFor="barcode" error={errors.barcode}>
            <Input id="barcode" name="barcode" defaultValue={product?.barcode ?? defaults?.barcode ?? ""} />
          </Field>
          <PriceFields product={product} errors={errors} locked={Boolean(product) && !canEditPrices} />
          <Field
            label={t("products.costPriceWithCurrency", { currency })}
            htmlFor="costPrice"
            error={errors.costPrice}
            hint={t("products.costPriceHint")}
          >
            <Input
              id="costPrice"
              name="costPrice"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              defaultValue={product?.costPrice}
            />
          </Field>
          <Field
            label={t("products.unit")}
            htmlFor="unit"
            error={errors.unit}
            hint={t("products.unitHint")}
          >
            <Input id="unit" name="unit" defaultValue={product?.unit ?? "pcs"} />
          </Field>
          <Field label={t("products.packSize")} htmlFor="packSize" error={errors.packSize} hint={t("products.packSizeHint")}>
            <Input id="packSize" name="packSize" maxLength={50} placeholder="10's" defaultValue={product?.packSize ?? ""} />
          </Field>
          <Field
            label={t("products.piecesPerUnit")}
            htmlFor="piecesPerUnit"
            error={errors.piecesPerUnit}
            hint={t("products.piecesPerUnitHint")}
          >
            <Input
              id="piecesPerUnit"
              name="piecesPerUnit"
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              placeholder="1"
              defaultValue={product?.piecesPerUnit ?? ""}
            />
          </Field>
          <Field
            label={t("products.packVolumeMl")}
            htmlFor="packVolumeMl"
            error={errors.packVolumeMl}
            hint={t("products.packVolumeMlHint")}
          >
            <Input
              id="packVolumeMl"
              name="packVolumeMl"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              defaultValue={product?.packVolumeMl ?? ""}
            />
          </Field>
          <Field
            label={t("products.reorderLevel")}
            htmlFor="reorderLevel"
            error={errors.reorderLevel}
            hint={t("products.reorderLevelHint")}
          >
            <Input
              id="reorderLevel"
              name="reorderLevel"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              defaultValue={product?.reorderLevel ?? 10}
            />
          </Field>
          <LegalClassFields info={product ? legal : null} canEdit={canEditClass} today={today} errors={errors} />
          <label className="flex items-center gap-2 text-sm font-medium sm:col-span-2">
            <input
              type="checkbox"
              name="requiresPrescription"
              defaultChecked={product?.requiresPrescription}
              className="size-4 accent-primary"
            />
            {t("products.requiresPrescription")}
          </label>

          {!product && (
            <fieldset className="rounded-lg border border-border p-4 sm:col-span-2">
              <legend className="px-1 text-sm font-medium">
                {t("products.openingStock")}
              </legend>
              <p className="mb-4 text-xs text-muted-foreground">
                {t("products.openingStockHint", { branch: branch.name })}
              </p>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field
                  label={t("products.openingQuantity")}
                  htmlFor="openingQuantity"
                  error={errors.openingQuantity}
                >
                  <Input
                    id="openingQuantity"
                    name="openingQuantity"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                  />
                </Field>
                <Field
                  label={t("products.batchNumber")}
                  htmlFor="openingBatchNumber"
                  error={errors.openingBatchNumber}
                >
                  <Input id="openingBatchNumber" name="openingBatchNumber" />
                </Field>
                <Field
                  label={t("products.expiryDate")}
                  htmlFor="openingExpiryDate"
                  error={errors.openingExpiryDate}
                >
                  <Input id="openingExpiryDate" name="openingExpiryDate" type="date" />
                </Field>
              </div>
            </fieldset>
          )}

          <div className="sm:col-span-2">
            <ModalFooter>
              <Button variant="outline" onClick={close} disabled={pending || uploading}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={pending || uploading}>
                {uploading ? t("products.uploading") : pending ? t("common.saving") : t("common.save")}
              </Button>
            </ModalFooter>
          </div>
        </form>
      </Modal>
    </>
  );
}
