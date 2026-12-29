"use client";

import { AlertTriangle, ArrowLeft, CheckCircle2, Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { useFormat } from "@/components/pharmacy-context";
import { ProductPicker } from "@/components/product-picker";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Field, Input, Select } from "@/components/ui/form";
import { useFormAction } from "@/components/ui/use-form-action";
import type { MessageKey } from "@/i18n/messages";
import { useT } from "@/i18n/client";
import { barcodeOf, itemKey } from "@/lib/bill-match";
import {
  billTotals,
  expiryProblem,
  invoiceKey,
  lineDoesNotAddUp,
  pageProblem,
  type BillPage,
} from "@/lib/bill-read";
import {
  billWarnings,
  billedTotal,
  chooseProduct,
  costsOf,
  itemsOf,
  lineProblems,
  matchInSteps,
  matchesOf,
  oddCost,
  rematchLine,
  unitsOf,
  type BillWarning,
  type Catalog,
  type LineProblem,
  type ReviewLine,
  type ReviewLot,
  type ReviewProduct,
} from "@/lib/bill-review";
import { ProductFormButton, type CategoryOption } from "../../products/product-form";
import { createPurchase } from "../actions";
import { rememberedItems } from "./actions";
import type { Review, SupplierOption } from "./bill-scan";
import { PackPhotoButton } from "./pack-photo-button";

// The most rows createPurchase takes; each lot is a row of its own.
const MAX_ITEMS = 200;

/** What is wrong, and what a person agrees to by saving it anyway. */
const WARNINGS: Record<BillWarning["kind"], { text: MessageKey; accept: MessageKey }> = {
  orderOnly: { text: "billScan.orderOnly", accept: "billScan.acceptOrderOnly" },
  missing: { text: "billScan.pageMissing", accept: "billScan.acceptMissing" },
  repeated: { text: "billScan.pageRepeated", accept: "billScan.acceptRepeated" },
  mixed: { text: "billScan.pageMixed", accept: "billScan.acceptMixed" },
  totalMismatch: { text: "billScan.totalMismatch", accept: "billScan.acceptTotal" },
  totalUnknown: { text: "billScan.totalUnknown", accept: "billScan.acceptTotal" },
  noInvoice: { text: "billScan.noInvoice", accept: "billScan.acceptNoInvoice" },
  noSupplier: { text: "billScan.noSupplierWarning", accept: "billScan.acceptNoSupplier" },
};
const PROBLEMS: Record<LineProblem, MessageKey> = {
  product: "billScan.problemProduct",
  confirm: "billScan.problemConfirm",
  units: "billScan.problemUnits",
  amount: "billScan.problemAmount",
  lotSum: "billScan.problemLotSum",
  lotDetails: "billScan.problemLotDetails",
  expired: "billScan.problemExpired",
};
const SOURCES: Record<ReviewLine["source"], { label: MessageKey; tone: "success" | "info" | "warning" | "danger" }> = {
  remembered: { label: "billScan.sourceRemembered", tone: "success" },
  chosen: { label: "billScan.sourceChosen", tone: "success" },
  likely: { label: "billScan.sourceLikely", tone: "info" },
  check: { label: "billScan.sourceCheck", tone: "warning" },
  none: { label: "billScan.sourceNone", tone: "danger" },
};

const numberOrNull = (value: string) =>
  value.trim() === "" || !Number.isFinite(Number(value)) ? null : Number(value);

/** The second step: every row of the bill next to the product it became. */
export function BillReview({
  review,
  suppliers,
  products,
  catalog,
  categories,
  vatRegistered,
  expirySoonDays,
  canEditClass,
  today,
  onBack,
}: {
  review: Review;
  suppliers: SupplierOption[];
  products: ReviewProduct[];
  catalog: Catalog;
  categories: CategoryOption[];
  vatRegistered: boolean;
  expirySoonDays: number;
  canEditClass: boolean;
  today: string;
  onBack: () => void;
}) {
  const t = useT();
  const f = useFormat();
  const { pages } = review;
  const named = pages.find((page) => page.supplier_name);

  const [lines, setLines] = useState(review.lines);
  const [supplierId, setSupplierId] = useState(review.supplierId);
  const [invoice, setInvoice] = useState(
    () => pages.find((page) => page.invoice_number)?.invoice_number?.trim().slice(0, 100) ?? "",
  );
  // The "to check" list: the rows that were open when it was asked for. A row
  // stays while someone works on it, or it would vanish under their typing.
  const [listed, setListed] = useState<number[] | null>(null);
  const [accepted, setAccepted] = useState<string[]>([]);
  // The bill a person said is another delivery; not valid for another number or supplier.
  const [newDelivery, setNewDelivery] = useState<string | null>(null);
  const [matching, setMatching] = useState(false);
  const supplierChange = useRef(0);
  // Which button was pressed last: receiving needs lot numbers, an order does not.
  const [tried, setTried] = useState<"order" | "receive" | null>(null);
  const receiveNow = useRef<HTMLInputElement>(null);
  const { onSubmit, pending, errors } = useFormAction(createPurchase);

  const { byId } = catalog;
  const options = products.map((p) => ({
    id: p.id,
    barcode: p.barcode,
    label: `${[p.name, p.name.includes(p.strength ?? "") ? null : p.strength].filter(Boolean).join(" ")} (${p.unit})`,
  }));

  // Totals follow the numbers as corrected on screen, not as first read.
  const summary = [...pages].reverse().find((page) => page.total !== null) ?? pages[pages.length - 1];
  const corrected: BillPage = {
    ...summary,
    other_charges: pages.reduce((sum, page) => sum + (page.other_charges ?? 0), 0),
    lines: lines.map((line) => ({
      ...line.read,
      quantity: numberOrNull(line.quantity),
      amount: numberOrNull(line.amount),
    })),
  };
  const totals = billTotals([corrected], vatRegistered);
  const warnings = billWarnings({
    totals,
    pageProblem: pageProblem(pages),
    orderOnly: pages.some((page) => page.is_order_only),
    invoice,
    supplierId,
  });
  const unanswered = warnings.filter((warning) => !accepted.includes(warning.id));
  const billId = `${supplierId} ${invoiceKey(invoice)}`;

  // A product just added is not in the list yet: treat it as a drug until it is.
  const problemsOf = (line: ReviewLine, receiving: boolean) =>
    lineProblems(line, byId.get(line.productId)?.isDrug ?? true, receiving, today);
  const freeRows = lines.filter((line) => line.read.gift).length;
  const open = lines.filter((line) => problemsOf(line, true).length > 0);
  const shown = listed ? lines.filter((line) => listed.includes(line.key) || open.includes(line)) : lines;
  const items = itemsOf(lines, totals.costRate);
  const costs = costsOf(lines, totals.costRate);
  const purchaseTotal = billedTotal(lines, totals.costRate);
  const blocking = tried ? lines.filter((line) => problemsOf(line, tried === "receive").length > 0) : [];
  const cannotSave = !tried
    ? null
    : blocking.length > 0
      ? t("billScan.cannotSave", { count: blocking.length })
      : unanswered.length > 0
        ? t("billScan.answerWarnings")
        : items.length === 0
          ? t("purchases.itemsRequired")
          : items.length > MAX_ITEMS
            ? t("billScan.tooManyItems", { count: items.length, max: MAX_ITEMS })
            : null;
  // Whatever the server refuses must be seen, also when no field here shows it.
  const otherErrors = new Set(
    Object.entries(errors).flatMap(([name, message]) =>
      ["supplierId", "supplierInvoice", "duplicate"].includes(name) || !message ? [] : [message],
    ),
  );

  const update = (key: number, change: (line: ReviewLine) => ReviewLine) =>
    setLines((current) => current.map((line) => (line.key === key ? change(line) : line)));

  /** Another supplier has its own names and codes, so rows are matched again. */
  async function changeSupplier(id: string) {
    setSupplierId(id);
    const change = ++supplierChange.current;
    setMatching(true);
    try {
      const read = lines.map((line) => line.read);
      const remembered =
        id && id !== "new" ? await rememberedItems({ supplierId: id, itemKeys: read.map(itemKey) }) : [];
      const matches = await matchInSteps(read, catalog, remembered);
      // Changed again in the meantime: the later choice counts.
      if (change !== supplierChange.current) return;
      setLines((current) => current.map((line, i) => rematchLine(line, matches[i])));
    } catch {
      if (change !== supplierChange.current) return;
      // Without the new supplier's matches the old ones must not stay.
      setSupplierId(supplierId);
      toast.error(t("billScan.unreachable"));
    } finally {
      if (change === supplierChange.current) setMatching(false);
    }
  }

  /** Enter in a field must not save the bill: that takes a press on a button. */
  function handleKeyDown(event: React.KeyboardEvent<HTMLFormElement>) {
    if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return;
    // Not for the "add product" dialog, a form of its own.
    if (event.target.form === event.currentTarget) event.preventDefault();
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    // The "add product" dialog is a form of its own; React passes its submit up here too.
    if (event.target !== event.currentTarget) return;
    const { nativeEvent } = event;
    const submitter = nativeEvent instanceof SubmitEvent ? nativeEvent.submitter : null;
    const receiving = submitter instanceof HTMLButtonElement && submitter.value === "receive";
    setTried(receiving ? "receive" : "order");
    const first = lines.find((line) => problemsOf(line, receiving).length > 0);
    if (first || unanswered.length > 0 || items.length === 0 || items.length > MAX_ITEMS) {
      event.preventDefault();
      setListed(null);
      const target = first ? `row-${first.key}` : unanswered.length > 0 ? "bill-warnings" : null;
      if (target) document.getElementById(target)?.scrollIntoView({ block: "center" });
      return;
    }
    if (receiveNow.current) receiveNow.current.value = String(receiving);
    onSubmit(event);
  }

  return (
    <form onSubmit={handleSubmit} onKeyDown={handleKeyDown} className="space-y-6 pb-4">
      <input type="hidden" name="fromBill" value="true" />
      <input type="hidden" name="items" value={JSON.stringify(items)} />
      <input type="hidden" name="itemMatches" value={JSON.stringify(matchesOf(lines))} />
      <input type="hidden" name="photos" value={JSON.stringify(review.photoIds)} />
      <input type="hidden" name="billTotal" value={purchaseTotal} />
      <input type="hidden" name="supplierId" value={supplierId === "new" ? "" : supplierId} />
      {supplierId === "new" && named?.supplier_name && (
        <>
          <input type="hidden" name="newSupplierName" value={named.supplier_name.trim().slice(0, 200)} />
          <input type="hidden" name="newSupplierTaxId" value={(named.supplier_tax_id ?? "").slice(0, 50)} />
        </>
      )}
      <input ref={receiveNow} type="hidden" name="receiveNow" defaultValue="false" />

      <Card>
        <CardHeader>
          <CardTitle>{t("billScan.bill")}</CardTitle>
          <ConfirmButton
            action={async () => ({ ok: true })}
            onSuccess={onBack}
            title={t("billScan.backTitle")}
            body={t("billScan.backBody")}
            confirmLabel={t("billScan.backConfirm")}
            variant="outline"
          >
            <ArrowLeft />
            {t("billScan.backToPhotos")}
          </ConfirmButton>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("purchases.supplier")} htmlFor="bill-supplier" error={errors.supplierId}>
              <Select id="bill-supplier" value={supplierId} onChange={(e) => void changeSupplier(e.target.value)}>
                <option value="">{t("purchases.noSupplier")}</option>
                {named?.supplier_name && (
                  <option value="new">{t("billScan.newSupplier", { name: named.supplier_name })}</option>
                )}
                {suppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label={t("purchases.supplierInvoice")}
              htmlFor="supplierInvoice"
              error={errors.supplierInvoice}
            >
              <Input
                id="supplierInvoice"
                name="supplierInvoice"
                maxLength={100}
                value={invoice}
                onChange={(e) => setInvoice(e.target.value)}
              />
            </Field>
          </div>

          {totals.status === "ok" && (
            <Notice ok>
              {t(totals.costRate === 1 ? "billScan.totalOk" : "billScan.totalSpread", {
                total: f.money(totals.printed ?? 0),
              })}
            </Notice>
          )}
          {warnings.length > 0 && (
            <div id="bill-warnings" className="space-y-3">
              {warnings.map(({ kind, id }) => (
                <Warning
                  key={kind}
                  text={t(WARNINGS[kind].text, {
                    lines: f.money(totals.lines),
                    total: f.money(totals.printed ?? 0),
                  })}
                  accept={t(WARNINGS[kind].accept)}
                  checked={accepted.includes(id)}
                  missing={tried !== null}
                  onChange={(checked) =>
                    setAccepted((current) => (checked ? [...current, id] : current.filter((other) => other !== id)))
                  }
                />
              ))}
            </div>
          )}
          {errors.duplicate && (
            <Warning
              text={errors.duplicate}
              accept={t("billScan.allowDuplicate")}
              checked={newDelivery === billId}
              missing={false}
              onChange={(checked) => setNewDelivery(checked ? billId : null)}
            />
          )}
          {newDelivery === billId && <input type="hidden" name="allowDuplicate" value="true" />}

          <div className="flex flex-wrap gap-2">
            {review.photoUrls.map((url, i) => (
              <a key={url} href={url} target="_blank" rel="noreferrer" title={t("billScan.page", { number: i + 1 })}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a local preview, not a served image */}
                <img
                  src={url}
                  alt={t("billScan.page", { number: i + 1 })}
                  className="h-20 w-16 rounded-md border border-border object-cover"
                />
              </a>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{t("billScan.items")}</h2>
        <div className="flex gap-1" role="group" aria-label={t("billScan.items")}>
          <Button size="sm" variant={listed ? "ghost" : "secondary"} aria-pressed={!listed} onClick={() => setListed(null)}>
            {t("billScan.showAll", { count: lines.length })}
          </Button>
          <Button
            size="sm"
            variant={listed ? "secondary" : "ghost"}
            aria-pressed={listed !== null}
            onClick={() => setListed(open.map((line) => line.key))}
          >
            {t("billScan.showOpen", { count: open.length })}
          </Button>
        </div>
      </div>

      {freeRows > 0 && (
        <p className="text-sm text-muted-foreground">{t("billScan.freeRowsJoined", { count: freeRows })}</p>
      )}

      {shown.length === 0 && <Notice ok>{t("billScan.allChecked")}</Notice>}
      <ol className="space-y-3">
        {shown.map((line) => (
          <ReviewRow
            key={line.key}
            line={line}
            product={byId.get(line.productId)}
            options={options}
            cost={costs.get(line.key) ?? null}
            problems={tried ? problemsOf(line, tried === "receive") : []}
            today={today}
            expirySoonDays={expirySoonDays}
            onChange={(change) => update(line.key, change)}
            onChoose={(id) => {
              const product = byId.get(id);
              if (product) update(line.key, (current) => chooseProduct(current, product));
            }}
            addProduct={(close) => (
              <ProductFormButton
                categories={categories}
                canEditClass={canEditClass}
                today={today}
                label={t("billScan.addProduct")}
                defaults={{ name: line.read.name, barcode: barcodeOf(line.read) }}
                onCreated={(created) => {
                  close();
                  update(line.key, (current) => ({
                    ...current,
                    source: "chosen",
                    productId: created,
                    factor: "1",
                    packSure: false,
                    confirmed: false,
                  }));
                }}
              />
            )}
          />
        ))}
      </ol>

      <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-lg">
        <div className="min-w-0 text-sm">
          <p>
            <span className="text-muted-foreground">{t("billScan.purchaseTotal")}</span>
            <span className="ml-2 text-lg font-semibold tabular-nums">{f.money(purchaseTotal)}</span>
          </p>
          {cannotSave ? (
            <p role="alert" className="text-destructive">
              {cannotSave}
            </p>
          ) : (
            <p className="max-w-md text-xs text-muted-foreground">{t("billScan.saveHint")}</p>
          )}
          {[...otherErrors].map((message) => (
            <p key={message} role="alert" className="text-destructive">
              {message}
            </p>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" value="order" variant="outline" disabled={pending || matching}>
            {t("purchases.saveOrder")}
          </Button>
          <Button type="submit" value="receive" disabled={pending || matching}>
            {t("purchases.saveAndReceive")}
          </Button>
        </div>
      </div>
    </form>
  );
}

function Notice({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  const Icon = ok ? CheckCircle2 : AlertTriangle;
  return (
    <p
      role="status"
      className={`flex items-start gap-2 rounded-lg px-3 py-2 text-sm ${ok ? "bg-success/15 text-success" : "bg-warning/15 text-warning"}`}
    >
      <Icon className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/** Something odd about the whole bill, which a person must answer before it is saved. */
function Warning({
  text,
  accept,
  checked,
  missing,
  onChange,
}: {
  text: string;
  accept: string;
  checked: boolean;
  /** Saving was tried without an answer. */
  missing: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="space-y-2">
      <Notice ok={false}>{text}</Notice>
      <label className={`flex w-fit items-center gap-2 text-sm ${missing && !checked ? "text-destructive" : ""}`}>
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="size-5 shrink-0 accent-primary"
        />
        {accept}
      </label>
    </div>
  );
}

function ReviewRow({
  line,
  product,
  options,
  cost,
  problems,
  today,
  expirySoonDays,
  onChange,
  onChoose,
  addProduct,
}: {
  line: ReviewLine;
  product: ReviewProduct | undefined;
  options: { id: string; label: string; barcode: string | null }[];
  /** Of one of our units; null while the row's numbers are incomplete. */
  cost: number | null;
  problems: LineProblem[];
  today: string;
  expirySoonDays: number;
  onChange: (change: (line: ReviewLine) => ReviewLine) => void;
  onChoose: (productId: string) => void;
  addProduct: (close: () => void) => React.ReactNode;
}) {
  const t = useT();
  const f = useFormat();
  const { read } = line;
  const id = `row-${line.key}`;
  const set = (change: Partial<ReviewLine>) => onChange((current) => ({ ...current, ...change }));
  const setLot = (key: number, change: Partial<ReviewLot>) =>
    onChange((current) => ({
      ...current,
      lots: current.lots.map((lot) => (lot.key === key ? { ...lot, ...change } : lot)),
    }));

  if (!line.included) {
    return (
      <li id={id} className="flex items-center justify-between gap-3 rounded-xl border border-dashed border-border p-3 text-sm text-muted-foreground">
        <span className="min-w-0 break-words">
          {read.name} · {t("billScan.skipped")}
        </span>
        <Button size="sm" variant="outline" onClick={() => set({ included: true })}>
          {t("billScan.include")}
        </Button>
      </li>
    );
  }

  const billUnit = read.unit?.trim() || t("billScan.unitFallback");
  const units = unitsOf(line);
  const received = units ? units.paid + units.free : null;
  const odd = product && cost !== null ? oddCost(cost, product.salePrice) : null;
  const source = SOURCES[line.source];
  const wrongSum = lineDoesNotAddUp({
    ...read,
    quantity: numberOrNull(line.quantity),
    amount: numberOrNull(line.amount),
  });

  return (
    <li id={id}>
      <Card className={problems.length > 0 ? "border-destructive" : undefined}>
        <CardContent className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">
                  {t("billScan.onBill")}
                  {read.code && ` · ${read.code}`}
                </p>
                <p className="font-medium break-words">{read.name}</p>
                {read.gift && (
                  <p className="text-sm text-muted-foreground">
                    {t("billScan.withFree", { quantity: f.number(read.gift.quantity), unit: billUnit })}
                  </p>
                )}
              </div>
              <Button
                size="sm"
                variant="ghost"
                className="text-muted-foreground"
                onClick={() => set({ included: false })}
              >
                <Trash2 />
                {t("billScan.skip")}
              </Button>
            </div>
            <div className="grid grid-cols-3 items-end gap-2">
              <Field label={`${t("billScan.quantity")} (${billUnit})`} htmlFor={`${id}-qty`}>
                <Input id={`${id}-qty`} type="number" inputMode="decimal" min={0} step="any" value={line.quantity} onChange={(e) => set({ quantity: e.target.value })} />
              </Field>
              <Field label={t("billScan.free")} htmlFor={`${id}-free`}>
                <Input id={`${id}-free`} type="number" inputMode="decimal" min={0} step="any" value={line.free} onChange={(e) => set({ free: e.target.value })} />
              </Field>
              <Field label={t("billScan.amount")} htmlFor={`${id}-amount`}>
                <Input id={`${id}-amount`} type="number" inputMode="decimal" min={0} step="0.01" value={line.amount} onChange={(e) => set({ amount: e.target.value })} />
              </Field>
            </div>
            {(read.unclear || wrongSum) && (
              <Hint>{t(wrongSum ? "billScan.doesNotAddUp" : "billScan.unclear")}</Hint>
            )}
          </div>

          <div className="space-y-3">
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label htmlFor={`${id}-product`} className="text-sm font-medium">
                  {t("billScan.product")}
                </label>
                <Badge tone={source.tone}>{t(source.label)}</Badge>
              </div>
              <ProductPicker
                id={`${id}-product`}
                products={options}
                value={line.productId}
                suggested={line.suggested}
                invalid={problems.includes("product")}
                onChange={onChoose}
                footer={addProduct}
              />
            </div>

            {line.productId && (
              <>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <label htmlFor={`${id}-factor`}>{t("billScan.packLabel", { unit: billUnit })}</label>
                  <Input
                    id={`${id}-factor`}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    step={1}
                    value={line.factor}
                    onChange={(e) => set({ factor: e.target.value })}
                    className="w-20"
                    aria-invalid={problems.includes("units")}
                  />
                  <span>{product?.unit}</span>
                </div>
                {received !== null && cost !== null && (
                  <p className="text-sm font-medium">
                    {t("billScan.receives", {
                      quantity: f.number(received),
                      unit: product?.unit ?? "",
                      cost: f.money(cost),
                    })}
                  </p>
                )}
                {units !== null && units.free > 0 && cost !== null && (
                  <p className="text-sm text-muted-foreground">
                    {cost > 0
                      ? t("billScan.freeShared", { free: f.number(units.free), unit: product?.unit ?? "" })
                      : t("billScan.freeAlone")}
                  </p>
                )}
                {odd && product && (
                  <Hint>
                    {t(odd === "high" ? "billScan.costHigh" : "billScan.costLow", { price: f.money(product.salePrice) })}
                  </Hint>
                )}
                {!line.packSure && !line.confirmed && <Hint>{t("billScan.packUnsure", { unit: billUnit })}</Hint>}

                {read.handwritten && !line.confirmed && <Hint>{t("billScan.handwritten")}</Hint>}
                {line.lots.map((lot, index) => {
                  const problem = lot.expiryDate ? expiryProblem(lot.expiryDate, today, expirySoonDays) : null;
                  return (
                    <div key={lot.key} role="group" aria-label={t("billScan.lot", { number: index + 1 })} className="space-y-2 border-t border-border pt-3">
                      <div className={`grid gap-2 ${line.lots.length > 1 ? "grid-cols-2 sm:grid-cols-[6rem_1fr_1fr]" : "grid-cols-2"}`}>
                        {line.lots.length > 1 && (
                          <Field label={t("billScan.lotQuantity")} htmlFor={`${id}-lot-${lot.key}-qty`} className="col-span-2 sm:col-span-1">
                            <Input id={`${id}-lot-${lot.key}-qty`} type="number" inputMode="numeric" min={1} step={1} value={lot.quantity} onChange={(e) => setLot(lot.key, { quantity: e.target.value })} />
                          </Field>
                        )}
                        <Field label={t("purchases.batchNumber")} htmlFor={`${id}-lot-${lot.key}-no`} required={product?.isDrug}>
                          <Input id={`${id}-lot-${lot.key}-no`} maxLength={100} value={lot.batchNumber} onChange={(e) => setLot(lot.key, { batchNumber: e.target.value })} />
                        </Field>
                        <Field
                          label={t("purchases.expiryDate")}
                          htmlFor={`${id}-lot-${lot.key}-exp`}
                          required={product?.isDrug}
                          hint={read.expiry && index === 0 ? t("billScan.expiryPrinted", { printed: read.expiry }) : undefined}
                        >
                          <Input id={`${id}-lot-${lot.key}-exp`} type="date" value={lot.expiryDate} onChange={(e) => setLot(lot.key, { expiryDate: e.target.value })} />
                        </Field>
                      </div>
                      {problem && (
                        <Hint>
                          {problem === "expired"
                            ? t("billScan.expired")
                            : problem === "soon"
                              ? t("billScan.expiresSoon", { days: expirySoonDays })
                              : t("billScan.expiryFar")}
                        </Hint>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <PackPhotoButton
                          onRead={({ batchNumber, expiryDate }) =>
                            onChange((current) => ({
                              ...current,
                              // Read by the AI just now, so nobody has compared it yet.
                              confirmed: false,
                              lots: current.lots.map((l) =>
                                l.key === lot.key
                                  ? {
                                      ...l,
                                      batchNumber: batchNumber ?? l.batchNumber,
                                      expiryDate: expiryDate ?? l.expiryDate,
                                    }
                                  : l,
                              ),
                            }))
                          }
                        />
                        {index === line.lots.length - 1 && (
                          <Button
                            variant="ghost"
                            onClick={() =>
                              onChange((current) => ({
                                ...current,
                                lots: [
                                  ...(current.lots.length === 1
                                    ? [{ ...current.lots[0], quantity: received === null ? "" : String(received) }]
                                    : current.lots),
                                  { key: Math.max(...current.lots.map((l) => l.key)) + 1, quantity: "", batchNumber: "", expiryDate: "" },
                                ],
                              }))
                            }
                          >
                            <Plus />
                            {t("billScan.splitLot")}
                          </Button>
                        )}
                        {line.lots.length > 1 && (
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={t("billScan.removeLot")}
                            title={t("billScan.removeLot")}
                            onClick={() => onChange((current) => ({ ...current, lots: current.lots.filter((l) => l.key !== lot.key) }))}
                          >
                            <Trash2 />
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
                {problems.includes("lotSum") && received !== null && (
                  <Hint>{t("billScan.lotSum", { quantity: f.number(received) })}</Hint>
                )}
                <label className="flex w-full items-center gap-2 border-t border-border pt-3 text-sm font-medium">
                  <input
                    type="checkbox"
                    checked={line.confirmed}
                    onChange={(e) => set({ confirmed: e.target.checked })}
                    className="size-5 shrink-0 accent-primary"
                  />
                  {t("billScan.confirm")}
                </label>
              </>
            )}
            {problems.length > 0 && (
              <p role="alert" className="text-sm text-destructive">
                {problems.map((problem) => t(PROBLEMS[problem])).join(" · ")}
              </p>
            )}
          </div>
        </CardContent>
      </Card>
    </li>
  );
}

function Hint({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-sm text-warning">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
