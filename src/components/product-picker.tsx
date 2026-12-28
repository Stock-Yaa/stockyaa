"use client";

import { ChevronsUpDown, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/form";

export type PickerProduct = { id: string; label: string; barcode: string | null };

const MAX_RESULTS = 30;

/**
 * Searchable product choice for long lists, by name or barcode. `suggested`
 * products are listed first while nothing is typed.
 */
export function ProductPicker({
  id,
  products,
  value,
  onChange,
  suggested = [],
  invalid = false,
  footer,
}: {
  id: string;
  products: PickerProduct[];
  value: string;
  onChange: (productId: string) => void;
  suggested?: string[];
  invalid?: boolean;
  /** Shown under the results, e.g. a button to add a product; `close` closes the list. */
  footer?: (close: () => void) => React.ReactNode;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const wrapper = useRef<HTMLDivElement>(null);
  const selected = products.find((p) => p.id === value);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      // A dialog opened from the footer sits outside the wrapper.
      if (!wrapper.current?.contains(target) && !(target as Element).closest?.("[role=dialog]")) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  let results: PickerProduct[] = [];
  if (open) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    results =
      words.length === 0
        ? suggested.flatMap((s) => products.find((p) => p.id === s) ?? [])
        : products
            .filter((p) => p.barcode === query.trim() || words.every((w) => p.label.toLowerCase().includes(w)))
            .slice(0, MAX_RESULTS);
  }

  function choose(productId: string) {
    onChange(productId);
    setOpen(false);
    setQuery("");
  }

  return (
    <div ref={wrapper} className="relative" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
      <button
        id={id}
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={cn(
          "flex min-h-10 w-full items-center justify-between gap-2 rounded-lg border border-input bg-card px-3 py-2 text-left text-sm",
          "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          invalid && "border-destructive",
          !selected && "text-muted-foreground",
        )}
      >
        <span className="min-w-0 break-words">{selected?.label ?? t("purchases.selectProduct")}</span>
        <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
      </button>
      {open && (
        <div className="absolute z-20 mt-1 w-full min-w-64 rounded-lg border border-border bg-card p-2 shadow-lg">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              autoFocus
              autoComplete="off"
              value={query}
              aria-label={t("billScan.searchProduct")}
              placeholder={t("billScan.searchProduct")}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                // Enter would submit the form around it.
                e.preventDefault();
                if (results.length === 1) choose(results[0].id);
              }}
              className="pl-9"
            />
          </div>
          <ul className="mt-1 max-h-64 overflow-y-auto">
            {results.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => choose(p.id)}
                  className={cn(
                    "w-full rounded-md px-3 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none",
                    p.id === value && "bg-accent text-accent-foreground",
                  )}
                >
                  {p.label}
                </button>
              </li>
            ))}
            {results.length === 0 && (
              <li className="px-3 py-2 text-sm text-muted-foreground">
                {query.trim() ? t("common.noResults") : t("billScan.typeToSearch")}
              </li>
            )}
          </ul>
          {footer && (
            <div className="mt-1 border-t border-border pt-2">{footer(() => setOpen(false))}</div>
          )}
        </div>
      )}
    </div>
  );
}
