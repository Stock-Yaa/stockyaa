"use client";

import { Printer, Tags, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { useFormat, usePharmacy } from "@/components/pharmacy-context";
import { ShelfTag, TAG_CSS, TagSheets, TagStickers, loadTagFonts, type TagContent } from "@/components/shelf-tag";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardContent } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/form";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { EmptyState, Toolbar } from "@/components/ui/page";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { useT } from "@/i18n/client";
import type { MessageKey } from "@/i18n/messages";
import { TAG_LISTS, sheetLayout, tagDate, tagPrice, tagStatus, type TagList, type TagSize } from "@/lib/shelf-tags";
import { cn } from "@/lib/utils";
import { useTickedProducts } from "../selection";
import { checkTags, markTagsPrinted } from "./actions";

export type TagProduct = {
  id: string;
  name: string;
  unit: string;
  barcode: string | null;
  price: number;
  categoryId: string | null;
  inStock: boolean;
  /** The price on the last tag printed in this branch; null = none yet. */
  printedPrice: number | null;
  printedAt: Date | null;
};

type PrinterKind = "a4" | "sticker";
/** Tags sent to the printer, as they were then; `printed` once the print window has closed. */
type Job = { products: TagProduct[]; printer: PrinterKind; printed: boolean };

const LIST_LABEL: Record<TagList, MessageKey> = {
  ticked: "shelfTags.listTicked",
  changed: "shelfTags.listChanged",
  never: "shelfTags.listNever",
  all: "shelfTags.listAll",
};
const EMPTY: Record<TagList, { title: MessageKey; hint: MessageKey }> = {
  ticked: { title: "shelfTags.emptyTicked", hint: "shelfTags.emptyTickedHint" },
  changed: { title: "shelfTags.emptyChanged", hint: "shelfTags.emptyChangedHint" },
  never: { title: "shelfTags.emptyNever", hint: "shelfTags.emptyNeverHint" },
  all: { title: "common.noResults", hint: "common.noResultsHint" },
};

/** Category filter value for products without one. */
const UNCATEGORISED = "none";
const ROWS_SHOWN = 100;

/** Choosing the tags (a list, filters, ticks), printing them, and recording that they came out. */
export function TagsWorkspace({
  products,
  categories,
  unitLines,
  size,
  today,
  initialList,
  scaleLines,
  canChangeSize,
}: {
  products: TagProduct[];
  categories: { id: string; name: string }[];
  /** Saved unit -> "ต่อขวด", "per bottle". */
  unitLines: Record<string, string[]>;
  size: TagSize;
  /** Print date, YYYY-MM-DD. */
  today: string;
  initialList: TagList;
  scaleLines: string[];
  canChangeSize: boolean;
}) {
  const t = useT();
  const f = useFormat();
  const router = useRouter();
  const { currency, branch } = usePharmacy();
  const { ticked, tick } = useTickedProducts();
  const [list, setList] = useState<TagList>(initialList);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [inStockOnly, setInStockOnly] = useState(false);
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [shown, setShown] = useState(ROWS_SHOWN);
  const [printer, setPrinter] = useState<PrinterKind>("a4");
  const [job, setJob] = useState<Job | null>(null);
  const [pending, startTransition] = useTransition();
  const layout = sheetLayout(size);

  // The filters apply to every list, so the number on a tab is what it holds.
  const lists = useMemo(() => {
    const term = query.trim().toLowerCase();
    const matching = products.filter(
      (p) =>
        (!term || p.name.toLowerCase().includes(term) || (p.barcode?.includes(term) ?? false)) &&
        (!category || (category === UNCATEGORISED ? p.categoryId === null : p.categoryId === category)) &&
        (!inStockOnly || p.inStock),
    );
    const byStatus = (wanted: string) => matching.filter((p) => tagStatus(p.price, p.printedPrice) === wanted);
    return {
      ticked: matching.filter((p) => ticked.has(p.id)),
      changed: byStatus("changed"),
      never: byStatus("never"),
      all: matching,
      noPrice: byStatus("noPrice"),
    };
  }, [products, query, category, inStockOnly, ticked]);

  const noPrice = list === "ticked" ? lists.noPrice.filter((p) => ticked.has(p.id)) : lists.noPrice;
  const rows = lists[list].filter((p) => p.price > 0);
  const toPrint = rows.filter((p) => !left.has(p.id));
  const pages = Math.ceil(toPrint.length / layout.perPage);

  const content = (p: TagProduct): TagContent & { id: string } => ({
    id: p.id,
    name: p.name,
    price: tagPrice(p.price, currency),
    unitLines: unitLines[p.unit] ?? [],
    barcode: p.barcode,
    date: tagDate(today),
  });

  function showList(next: TagList) {
    setList(next);
    setLeft(new Set());
    setShown(ROWS_SHOWN);
  }

  function setTicks(ids: string[], on: boolean) {
    const next = new Set(left);
    for (const id of ids) {
      if (on) next.delete(id);
      else next.add(id);
    }
    setLeft(next);
  }

  const printedItems = (items: TagProduct[]) => items.map(({ id, price }) => ({ id, price }));

  function print() {
    startTransition(async () => {
      const result = await checkTags(branch.id, today, printedItems(toPrint));
      if (result.ok) {
        setJob({ products: toPrint, printer, printed: false });
        return;
      }
      if (result.message) toast.error(result.message);
      if (result.stale) router.refresh();
    });
  }

  // The tags are on the page once `job` is set; then the browser can print them.
  useEffect(() => {
    if (!job || job.printed) return;
    let cancelled = false;
    const onDone = () => setJob({ ...job, printed: true });
    window.addEventListener("afterprint", onDone);
    void loadTagFonts().then(() => {
      if (!cancelled) window.print();
    });
    return () => {
      cancelled = true;
      window.removeEventListener("afterprint", onDone);
    };
  }, [job]);

  function keepInList() {
    setJob(null);
    toast.info(t("shelfTags.notMarked"));
  }

  function markPrinted(printed: TagProduct[]) {
    startTransition(async () => {
      const result = await markTagsPrinted(branch.id, printedItems(printed));
      if (!result.ok) {
        if (result.message) toast.error(result.message);
        return;
      }
      if (result.message) toast.success(result.message);
      tick(printed.map((p) => p.id), false);
      setJob(null);
    });
  }

  const allTicked = rows.length > 0 && toPrint.length === rows.length;

  return (
    <>
      <style>{TAG_CSS}</style>
      <div className="print:hidden">
        <div role="tablist" className="mb-4 flex flex-wrap gap-2">
          {TAG_LISTS.map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={list === key}
              onClick={() => showList(key)}
              className={cn(
                "inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors",
                list === key
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card text-foreground hover:bg-muted",
              )}
            >
              {t(LIST_LABEL[key])}
              <span className="tabular-nums opacity-75">{f.number(lists[key].filter((p) => p.price > 0).length)}</span>
            </button>
          ))}
        </div>

        <Toolbar>
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("common.searchPlaceholder")}
            aria-label={t("common.searchPlaceholder")}
            className="sm:w-72"
          />
          <Select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-label={t("products.filterCategory")}
            className="w-auto"
          >
            <option value="">{t("products.allCategories")}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            <option value={UNCATEGORISED}>{t("products.uncategorised")}</option>
          </Select>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={inStockOnly}
              onChange={(e) => setInStockOnly(e.target.checked)}
              className="size-4 accent-primary"
            />
            {t("shelfTags.inStockOnly")}
          </label>
        </Toolbar>

        {noPrice.length > 0 && (
          <div role="status" className="mb-4 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">
            <p className="flex items-center gap-2 font-medium">
              <TriangleAlert className="size-4 shrink-0 text-warning" />
              {t("shelfTags.noPriceTitle", { count: noPrice.length })}
            </p>
            <p className="mt-1 text-muted-foreground">{t("shelfTags.noPriceHint")}</p>
            <ul className="mt-2 flex max-h-40 flex-wrap gap-x-4 gap-y-1 overflow-y-auto">
              {noPrice.map((p) => (
                <li key={p.id}>
                  <Link href={`/products?q=${encodeURIComponent(p.name)}`} className="underline underline-offset-2">
                    {p.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="grid items-start gap-6 lg:grid-cols-[1fr_20rem]">
          <div className="min-w-0">
            {rows.length === 0 ? (
              <EmptyState icon={Tags} title={t(EMPTY[list].title)} hint={t(EMPTY[list].hint)} />
            ) : (
              <>
                <Table>
                  <THead>
                    <tr>
                      <TH className="w-10">
                        <input
                          type="checkbox"
                          aria-label={t("shelfTags.tickAll")}
                          checked={allTicked}
                          onChange={(e) => setTicks(rows.map((p) => p.id), e.target.checked)}
                          className="size-4 accent-primary"
                        />
                      </TH>
                      <TH>{t("products.product")}</TH>
                      <TH className="text-right">{t("products.salePrice")}</TH>
                      <TH>{t("shelfTags.lastTag")}</TH>
                    </tr>
                  </THead>
                  <TBody>
                    {rows.slice(0, shown).map((p) => {
                      const changed = tagStatus(p.price, p.printedPrice) === "changed";
                      return (
                        <TR key={p.id}>
                          <TD>
                            <input
                              type="checkbox"
                              aria-label={t("shelfTags.tick", { name: p.name })}
                              checked={!left.has(p.id)}
                              onChange={(e) => setTicks([p.id], e.target.checked)}
                              className="size-4 accent-primary"
                            />
                          </TD>
                          <TD>
                            <span className="font-medium">{p.name}</span>
                            <p className="text-xs text-muted-foreground">
                              {[p.unit, p.barcode].filter(Boolean).join(" · ")}
                            </p>
                          </TD>
                          <TD className="text-right tabular-nums">{f.money(p.price)}</TD>
                          <TD className="whitespace-nowrap">
                            {p.printedPrice === null ? (
                              <span className="text-muted-foreground">{t("shelfTags.lastTagNever")}</span>
                            ) : (
                              <span className="inline-flex items-center gap-2">
                                {changed ? (
                                  <Badge tone="warning">{f.money(p.printedPrice)}</Badge>
                                ) : (
                                  <span className="tabular-nums">{f.money(p.printedPrice)}</span>
                                )}
                                <span className="text-xs text-muted-foreground">{f.date(p.printedAt)}</span>
                              </span>
                            )}
                          </TD>
                        </TR>
                      );
                    })}
                  </TBody>
                </Table>
                {rows.length > shown && (
                  <div className="mt-3 text-center">
                    <Button variant="outline" onClick={() => setShown(shown + 500)}>
                      {t("shelfTags.showMore", { count: f.number(rows.length - shown) })}
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>

          <Card className="lg:sticky lg:top-20">
            <CardContent className="grid gap-4">
              <fieldset className="grid gap-2 text-sm">
                <legend className="mb-2 font-medium">{t("shelfTags.printOn")}</legend>
                {(["a4", "sticker"] as const).map((kind) => (
                  <label key={kind} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="printer"
                      checked={printer === kind}
                      onChange={() => setPrinter(kind)}
                      className="size-4 accent-primary"
                    />
                    {kind === "a4" ? t("shelfTags.onA4", { count: layout.perPage }) : t("shelfTags.onSticker")}
                  </label>
                ))}
              </fieldset>
              <p className="text-xs text-muted-foreground">
                {t("shelfTags.size", { width: size.widthMm, height: size.heightMm })}
                {canChangeSize && (
                  <>
                    {" · "}
                    <Link href="/settings#shelf-tags" className="underline underline-offset-2">
                      {t("shelfTags.changeSize")}
                    </Link>
                  </>
                )}
              </p>
              {toPrint.length > 0 && (
                <div className="grid gap-1.5 overflow-x-auto p-px">
                  <p className="text-xs font-medium text-muted-foreground">{t("shelfTags.preview")}</p>
                  <ShelfTag tag={content(toPrint[0])} size={size} printer={printer} cut />
                </div>
              )}
              <p className="text-sm font-medium" aria-live="polite">
                {toPrint.length === 0
                  ? t("shelfTags.nothing")
                  : printer === "a4"
                    ? t("shelfTags.summaryA4", { count: f.number(toPrint.length), pages: f.number(pages) })
                    : t("shelfTags.summarySticker", { count: f.number(toPrint.length) })}
              </p>
              <Button onClick={print} disabled={toPrint.length === 0 || pending || job !== null}>
                <Printer />
                {job || pending ? t("shelfTags.preparing") : t("shelfTags.print")}
              </Button>
              <p className="text-xs text-muted-foreground">{t("shelfTags.scaleHint")}</p>
            </CardContent>
          </Card>
        </div>
      </div>

      {job && (
        <>
          <style>{`@page { size: ${
            job.printer === "a4" ? "A4 portrait" : `${size.widthMm}mm ${size.heightMm}mm`
          }; margin: 0; } @media print { [data-sonner-toaster] { display: none !important; } }`}</style>
          <div className="hidden print:block">
            {job.printer === "a4" ? (
              <TagSheets
                tags={job.products.map(content)}
                size={size}
                scaleLines={scaleLines}
                ruler={t("shelfTags.sheetRuler")}
              />
            ) : (
              <TagStickers tags={job.products.map(content)} size={size} />
            )}
          </div>
          <Modal
            open={job.printed}
            onClose={keepInList}
            title={t("shelfTags.confirmTitle", { count: job.products.length })}
            size="sm"
          >
            <p className="text-sm text-muted-foreground">{t("shelfTags.confirmBody", { branch: branch.name })}</p>
            <ModalFooter>
              <Button variant="outline" onClick={keepInList} disabled={pending}>
                {t("shelfTags.confirmNo")}
              </Button>
              <Button onClick={() => markPrinted(job.products)} disabled={pending}>
                {t("shelfTags.confirmYes")}
              </Button>
            </ModalFooter>
          </Modal>
        </>
      )}
    </>
  );
}
