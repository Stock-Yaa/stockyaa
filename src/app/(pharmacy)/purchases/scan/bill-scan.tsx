"use client";

import { Camera, CheckCircle2, ImagePlus, Loader2, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useT } from "@/i18n/client";
import { findSupplier, itemKey } from "@/lib/bill-match";
import { orderPages, type BillPage } from "@/lib/bill-read";
import { buildReviewInSteps, createCatalog, type ReviewLine, type ReviewProduct } from "@/lib/bill-review";
import { shrinkPhoto } from "@/lib/shrink-photo";
import type { CategoryOption } from "../../products/product-form";
import { rememberedItems } from "./actions";
import { BillReview } from "./bill-review-form";
import { limitJobs, readBillPhoto } from "./read-photo";

const MAX_PAGES = 10;
// Bills are dense: keep more detail than for other photos.
const BILL_PHOTO_SIDE = 2200;
// Enough to be quick, few enough for a phone's memory and a new AI account's limits.
const PAGES_AT_ONCE = 3;

export type SupplierOption = { id: string; name: string; taxId: string | null };

type Photo = {
  id: number;
  url: string;
  file: File;
  state: "reading" | "done" | "failed";
  message?: string;
  page?: BillPage;
  /** Id of the stored photo, when it was kept. */
  photoId?: string | null;
};

export type Review = {
  pages: BillPage[];
  photoIds: string[];
  /** Previews in the order of the pages. */
  photoUrls: string[];
  supplierId: string;
  lines: ReviewLine[];
};

/** Photograph a bill, let the AI read it, then check the rows and receive them. */
export function BillScan({
  suppliers,
  products,
  categories,
  vatRegistered,
  expirySoonDays,
  canEditClass,
  today,
  aiProvider,
}: {
  suppliers: SupplierOption[];
  products: ReviewProduct[];
  categories: CategoryOption[];
  vatRegistered: boolean;
  expirySoonDays: number;
  canEditClass: boolean;
  today: string;
  /** The name of the AI provider that gets the photos. */
  aiProvider: string;
}) {
  const t = useT();
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [review, setReview] = useState<Review | null>(null);
  const [matching, startMatching] = useTransition();
  const nextId = useRef(0);
  const camera = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const [inTurn] = useState(() => limitJobs(PAGES_AT_ONCE));
  const catalog = useMemo(() => createCatalog(products), [products]);

  // Previews are released when the page is left.
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((url) => URL.revokeObjectURL(url)), []);

  // Closing or reloading the page would lose what was read, which cost money, and checked.
  const started = photos.length > 0;
  useEffect(() => {
    if (!started) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [started]);

  const patch = (id: number, change: Partial<Photo>) =>
    setPhotos((current) => current.map((photo) => (photo.id === id ? { ...photo, ...change } : photo)));

  async function read(id: number, file: File) {
    try {
      const result = await inTurn(async () => readBillPhoto(await shrinkPhoto(file, "bill.jpg", BILL_PHOTO_SIDE)));
      if (result.ok) patch(id, { state: "done", page: result.page, photoId: result.photoId, message: undefined });
      else patch(id, { state: "failed", message: result.message });
    } catch {
      patch(id, { state: "failed", message: t("billScan.unreachable") });
    }
  }

  function add(list: FileList | null) {
    const chosen = [...(list ?? [])];
    if (photos.length + chosen.length > MAX_PAGES) {
      toast.error(t("billScan.tooManyPages", { max: MAX_PAGES }));
      return;
    }
    const added = chosen.map((file): Photo => {
      const url = URL.createObjectURL(file);
      urls.current.push(url);
      return { id: nextId.current++, url, file, state: "reading" };
    });
    setPhotos((current) => [...current, ...added]);
    // Each page is read on its own, so one bad photo does not lose the rest.
    for (const photo of added) void read(photo.id, photo.file);
  }

  function check() {
    startMatching(async () => {
      const read = photos.filter((photo) => photo.page);
      const pages = orderPages(read.map((photo) => photo.page!));
      const ordered = pages.flatMap((page) => read.find((photo) => photo.page === page) ?? []);
      const named = pages.find((page) => page.supplier_name || page.supplier_tax_id);
      const supplier = findSupplier(
        { name: named?.supplier_name ?? null, taxId: named?.supplier_tax_id ?? null },
        suppliers,
      );
      const lines = pages.flatMap((page) => page.lines);
      try {
        const remembered = supplier
          ? await rememberedItems({ supplierId: supplier.id, itemKeys: lines.map(itemKey) })
          : [];
        const matched = await buildReviewInSteps(lines, catalog, remembered, today);
        setReview({
          pages,
          photoIds: ordered.flatMap((photo) => photo.photoId ?? []),
          photoUrls: ordered.map((photo) => photo.url),
          supplierId: supplier?.id ?? (named?.supplier_name ? "new" : ""),
          lines: matched,
        });
        window.scrollTo({ top: 0 });
      } catch {
        toast.error(t("billScan.unreachable"));
      }
    });
  }

  if (review) {
    return (
      <BillReview
        review={review}
        suppliers={suppliers}
        products={products}
        catalog={catalog}
        categories={categories}
        vatRegistered={vatRegistered}
        expirySoonDays={expirySoonDays}
        canEditClass={canEditClass}
        today={today}
        onBack={() => setReview(null)}
      />
    );
  }

  const busy = photos.some((photo) => photo.state === "reading");
  const ready = photos.length > 0 && photos.every((photo) => photo.state === "done");

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("billScan.photos")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <p className="text-sm text-muted-foreground">{t("billScan.photosHint", { max: MAX_PAGES })}</p>

        <input
          ref={camera}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            add(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          ref={files}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            add(e.target.files);
            e.target.value = "";
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button size="lg" onClick={() => camera.current?.click()}>
            <Camera />
            {t("billScan.takePhoto")}
          </Button>
          <Button size="lg" variant="outline" onClick={() => files.current?.click()}>
            <ImagePlus />
            {t("billScan.choosePhotos")}
          </Button>
        </div>

        {photos.length > 0 && (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {photos.map((photo, index) => (
              <li key={photo.id} className="flex gap-3 rounded-lg border border-border p-3">
                {/* eslint-disable-next-line @next/next/no-img-element -- a local preview, not a served image */}
                <img src={photo.url} alt="" className="h-28 w-20 shrink-0 rounded-md border border-border object-cover" />
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <p className="text-sm font-medium">{t("billScan.page", { number: index + 1 })}</p>
                  <div role="status" className="text-sm">
                    {photo.state === "reading" && (
                      <span className="flex items-center gap-1.5 text-muted-foreground">
                        <Loader2 className="size-4 animate-spin" />
                        {t("billScan.reading")}
                      </span>
                    )}
                    {photo.state === "done" && (
                      <span className="flex items-center gap-1.5 text-success">
                        <CheckCircle2 className="size-4" />
                        {t("billScan.readRows", { count: photo.page?.lines.length ?? 0 })}
                      </span>
                    )}
                    {photo.state === "failed" && <span className="text-destructive">{photo.message}</span>}
                  </div>
                  <div className="mt-auto flex gap-1">
                    {photo.state === "failed" && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          patch(photo.id, { state: "reading", message: undefined });
                          void read(photo.id, photo.file);
                        }}
                      >
                        <RotateCcw />
                        {t("billScan.retry")}
                      </Button>
                    )}
                    {photo.state !== "reading" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setPhotos((current) => current.filter((p) => p.id !== photo.id))}
                      >
                        <Trash2 />
                        {t("billScan.removePhoto")}
                      </Button>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-xl text-xs text-muted-foreground">{t("billScan.privacy", { provider: aiProvider })}</p>
          <Button onClick={check} disabled={!ready || busy || matching}>
            {matching && <Loader2 className="animate-spin" />}
            {matching ? t("billScan.checking") : t("billScan.check")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
