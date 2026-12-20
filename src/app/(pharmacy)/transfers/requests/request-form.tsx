"use client";

import { Inbox } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useFormat } from "@/components/pharmacy-context";
import { Button, buttonClass } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Select, Textarea } from "@/components/ui/form";
import { useFormAction } from "@/components/ui/use-form-action";
import { useT } from "@/i18n/client";
import { StockLines, useStockLines } from "../stock-lines";
import { createRequest } from "./actions";

type BranchOption = { id: string; name: string };
type ProductOption = {
  id: string;
  label: string;
  unit: string;
  /** Sellable units by branch id; branches without any are absent. */
  stock: Record<string, number>;
};

/** Ask another branch for stock: which branch, the products and a note. */
export function RequestForm({
  branches,
  products,
  initialBranchId,
  initialProductId,
}: {
  /** The other active branches. */
  branches: BranchOption[];
  products: ProductOption[];
  initialBranchId: string;
  initialProductId: string;
}) {
  const t = useT();
  const f = useFormat();
  const [fromBranchId, setFromBranchId] = useState(initialBranchId);
  const lines = useStockLines(initialProductId);
  const { onSubmit, pending, errors } = useFormAction(createRequest);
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
          <CardTitle>{t("stockRequests.details")}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t("stockRequests.askBranch")}
            htmlFor="fromBranchId"
            error={errors.fromBranchId}
            required
          >
            <Select
              id="fromBranchId"
              name="fromBranchId"
              value={fromBranchId}
              onChange={(e) => setFromBranchId(e.target.value)}
              required
            >
              <option value="" disabled>
                {t("transfers.selectBranch")}
              </option>
              {branches.map((b) => (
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
          <p className="text-sm text-muted-foreground">{t("stockRequests.itemsHint")}</p>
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
              label: fromBranchId
                ? `${p.label} (${t("transfers.available", { count: f.number(p.stock[fromBranchId] ?? 0) })})`
                : p.label,
            }))}
            hint={(productId) => productById.get(productId)?.unit}
          />
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Link href="/transfers/requests" className={buttonClass({ variant: "outline" })}>
          {t("common.cancel")}
        </Link>
        <Button type="submit" disabled={pending}>
          <Inbox />
          {pending ? t("common.saving") : t("stockRequests.submit")}
        </Button>
      </div>
    </form>
  );
}
