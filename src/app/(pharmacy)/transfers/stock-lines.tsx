"use client";

import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { useT } from "@/i18n/client";

/** One row of the form. Inputs are kept as typed; the server parses them. */
type Line = {
  /** Stable React key; never sent to the server. */
  key: number;
  productId: string;
  quantity: string;
};

/** The product lines of a transfer or request form. */
export function useStockLines(firstProductId = "") {
  const [lines, setLines] = useState<Line[]>([{ key: 0, productId: firstProductId, quantity: "" }]);
  // Line keys in the order they were last submitted: the server reports item
  // errors by position ("items.2.quantity"), and rows may move afterwards.
  const [submittedKeys, setSubmittedKeys] = useState<number[]>([]);

  return {
    lines,
    submittedKeys,
    update: (key: number, patch: Partial<Line>) =>
      setLines((current) =>
        current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
      ),
    add: () =>
      setLines((current) => [
        ...current,
        { key: Math.max(...current.map((line) => line.key)) + 1, productId: "", quantity: "" },
      ]),
    remove: (key: number) => setLines((current) => current.filter((line) => line.key !== key)),
    /** Call when the form is submitted. */
    markSubmitted: () => setSubmittedKeys(lines.map((line) => line.key)),
  };
}

/** Product and quantity rows, submitted as JSON in the hidden field `items`. */
export function StockLines({
  lines: { lines, submittedKeys, update, add, remove },
  errors,
  options,
  max,
  hint,
}: {
  lines: ReturnType<typeof useStockLines>;
  errors: Record<string, string>;
  options: { id: string; label: string }[];
  /** Largest quantity of a product that can be entered, if limited. */
  max?: (productId: string) => number | undefined;
  /** Shown under the quantity of a product. */
  hint?: (productId: string) => string | undefined;
}) {
  const t = useT();

  function lineError(line: Line, field: "productId" | "quantity"): string | undefined {
    const index = submittedKeys.indexOf(line.key);
    return index === -1 ? undefined : errors[`items.${index}.${field}`];
  }

  return (
    <>
      <input
        type="hidden"
        name="items"
        value={JSON.stringify(
          lines.map((line) => ({ productId: line.productId, quantity: line.quantity })),
        )}
      />
      {lines.map((line) => (
        <div
          key={line.key}
          className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-[minmax(0,1fr)_8rem_auto]"
        >
          <Field
            label={t("transfers.product")}
            htmlFor={`product-${line.key}`}
            error={lineError(line, "productId")}
            required
          >
            <Select
              id={`product-${line.key}`}
              value={line.productId}
              onChange={(e) => update(line.key, { productId: e.target.value })}
              required
            >
              <option value="" disabled>
                {t("transfers.selectProduct")}
              </option>
              {options.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={t("common.quantity")}
            htmlFor={`quantity-${line.key}`}
            error={lineError(line, "quantity")}
            hint={hint?.(line.productId)}
            required
          >
            <Input
              id={`quantity-${line.key}`}
              type="number"
              inputMode="numeric"
              min={1}
              max={max?.(line.productId)}
              step={1}
              value={line.quantity}
              onChange={(e) => update(line.key, { quantity: e.target.value })}
              required
            />
          </Field>
          <div className="flex items-end pb-0.5">
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("transfers.removeItem")}
              title={t("transfers.removeItem")}
              onClick={() => remove(line.key)}
              disabled={lines.length === 1}
            >
              <Trash2 />
            </Button>
          </div>
        </div>
      ))}

      <Button variant="outline" onClick={add}>
        <Plus />
        {t("transfers.addItem")}
      </Button>
    </>
  );
}
