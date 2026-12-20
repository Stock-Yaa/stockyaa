"use client";

import {
  Banknote,
  CircleCheck,
  FileText,
  CreditCard,
  Inbox,
  Landmark,
  Minus,
  PackageSearch,
  Pill,
  Percent,
  Plus,
  Printer,
  ReceiptText,
  ScanBarcode,
  ShoppingBag,
  Trash2,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { useFormat, usePharmacy } from "@/components/pharmacy-context";
import { ProductThumb } from "@/components/product-thumb";
import { Button, buttonClass } from "@/components/ui/button";
import { Badge, Card } from "@/components/ui/card";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/form";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { EmptyState } from "@/components/ui/page";
import { useLocale, useT } from "@/i18n/client";
import type { MessageKey } from "@/i18n/messages";
import { priceFor } from "@/lib/pricing";
import type { StockElsewhere } from "@/lib/stock";
import { cn, round2 } from "@/lib/utils";
import { createPosCustomer, createSale, getDutyState, type DutyState } from "./actions";
import {
  TaxBuyerFields,
  buyerFrom,
  buyerPayload,
  buyerReady,
  type TaxBuyer,
} from "../sales/tax-buyer-fields";
import { CustomerPicker, type PosCustomer } from "./customer-picker";
import type { LegalClass, RegulatoryFlag } from "@/db/schema";
import {
  LEGAL_CLASS_LABEL,
  LEGAL_CLASS_SHORT,
  LEGAL_CLASS_TONE,
  PHARMACIST_CLASSES,
} from "@/lib/legal-class-labels";
import { computeSaleTotals, type PaymentMethod, type PrescriptionPayload, type SalePayload } from "./totals";
import {
  PrescriptionModal,
  RegisterSection,
  WaiverModal,
  emptyPrescription,
  prescriptionReady,
  type RxPharmacist,
  type Waiver,
} from "./register-fields";
import { needsBuyerName } from "@/lib/register-rules";
import {
  limitMessage,
  limitTotals,
  limitsBroken,
  minimumBuyerAge,
  type LimitForm,
  type LimitLine,
  type LimitRule,
} from "@/lib/sale-limits";
import { isDrugClass } from "@/lib/legal-class-labels";

export type PosProduct = {
  id: string;
  name: string;
  genericName: string | null;
  strength: string | null;
  barcode: string | null;
  unit: string;
  /** Regular price; member and staff prices are null when they follow it. */
  salePrice: number;
  memberPrice: number | null;
  staffPrice: number | null;
  memberDiscount: number | null;
  staffDiscount: number | null;
  requiresPrescription: boolean;
  /** Legal class in effect today; dangerous and specially controlled drugs get a badge. */
  legalClass: LegalClass;
  /** Sales go into the ข.ย.11 register (the buyer's name is needed). */
  ky11: boolean;
  /** Sale limit flags (tramadol, dextromethorphan, antihistamine liquids). */
  limitFlags: RegulatoryFlag[];
  /** Solid or liquid for the sale limits; null when the dosage form is not known. */
  limitForm: LimitForm;
  /** Tablets, capsules or bottles in one unit sold; null = 1. */
  piecesPerUnit: number | null;
  /** One bottle's size in ml. */
  packVolumeMl: number | null;
  categoryId: string | null;
  /** Sellable (unexpired) units on hand. */
  stock: number;
  /** Sold out here: the other branches that have some. */
  elsewhere: StockElsewhere[];
  /** The product's main photo, if it has one. */
  photoId: string | null;
  /** Expiry (YYYY-MM-DD) of the batch FEFO sells from next; null if it never expires. */
  nextExpiry: string | null;
  /** The next batch expires within the pharmacy's "expiring soon" window. */
  expiresSoon: boolean;
};

type PosCategory = { id: string; name: string };
type CartEntry = { productId: string; quantity: number };
type CartLine = { product: PosProduct; quantity: number; unitPrice: number; total: number };
/** A note under a cart line about the pharmacist rule. */
type DutyNote = { tone: "warning" | "danger"; text: string } | null;

// How often the till checks whether a pharmacist started or ended duty.
const DUTY_POLL_MS = 30_000;
type CompletedSale = {
  saleId: string;
  invoiceNumber: string;
  taxInvoiceNumber: string | null;
  total: number;
  changeDue: number;
};

const PAYMENT_OPTIONS: { value: PaymentMethod; label: MessageKey; icon: LucideIcon }[] = [
  { value: "cash", label: "sales.cash", icon: Banknote },
  { value: "card", label: "sales.card", icon: CreditCard },
  { value: "transfer", label: "sales.transfer", icon: Landmark },
];

const NOTES = [20, 50, 100, 500, 1000];

/** Amount typed into a money input; blank or invalid counts as zero. */
function parseAmount(value: string): number {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? round2(amount) : 0;
}

/** Likely cash amounts above `total`: the next multiple of each common note. */
function quickAmounts(total: number): number[] {
  if (total <= 0) return NOTES;
  const amounts = new Set<number>();
  for (const note of NOTES) {
    const amount = Math.ceil(total / note) * note;
    if (amount > total) amounts.add(amount);
  }
  return [...amounts].sort((a, b) => a - b).slice(0, 5);
}

/** The selling screen: cart and payment on the left, product search and tiles on the right. */
export function PosTerminal({
  products,
  customers,
  categories,
  cashShiftId,
  duty: dutyFromPage,
  rxPharmacists,
  limitRules,
}: {
  products: PosProduct[];
  customers: PosCustomer[];
  categories: PosCategory[];
  /** The open session of this till's drawer; cash cannot be taken without one. */
  cashShiftId: string | null;
  /** Pharmacists on duty and the branch's lock, as the page was rendered. */
  duty: DutyState;
  /** Pharmacists of the branch who may allow a sale without a prescription. */
  rxPharmacists: RxPharmacist[];
  /** The legal sale limits in force. */
  limitRules: LimitRule[];
}) {
  const t = useT();
  const locale = useLocale();
  const f = useFormat();
  const router = useRouter();
  const { vatRate, priceRules, branch } = usePharmacy();
  const searchRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState("");
  // Newer duty status from polling; the page's own wins when it is newer.
  const [polledDuty, setPolledDuty] = useState<DutyState | null>(null);
  const duty = polledDuty && polledDuty.checkedAt > dutyFromPage.checkedAt ? polledDuty : dutyFromPage;
  const covered = duty.pharmacists.length > 0;
  const [chosenPharmacist, setChosenPharmacist] = useState("");
  const [cart, setCart] = useState<CartEntry[]>([]);
  const [customerId, setCustomerId] = useState("");
  // Customers added at the till, until the refreshed list includes them.
  const [added, setAdded] = useState<PosCustomer[]>([]);
  const [showDiscount, setShowDiscount] = useState(false);
  const [discountInput, setDiscountInput] = useState("");
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [receivedInput, setReceivedInput] = useState("");
  const [completed, setCompleted] = useState<CompletedSale | null>(null);
  // A full tax receipt the customer asked for, issued with the sale.
  const [taxBuyer, setTaxBuyer] = useState<TaxBuyer | null>(null);
  const [buyerDraft, setBuyerDraft] = useState<TaxBuyer | null>(null);
  // The registers: buyer's full name (ข.ย.10 / 11) and the prescription (ข.ย.12).
  const [buyerName, setBuyerName] = useState("");
  // null: the default (on when the cart has a specially controlled drug).
  const [rxChoice, setRxChoice] = useState<boolean | null>(null);
  const [prescription, setPrescription] = useState<PrescriptionPayload | null>(null);
  const [rxDraft, setRxDraft] = useState<PrescriptionPayload | null>(null);
  const [waiver, setWaiver] = useState<Waiver | null>(null);
  const [waiverOpen, setWaiverOpen] = useState(false);
  // The cashier confirmed the buyer's age for a limit with a minimum age (tramadol).
  const [ageConfirmed, setAgeConfirmed] = useState(false);

  // A pharmacist may start or end duty on another screen: check now and then,
  // and whenever the till comes back into view. The server checks again on sale.
  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      getDutyState(branch.id)
        .then((state) => {
          if (!cancelled && state) setPolledDuty(state);
        })
        .catch(() => {});
    };
    const timer = window.setInterval(refresh, DUTY_POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [branch.id]);
  const [pending, startTransition] = useTransition();
  // Set at once on the first "Complete sale", before `pending` re-renders, so
  // a scanner Enter and a click in the same instant make one sale, not two.
  const submittingRef = useRef(false);

  // F1 jumps to the product search from anywhere on the screen.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "F1") return;
      event.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const usedCategories = useMemo(() => {
    const used = new Set(products.map((p) => p.categoryId));
    return categories.filter((c) => used.has(c.id));
  }, [products, categories]);
  const allCustomers = useMemo(() => {
    const known = new Set(customers.map((c) => c.id));
    return [...customers, ...added.filter((c) => !known.has(c.id))];
  }, [customers, added]);

  // Falls back to walk-in if the chosen customer was deleted in the meantime.
  const selectedCustomer = allCustomers.find((c) => c.id === customerId) ?? null;
  // The customer's price level sets every price; createSale charges the same.
  const priceLevel = selectedCustomer?.priceLevel ?? "regular";

  // Lines are derived from the latest product data, so after a refresh the
  // quantities can never exceed what is actually in stock.
  const lines: CartLine[] = cart.flatMap((entry) => {
    const product = productById.get(entry.productId);
    if (!product) return [];
    const quantity = Math.max(0, Math.min(entry.quantity, product.stock));
    const unitPrice = priceFor(product, priceLevel, priceRules);
    return [{ product, quantity, unitPrice, total: round2(quantity * unitPrice) }];
  });
  const quantityInCart = new Map(lines.map((line) => [line.product.id, line.quantity]));
  const unitCount = lines.reduce((sum, line) => sum + line.quantity, 0);
  const hasUnavailable = lines.some((line) => line.quantity < 1);
  const hasPrescription = lines.some((line) => line.product.requiresPrescription);
  const isLocked = (product: PosProduct) => PHARMACIST_CLASSES.includes(product.legalClass);
  const hasLockedLine = lines.some((line) => isLocked(line.product));
  // Locked drugs left in the cart after the last pharmacist ended duty.
  const blockedLines = duty.lockOn && !covered ? lines.filter((line) => isLocked(line.product)) : [];
  function dutyNote(product: PosProduct): DutyNote {
    if (covered) return null;
    if (isLocked(product)) {
      return duty.lockOn
        ? { tone: "danger", text: t("duty.blockedLine") }
        : { tone: "warning", text: t("duty.noPharmacistLine") };
    }
    if (product.legalClass === "unclassified") return { tone: "warning", text: t("duty.unclassifiedLine") };
    return null;
  }

  // Register rules of the cart (the server checks them again).
  const needsBuyer = lines.some((line) =>
    needsBuyerName({ legalClass: line.product.legalClass, flags: line.product.ky11 ? ["ky11"] : [] }),
  );
  const hasSpecial = lines.some((line) => line.product.legalClass === "special_controlled");
  const showPrescription = lines.some((line) => isDrugClass(line.product.legalClass));
  const rxActive = showPrescription && (rxChoice ?? hasSpecial);
  const registersReady =
    (!needsBuyer || buyerName.trim() !== "") &&
    (!rxActive || prescriptionReady(prescription)) &&
    (!hasSpecial || rxActive || waiver !== null);
  // The legal sale limits, added up over the cart (the server checks them again).
  const limitLines = (entries: { product: PosProduct; quantity: number }[]): LimitLine[] =>
    entries.map(({ product, quantity }) => ({
      productId: product.id,
      quantity,
      flags: product.limitFlags,
      form: product.limitForm,
      piecesPerUnit: product.piecesPerUnit,
      packVolumeMl: product.packVolumeMl,
    }));
  const cartLimitLines = limitLines(lines);
  const limitsOver = limitsBroken(cartLimitLines, limitRules);
  const buyerAge = minimumBuyerAge(cartLimitLines, limitRules);
  const volumeMissingNames = [
    ...new Set(limitTotals(cartLimitLines, limitRules).flatMap((total) => total.volumeMissing)),
  ].map((id) => productById.get(id)?.name ?? "");
  const limitsReady = limitsOver.length === 0 && (buyerAge === null || ageConfirmed);

  function toggleRx(on: boolean) {
    if (on) {
      setRxChoice(true);
      if (!prescriptionReady(prescription)) setRxDraft(prescription ?? emptyPrescription(selectedCustomer));
      return;
    }
    // A specially controlled drug without a prescription needs a pharmacist's PIN.
    if (hasSpecial && !waiver) {
      setWaiverOpen(true);
      return;
    }
    setRxChoice(false);
  }

  const totals = computeSaleTotals(
    lines.map((line) => ({ quantity: line.quantity, unitPrice: line.unitPrice })),
    parseAmount(discountInput),
    vatRate,
  );
  const isCash = method === "cash";
  const received = parseAmount(receivedInput);
  const paidEnough = !isCash || received >= totals.total;
  const drawerClosed = isCash && !cashShiftId;
  const canComplete =
    lines.length > 0 &&
    !hasUnavailable &&
    paidEnough &&
    !drawerClosed &&
    blockedLines.length === 0 &&
    registersReady &&
    limitsReady &&
    !pending;

  const term = query.trim().toLowerCase();
  const visibleProducts = products.filter(
    (p) =>
      (!categoryId || p.categoryId === categoryId) &&
      (!term ||
        p.name.toLowerCase().includes(term) ||
        (p.genericName?.toLowerCase().includes(term) ?? false) ||
        (p.barcode?.toLowerCase().includes(term) ?? false)),
  );

  /** Puts the cursor back in the search box so the next barcode scan lands there. */
  function refocusSearch() {
    // Not on touch screens, where focusing would pop up the keyboard.
    if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      searchRef.current?.focus();
    }
  }

  function addProduct(product: PosProduct) {
    if (duty.lockOn && !covered && isLocked(product)) {
      toast.error(t("duty.blockedProduct", { name: product.name }));
      return;
    }
    if (product.stock <= 0) {
      toast.error(t("pos.productOutOfStock", { name: product.name }), {
        description:
          product.elsewhere.length > 0
            ? t("stockRequests.elsewhereList", {
                list: product.elsewhere.map((b) => `${b.name} ${f.number(b.quantity)}`).join(", "),
              })
            : undefined,
      });
      return;
    }
    if ((quantityInCart.get(product.id) ?? 0) >= product.stock) {
      toast.error(
        t("pos.maxStock", { name: product.name, count: f.number(product.stock) }),
      );
      return;
    }
    if (product.limitFlags.length > 0) {
      const next = lines.some((line) => line.product.id === product.id)
        ? lines.map((line) => (line.product.id === product.id ? { ...line, quantity: line.quantity + 1 } : line))
        : [...lines, { product, quantity: 1 }];
      const broken = limitsBroken(limitLines(next), limitRules).filter(
        (rule) => !limitsOver.some((over) => over.id === rule.id),
      );
      if (broken.length > 0) {
        toast.error(broken.map((rule) => limitMessage(rule, locale)).join(" "));
        return;
      }
    }
    setCart((current) =>
      current.some((entry) => entry.productId === product.id)
        ? current.map((entry) =>
            entry.productId === product.id
              ? { ...entry, quantity: Math.min(entry.quantity, product.stock) + 1 }
              : entry,
          )
        : [...current, { productId: product.id, quantity: 1 }],
    );
  }

  function setQuantity(product: PosProduct, quantity: number) {
    const next = Math.max(1, Math.min(quantity, product.stock));
    setCart((current) =>
      current.map((entry) =>
        entry.productId === product.id ? { ...entry, quantity: next } : entry,
      ),
    );
  }

  function removeProduct(productId: string) {
    setCart((current) => current.filter((entry) => entry.productId !== productId));
  }

  async function addCustomer(name: string) {
    try {
      const result = await createPosCustomer(name);
      if (result.ok) {
        setAdded((current) => [...current, result.customer]);
        setCustomerId(result.customer.id);
        toast.success(t("pos.customerAdded", { name: result.customer.name }));
        router.refresh();
      } else {
        toast.error(result.message);
      }
    } catch (error) {
      unstable_rethrow(error);
      toast.error(t("common.somethingWrong"));
    }
  }

  function onSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    // Barcode scanners type the code and then press Enter.
    const code = event.currentTarget.value.trim();
    if (!code) return;
    // Should two products still share a barcode, prefer the one with stock.
    const matches = products.filter((p) => p.barcode === code);
    const match = matches.find((p) => p.stock > 0) ?? matches[0];
    if (match) {
      addProduct(match);
      setQuery("");
    } else {
      // Select the text so the next scan replaces it instead of adding to it.
      event.currentTarget.select();
    }
  }

  function completeSale() {
    if (!canComplete || submittingRef.current) return;
    submittingRef.current = true;
    const payload: SalePayload = {
      branchId: branch.id,
      items: lines.map((line) => ({ productId: line.product.id, quantity: line.quantity })),
      customerId: selectedCustomer?.id ?? null,
      discount: totals.discount,
      paymentMethod: method,
      amountPaid: isCash ? received : totals.total,
      shiftId: cashShiftId,
      taxBuyer: taxBuyer ? buyerPayload(taxBuyer, selectedCustomer?.id ?? null) : null,
      pharmacistId: chosenPharmacist || null,
      buyerName: needsBuyer ? buyerName.trim() : null,
      prescription: rxActive && prescription ? prescription : null,
      waiverToken: hasSpecial && !rxActive ? (waiver?.token ?? null) : null,
      buyerAgeConfirmed: buyerAge !== null && ageConfirmed,
    };
    startTransition(async () => {
      try {
        const result = await createSale(payload);
        if (result.ok) {
          setCart([]);
          setCustomerId("");
          setTaxBuyer(null);
          setBuyerName("");
          setRxChoice(null);
          setPrescription(null);
          setWaiver(null);
          setAgeConfirmed(false);
          setShowDiscount(false);
          setDiscountInput("");
          setReceivedInput("");
          setMethod("cash");
          setQuery("");
          setCompleted({
            saleId: result.saleId,
            invoiceNumber: result.invoiceNumber,
            taxInvoiceNumber: result.taxInvoiceNumber,
            total: result.total,
            changeDue: result.changeDue,
          });
        } else {
          toast.error(result.message);
        }
        // Either way the stock on screen is out of date now.
        router.refresh();
      } catch (error) {
        unstable_rethrow(error);
        toast.error(t("common.somethingWrong"));
      } finally {
        submittingRef.current = false;
      }
    });
  }

  function startNewSale() {
    setCompleted(null);
    searchRef.current?.focus();
  }

  const discountShown = showDiscount || discountInput !== "";

  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <section className="min-w-0 lg:order-2">
        <Card className="p-3">
          <div className="relative">
            <ScanBarcode className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchRef}
              type="search"
              autoFocus
              autoComplete="off"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onSearchKeyDown}
              placeholder={t("pos.searchPlaceholder")}
              aria-label={t("pos.searchPlaceholder")}
              aria-keyshortcuts="F1"
              className="h-12 pr-14 pl-10 text-base"
            />
            <kbd className="pointer-events-none absolute top-1/2 right-3 hidden -translate-y-1/2 rounded border border-border bg-muted px-1.5 py-0.5 font-sans text-xs text-muted-foreground sm:block">
              F1
            </kbd>
          </div>

          {usedCategories.length > 1 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {[{ id: "", name: t("pos.allCategories") }, ...usedCategories].map((category) => (
                <button
                  key={category.id}
                  type="button"
                  aria-pressed={categoryId === category.id}
                  onClick={() => setCategoryId(category.id)}
                  className={cn(
                    "rounded-full border px-3 py-1 text-sm font-medium transition-colors",
                    "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    categoryId === category.id
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {category.name}
                </button>
              ))}
            </div>
          )}
        </Card>

        <div className="mt-4">
          {products.length === 0 ? (
            <EmptyState
              icon={PackageSearch}
              title={t("pos.noProducts")}
              hint={t("pos.noProductsHint")}
            />
          ) : visibleProducts.length === 0 ? (
            <EmptyState
              icon={PackageSearch}
              title={t("pos.noMatches")}
              hint={t("pos.noMatchesHint")}
            />
          ) : (
            // Scrolls on its own on small screens so the cart stays within reach.
            // The padding leaves room for the "in cart" bubbles on the tiles.
            <div className="-m-2 grid max-h-[55dvh] grid-cols-2 gap-3 overflow-y-auto p-2 sm:grid-cols-3 lg:max-h-none lg:grid-cols-2 lg:overflow-visible xl:grid-cols-3">
              {visibleProducts.map((product) => (
                <ProductTile
                  key={product.id}
                  product={product}
                  inCart={quantityInCart.get(product.id) ?? 0}
                  price={priceFor(product, priceLevel, priceRules)}
                  onAdd={() => {
                    addProduct(product);
                    refocusSearch();
                  }}
                />
              ))}
            </div>
          )}
        </div>
      </section>

      <Card className="flex min-w-0 flex-col lg:sticky lg:top-18 lg:order-1 lg:max-h-[calc(100dvh-5.5rem)] lg:overflow-y-auto">
        <div className="space-y-3 border-b border-border p-4">
          <h1 className="text-xl font-semibold tracking-tight">{t("pos.title")}</h1>
          <CustomerPicker
            customers={allCustomers}
            selected={selectedCustomer}
            onSelect={(customer) => {
              setCustomerId(customer?.id ?? "");
              // The buyer's name for the registers starts as the customer's.
              if (customer && !buyerName.trim()) setBuyerName(customer.name);
            }}
            onCreate={addCustomer}
            disabled={pending}
          />
          {taxBuyer && (
            <div className="flex items-center gap-2 rounded-lg border border-info/40 bg-info/10 px-3 py-2 text-sm text-info">
              <FileText className="size-4 shrink-0" />
              <button
                type="button"
                onClick={() => setBuyerDraft(taxBuyer)}
                className="min-w-0 flex-1 truncate text-left font-medium hover:underline"
              >
                {t("pos.taxReceiptFor", { name: taxBuyer.buyerName })}
              </button>
              <button
                type="button"
                onClick={() => setTaxBuyer(null)}
                aria-label={t("pos.removeTaxReceipt")}
                title={t("pos.removeTaxReceipt")}
                className="-mr-1 rounded-md p-1 hover:bg-background/60"
              >
                <X className="size-4" />
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2">
          <h2 className="font-semibold">
            {t("pos.cart")}{" "}
            <span className="text-primary tabular-nums">({f.number(unitCount)})</span>
          </h2>
          <div className="flex items-center gap-1">
            {/* Labels can be printed before the sale is completed, in a new tab. */}
            {lines.length > 0 ? (
              <Link
                href={`/pos/labels?${new URLSearchParams({
                  items: lines.map((line) => `${line.product.id}:${line.quantity}`).join(","),
                  ...(selectedCustomer ? { patient: selectedCustomer.name } : {}),
                }).toString()}`}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonClass({ variant: "outline", size: "sm" })}
              >
                <Pill />
                {t("dispensing.open")}
              </Link>
            ) : (
              <Button variant="outline" size="sm" disabled>
                <Pill />
                {t("dispensing.open")}
              </Button>
            )}
            <DropdownMenu
              label={t("pos.more")}
              items={[
                {
                  label: discountShown ? t("pos.removeDiscount") : t("pos.addDiscount"),
                  icon: Percent,
                  disabled: pending,
                  onSelect: () => {
                    if (discountShown) setDiscountInput("");
                    setShowDiscount(!discountShown);
                  },
                },
                // Tax receipts need a VAT-registered pharmacy.
                ...(vatRate > 0
                  ? [
                      {
                        label: taxBuyer ? t("pos.editTaxReceipt") : t("pos.requestTaxReceipt"),
                        icon: FileText,
                        disabled: pending,
                        onSelect: () => setBuyerDraft(taxBuyer ?? buyerFrom(selectedCustomer)),
                      },
                    ]
                  : []),
                {
                  label: t("pos.clearCart"),
                  icon: Trash2,
                  tone: "danger",
                  disabled: pending || lines.length === 0,
                  onSelect: () => {
                    setCart([]);
                    refocusSearch();
                  },
                },
              ]}
            />
          </div>
        </div>

        {lines.length === 0 ? (
          <div className="flex flex-col items-center px-4 py-12 text-center lg:min-h-48 lg:flex-1 lg:justify-center">
            <ShoppingBag className="size-12 text-muted-foreground/50" strokeWidth={1.5} />
            <p className="mt-3 text-sm font-medium text-muted-foreground">{t("pos.cartEmpty")}</p>
            <p className="mt-1 text-xs text-muted-foreground/80">{t("pos.cartEmptyHint")}</p>
          </div>
        ) : (
          <ul className="divide-y divide-border px-4 lg:min-h-44 lg:flex-1 lg:overflow-y-auto">
            {lines.map((line) => (
              <CartRow
                key={line.product.id}
                line={line}
                disabled={pending}
                onQuantity={(quantity) => setQuantity(line.product, quantity)}
                onRemove={() => removeProduct(line.product.id)}
                onDone={refocusSearch}
                note={dutyNote(line.product)}
              />
            ))}
          </ul>
        )}

        <div className="space-y-3 border-t border-border p-4">
          <div>
            <p className="mb-1.5 text-sm font-medium">{t("sales.paymentMethod")}</p>
            <div className="grid grid-cols-3 gap-2">
              {PAYMENT_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={method === option.value}
                  onClick={() => setMethod(option.value)}
                  className={cn(
                    "flex flex-col items-center justify-center gap-1 rounded-lg border px-2 py-2 text-center text-sm leading-tight font-medium transition-colors sm:flex-row sm:gap-1.5",
                    "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    method === option.value
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <option.icon className="size-4" />
                  {t(option.label)}
                </button>
              ))}
            </div>
          </div>

          {drawerClosed && (
            <p className="flex gap-2 rounded-lg bg-warning/15 px-3 py-2 text-sm text-warning">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <span>
                {t("pos.cashNeedsDrawer")}{" "}
                <Link href="/cash-drawer" className="font-medium underline">
                  {t("pos.openDrawer")}
                </Link>
              </span>
            </p>
          )}

          {isCash && (
            <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="pos-received" className="text-sm font-medium">
                  {t("pos.amountReceived")}
                </label>
                <Input
                  id="pos-received"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  value={receivedInput}
                  onChange={(e) => setReceivedInput(e.target.value)}
                  placeholder="0.00"
                  className="h-10 w-36 text-right text-base tabular-nums"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {quickAmounts(totals.total).map((amount) => (
                  <Button
                    key={amount}
                    variant="outline"
                    size="sm"
                    className="tabular-nums"
                    disabled={lines.length === 0}
                    onClick={() => setReceivedInput(String(amount))}
                  >
                    {f.number(amount)}
                  </Button>
                ))}
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={lines.length === 0}
                  onClick={() => setReceivedInput(String(totals.total))}
                >
                  {t("pos.exact")}
                </Button>
              </div>
              {lines.length > 0 && received > 0 && received >= totals.total && (
                <div className="flex items-baseline justify-between gap-3 rounded-lg bg-success/15 px-3 py-2 text-success">
                  <span className="text-sm font-medium">{t("sales.change")}</span>
                  <span className="text-lg font-semibold tabular-nums">
                    {f.money(round2(received - totals.total))}
                  </span>
                </div>
              )}
            </div>
          )}

          {discountShown && (
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="pos-discount" className="text-sm font-medium">
                {t("pos.discount")}
              </label>
              <Input
                id="pos-discount"
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                autoFocus
                value={discountInput}
                onChange={(e) => setDiscountInput(e.target.value)}
                placeholder="0.00"
                className="h-9 w-36 text-right tabular-nums"
              />
            </div>
          )}

          <dl className="space-y-1.5 px-1 text-sm">
            <SummaryRow label={t("sales.subtotal")} value={f.money(totals.subtotal)} />
            {totals.discount > 0 && (
              <SummaryRow label={t("pos.discount")} value={`−${f.money(totals.discount)}`} />
            )}
          </dl>
          {totals.discount > 0 && priceLevel !== "regular" && (
            <p className="px-1 text-xs text-warning">{t("pos.discountOnLevel")}</p>
          )}

          <div className="flex items-center justify-between gap-3 rounded-xl border border-primary/30 bg-accent px-4 py-3 text-accent-foreground">
            <span className="text-sm font-semibold tracking-wide uppercase">
              {t("sales.total")}
            </span>
            <span className="text-3xl font-bold text-primary tabular-nums">
              {f.money(totals.total)}
            </span>
          </div>
          {vatRate > 0 && (
            <p className="-mt-1 px-1 text-right text-xs text-muted-foreground tabular-nums">
              {t("pos.vatIncluded", { rate: f.number(vatRate), amount: f.money(totals.tax) })}
            </p>
          )}

          {blockedLines.length > 0 && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive"
            >
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <p>{t("duty.blockedCart")}</p>
            </div>
          )}

          {limitsOver.length > 0 && (
            <div
              role="alert"
              data-sale-limit
              className="flex items-start gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive"
            >
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <div className="space-y-1">
                <p className="font-medium">{t("saleLimits.overTitle")}</p>
                {limitsOver.map((rule) => (
                  <p key={rule.id}>{limitMessage(rule, locale)}</p>
                ))}
              </div>
            </div>
          )}
          {volumeMissingNames.length > 0 && limitsOver.length === 0 && (
            <p className="flex gap-2 rounded-lg bg-warning/15 px-3 py-2 text-sm text-warning">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              {t("saleLimits.volumeMissing", { names: volumeMissingNames.join(", ") })}
            </p>
          )}
          {buyerAge !== null && (
            <label className="flex items-start gap-2.5 rounded-lg border border-border p-3 text-sm">
              <input
                id="pos-buyer-age"
                type="checkbox"
                className="mt-0.5 size-4 accent-primary"
                checked={ageConfirmed}
                disabled={pending}
                onChange={(e) => setAgeConfirmed(e.target.checked)}
              />
              <span>
                <span className="font-medium">{t("saleLimits.ageConfirm", { age: buyerAge })}</span>
                <span className="block text-xs text-muted-foreground">{t("saleLimits.ageConfirmHint")}</span>
              </span>
            </label>
          )}

          {hasLockedLine && duty.pharmacists.length > 1 && (
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">{t("duty.pharmacistForSale")}</span>
              <select
                value={chosenPharmacist}
                onChange={(e) => setChosenPharmacist(e.target.value)}
                className="h-10 rounded-lg border border-input bg-background px-3 text-sm"
              >
                {duty.pharmacists.map((p, index) => (
                  <option key={p.id} value={index === 0 ? "" : p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <RegisterSection
            needsBuyer={needsBuyer}
            buyerName={buyerName}
            onBuyerName={setBuyerName}
            showPrescription={showPrescription}
            hasSpecial={hasSpecial}
            rxActive={rxActive}
            prescription={prescription}
            waiver={waiver}
            onRxToggle={toggleRx}
            onEditPrescription={() => setRxDraft(prescription ?? emptyPrescription(selectedCustomer))}
            onUndoWaiver={() => {
              setWaiver(null);
              setRxChoice(null);
            }}
            disabled={pending}
          />

          {hasPrescription && (
            <div
              role="note"
              className="flex items-start gap-2 rounded-lg bg-warning/15 p-3 text-sm text-warning"
            >
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <p>{t("pos.rxNotice")}</p>
            </div>
          )}

          <Button
            size="lg"
            className="h-12 w-full text-base"
            disabled={!canComplete}
            onClick={completeSale}
          >
            <ReceiptText />
            {pending
              ? t("pos.processing")
              : t("pos.completeSaleAmount", { amount: f.money(totals.total) })}
          </Button>
        </div>
      </Card>

      <Modal
        open={buyerDraft !== null}
        onClose={() => setBuyerDraft(null)}
        title={t("pos.taxReceiptTitle")}
        description={t("pos.taxReceiptHint")}
        size="lg"
      >
        {buyerDraft && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              setTaxBuyer(buyerDraft);
              setBuyerDraft(null);
            }}
            className="grid gap-4"
          >
            <TaxBuyerFields value={buyerDraft} onChange={setBuyerDraft} hasCustomer={selectedCustomer !== null} />
            <ModalFooter>
              <Button variant="outline" onClick={() => setBuyerDraft(null)}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={!buyerReady(buyerDraft)}>
                {t("pos.useTaxReceipt")}
              </Button>
            </ModalFooter>
          </form>
        )}
      </Modal>

      <PrescriptionModal
        draft={rxDraft}
        onChange={setRxDraft}
        onClose={() => setRxDraft(null)}
        onSave={(rx) => {
          setPrescription(rx);
          setRxChoice(true);
          setRxDraft(null);
        }}
      />
      <WaiverModal
        open={waiverOpen}
        branchId={branch.id}
        pharmacists={rxPharmacists}
        onClose={() => setWaiverOpen(false)}
        onWaived={(granted) => {
          setWaiver(granted);
          setRxChoice(false);
          setWaiverOpen(false);
        }}
      />

      <Modal
        open={completed !== null}
        onClose={startNewSale}
        title={t("pos.saleCompleted")}
        size="sm"
      >
        {completed && (
          <>
            <div className="flex flex-col items-center text-center">
              <CircleCheck className="size-12 text-success" />
              <p className="mt-3 text-sm text-muted-foreground">{t("sales.invoice")}</p>
              <p className="text-lg font-semibold">{completed.invoiceNumber}</p>
              {completed.taxInvoiceNumber && (
                <p className="mt-1 text-sm text-muted-foreground">
                  {t("pos.taxReceiptIssued", { number: completed.taxInvoiceNumber })}
                </p>
              )}
            </div>
            <dl className="mt-4 space-y-1.5 border-t border-border pt-4 text-sm">
              <SummaryRow label={t("sales.total")} value={f.money(completed.total)} strong />
              <SummaryRow label={t("sales.change")} value={f.money(completed.changeDue)} strong />
            </dl>
            <ModalFooter>
              <Link
                href={`/sales/${completed.saleId}?print=1`}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonClass({ variant: "outline" })}
              >
                <Printer />
                {t("pos.printReceipt")}
              </Link>
              {completed.taxInvoiceNumber && (
                <Link
                  href={`/sales/${completed.saleId}/tax-receipt?print=1`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonClass({ variant: "outline" })}
                >
                  <FileText />
                  {t("pos.printTaxReceipt")}
                </Link>
              )}
              <Link
                href={`/sales/${completed.saleId}/labels`}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonClass({ variant: "outline" })}
              >
                <Pill />
                {t("dispensing.open")}
              </Link>
              <Button autoFocus onClick={startNewSale}>
                <Plus />
                {t("pos.newSale")}
              </Button>
            </ModalFooter>
          </>
        )}
      </Modal>
    </div>
  );
}

function SummaryRow({
  label,
  value,
  strong,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("tabular-nums", strong && "text-base font-semibold")}>{value}</dd>
    </div>
  );
}

/** Badge for a dangerous or specially controlled drug; nothing for other classes. */
function ClassBadge({ legalClass }: { legalClass: LegalClass }) {
  const t = useT();
  const short = LEGAL_CLASS_SHORT[legalClass];
  if (!short) return null;
  return (
    <Badge tone={LEGAL_CLASS_TONE[legalClass]} title={t(LEGAL_CLASS_LABEL[legalClass])}>
      {t(short)}
    </Badge>
  );
}

function ProductTile({
  product,
  inCart,
  price,
  onAdd,
}: {
  product: PosProduct;
  inCart: number;
  /** The price at the selected customer's level. */
  price: number;
  onAdd: () => void;
}) {
  const t = useT();
  const f = useFormat();
  const soldOut = product.stock <= 0;
  const details = [product.genericName, product.strength].filter(Boolean).join(" · ");

  const tile = (
    <button
      type="button"
      disabled={soldOut}
      onClick={onAdd}
      className={cn(
        "relative flex min-h-28 min-w-0 flex-col rounded-xl border border-border bg-card p-3.5 text-left shadow-xs transition-colors",
        "hover:border-primary hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        "disabled:pointer-events-none disabled:opacity-50",
        inCart > 0 && "border-primary ring-1 ring-primary",
      )}
    >
      <span className="flex w-full items-start justify-between gap-2">
        <span className="flex min-w-0 items-start gap-2">
          {product.photoId && <ProductThumb photoId={product.photoId} label="" size={36} />}
          {/* A long name with no spaces wraps instead of widening the till. */}
          <span className="line-clamp-3 min-w-0 leading-snug font-semibold [overflow-wrap:anywhere]">
            {product.name}
          </span>
        </span>
        {(product.requiresPrescription || product.expiresSoon || LEGAL_CLASS_SHORT[product.legalClass]) && (
          <span className="flex shrink-0 flex-wrap justify-end gap-1">
            <ClassBadge legalClass={product.legalClass} />
            {product.requiresPrescription && (
              <Badge tone="danger" title={t("pos.rxTitle")}>
                {t("pos.rx")}
              </Badge>
            )}
            {product.expiresSoon && (
              <Badge
                tone="warning"
                title={t("pos.expiresOn", { date: f.day(product.nextExpiry) })}
              >
                {t("pos.expSoon")}
              </Badge>
            )}
          </span>
        )}
      </span>
      {details && (
        <span className="mt-1 line-clamp-1 text-xs text-muted-foreground uppercase">
          {details}
        </span>
      )}
      <span className="mt-auto flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 pt-3">
        <span className="font-semibold text-primary tabular-nums">
          {f.money(price)}
          {price !== product.salePrice && (
            <span className="ml-1.5 text-xs font-normal text-muted-foreground line-through">
              {f.money(product.salePrice)}
            </span>
          )}
        </span>
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-xs font-medium",
            soldOut ? "bg-destructive/15 text-destructive" : "bg-success/15 text-success",
          )}
        >
          {soldOut
            ? t("pos.outOfStock")
            : t("pos.inStock", { count: f.number(product.stock), unit: product.unit })}
        </span>
      </span>
      {inCart > 0 && (
        <span className="absolute -top-2 -right-2 flex h-6 min-w-6 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground tabular-nums">
          <span aria-hidden>{inCart}</span>
          <span className="sr-only">{t("pos.inCart", { count: inCart })}</span>
        </span>
      )}
    </button>
  );
  if (!soldOut || product.elsewhere.length === 0) return tile;

  return (
    <div className="flex min-w-0 flex-col gap-1.5 [&>button]:flex-1">
      {tile}
      <div className="rounded-xl border border-info/40 bg-info/10 px-3 py-2 text-xs">
        <p className="font-medium">{t("stockRequests.elsewhere")}</p>
        <ul className="mt-0.5">
          {product.elsewhere.map((b) => (
            <li key={b.branchId} className="flex justify-between gap-2">
              <span className="truncate">{b.name}</span>
              <span className="shrink-0 font-medium tabular-nums">
                {f.number(b.quantity)} {product.unit}
              </span>
            </li>
          ))}
        </ul>
        {/* In a new tab, so the cart stays as it is. */}
        <Link
          href={`/transfers/requests/new?product=${product.id}`}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("stockRequests.requestProduct", { name: product.name })}
          className={buttonClass({ variant: "outline", size: "sm", className: "mt-2 w-full" })}
        >
          <Inbox />
          {t("stockRequests.request")}
        </Link>
      </div>
    </div>
  );
}

function CartRow({
  line,
  disabled,
  onQuantity,
  onRemove,
  onDone,
  note,
}: {
  line: CartLine;
  /** Pharmacist rule note for this line, if any. */
  note: DutyNote;
  disabled: boolean;
  onQuantity: (quantity: number) => void;
  onRemove: () => void;
  /** Called after a button press, to hand focus back to the search box. */
  onDone: () => void;
}) {
  const t = useT();
  const f = useFormat();
  const { product, quantity } = line;
  const stepClass =
    "flex size-8 items-center justify-center text-foreground hover:bg-muted disabled:pointer-events-none disabled:opacity-40";

  return (
    <li className="py-2.5">
      <div className="flex items-start justify-between gap-3">
        <p className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <span className="truncate">{product.name}</span>
          <ClassBadge legalClass={product.legalClass} />
          {product.requiresPrescription && (
            <Badge tone="danger" title={t("pos.rxTitle")}>
              {t("pos.rx")}
            </Badge>
          )}
        </p>
        <p className="text-sm font-semibold tabular-nums">{f.money(line.total)}</p>
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-3">
        <p className="truncate text-xs text-muted-foreground">
          {t("pos.unitPrice", { price: f.money(line.unitPrice), unit: product.unit })}
        </p>
        <div className="flex shrink-0 items-center gap-1">
          {quantity < 1 ? (
            <p className="text-sm font-medium text-destructive">{t("pos.outOfStock")}</p>
          ) : (
            <div className="inline-flex items-center overflow-hidden rounded-lg border border-input">
              <button
                type="button"
                aria-label={t("pos.decrease")}
                disabled={disabled || quantity <= 1}
                onClick={() => {
                  onQuantity(quantity - 1);
                  onDone();
                }}
                className={stepClass}
              >
                <Minus className="size-4" />
              </button>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                aria-label={t("pos.quantityOf", { name: product.name })}
                disabled={disabled}
                value={quantity}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => {
                  const typed = Number.parseInt(e.target.value.replace(/\D/g, ""), 10);
                  if (!Number.isNaN(typed)) onQuantity(typed);
                }}
                className="h-8 w-11 border-x border-input bg-transparent text-center text-sm tabular-nums focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
              />
              <button
                type="button"
                aria-label={t("pos.increase")}
                disabled={disabled || quantity >= product.stock}
                onClick={() => {
                  onQuantity(quantity + 1);
                  onDone();
                }}
                className={stepClass}
              >
                <Plus className="size-4" />
              </button>
            </div>
          )}
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("pos.remove")}
            title={t("pos.remove")}
            disabled={disabled}
            onClick={() => {
              onRemove();
              onDone();
            }}
          >
            <Trash2 />
          </Button>
        </div>
      </div>
      {note && (
        <p
          className={cn(
            "mt-1.5 flex items-center gap-1.5 text-xs",
            note.tone === "danger" ? "text-destructive" : "text-warning",
          )}
        >
          <TriangleAlert className="size-3.5 shrink-0" />
          {note.text}
        </p>
      )}
    </li>
  );
}
