"use client";

import { Tags, X } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/card";
import { Button, buttonClass } from "@/components/ui/button";
import { useT } from "@/i18n/client";
import { useTickedProducts } from "./selection";

/** The tick box of a product row. */
export function TickProduct({ productId, label }: { productId: string; label: string }) {
  const { ticked, tick } = useTickedProducts();
  return (
    <input
      type="checkbox"
      checked={ticked.has(productId)}
      onChange={(event) => tick([productId], event.target.checked)}
      aria-label={label}
      className="size-4 accent-primary"
    />
  );
}

/** The header tick box: ticks or unticks the products on this page of the list. */
export function TickAll({ productIds }: { productIds: string[] }) {
  const t = useT();
  const { ticked, tick } = useTickedProducts();
  return (
    <input
      type="checkbox"
      checked={productIds.length > 0 && productIds.every((id) => ticked.has(id))}
      onChange={(event) => tick(productIds, event.target.checked)}
      aria-label={t("legalClass.selectAll")}
      className="size-4 accent-primary"
    />
  );
}

/** "N selected", on every page of the list together, and a button to clear them. */
export function TickCount() {
  const t = useT();
  const { ticked, clear } = useTickedProducts();
  if (ticked.size === 0) return null;
  return (
    <span className="inline-flex items-center gap-1 text-sm text-muted-foreground tabular-nums">
      {t("legalClass.selected", { count: ticked.size })}
      <Button variant="ghost" size="icon" className="size-7" onClick={clear} aria-label={t("products.clearTicks")}>
        <X />
      </Button>
    </span>
  );
}

/** To the shelf tags: of the ticked products, or the list of changed prices. */
export function ShelfTagsLink({ changed }: { changed: number }) {
  const t = useT();
  const { ticked } = useTickedProducts();
  const count = ticked.size;
  return (
    <Link
      href={count > 0 ? "/products/tags?list=ticked" : "/products/tags"}
      className={buttonClass({ variant: "outline" })}
    >
      <Tags />
      {count > 0 ? t("shelfTags.buttonTicked", { count }) : t("shelfTags.button")}
      {count === 0 && changed > 0 && <Badge tone="warning">{t("shelfTags.changedBadge", { count: changed })}</Badge>}
    </Link>
  );
}
