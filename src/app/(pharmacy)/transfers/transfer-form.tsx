"use client";

import { Send } from "lucide-react";
import Link from "next/link";
import { useFormat } from "@/components/pharmacy-context";
import { Button, buttonClass } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Select, Textarea } from "@/components/ui/form";
import { useFormAction } from "@/components/ui/use-form-action";
import { useT } from "@/i18n/client";
import { createTransfer } from "./actions";
import { StockLines, useStockLines } from "./stock-lines";

type BranchOption = { id: string; name: string };
type ProductOption = { id: string; label: string; unit: string; available: number };

/** New transfer form: destination, line items and notes. */
export function TransferForm({
  destinations,
  products,
}: {
  destinations: BranchOption[];
  /** Products with sellable stock in the sending branch. */
  products: ProductOption[];
}) {
  const t = useT();
  const f = useFormat();
  const lines = useStockLines();
  const { onSubmit, pending, errors } = useFormAction(createTransfer);
  const productById = new Map(products.map((p) => [p.id, p]));

  return (
    <form
      onSubmit={(event) => {
        lines.markSubmitted();
        onSubmit(event);
      }}
      className="space-y-6"
    >
      <Card>
        <CardHeader>
          <CardTitle>{t("transfers.details")}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t("transfers.toBranch")}
            htmlFor="toBranchId"
            error={errors.toBranchId}
            required
          >
            <Select
              id="toBranchId"
              name="toBranchId"
              defaultValue={destinations.length === 1 ? destinations[0].id : ""}
              required
            >
              <option value="" disabled>
                {t("transfers.selectBranch")}
              </option>
              {destinations.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("common.notes")} htmlFor="notes" error={errors.notes}>
            <Textarea id="notes" name="notes" rows={1} />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("transfers.items")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">{t("transfers.fefoHint")}</p>
          {errors.items && (
            <p role="alert" className="text-sm text-destructive">
              {errors.items}
            </p>
          )}

          <StockLines
            lines={lines}
            errors={errors}
            options={products.map((p) => ({
              id: p.id,
              label: `${p.label} (${t("transfers.available", { count: f.number(p.available) })})`,
            }))}
            max={(productId) => productById.get(productId)?.available}
            hint={(productId) => productById.get(productId)?.unit}
          />
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Link href="/transfers" className={buttonClass({ variant: "outline" })}>
          {t("common.cancel")}
        </Link>
        <Button type="submit" disabled={pending}>
          <Send />
          {pending ? t("common.saving") : t("transfers.send")}
        </Button>
      </div>
    </form>
  );
}
