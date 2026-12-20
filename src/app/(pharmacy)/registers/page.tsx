import { ArrowLeft, BookCheck, FileSpreadsheet, NotebookTabs, Printer } from "lucide-react";
import Link from "next/link";
import { Badge, Card } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button";
import { DateFilter } from "@/components/ui/date-filter";
import { FilterSelect, SearchInput } from "@/components/ui/list-controls";
import { EmptyState, PageHeader, Toolbar } from "@/components/ui/page";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { getDb } from "@/db";
import { REGISTER_FORMS, users, type RegisterForm } from "@/db/schema";
import { getT } from "@/i18n/server";
import type { MessageKey } from "@/i18n/messages";
import { requirePharmacy } from "@/lib/auth";
import { worksInBranch } from "@/lib/branches";
import { todayInTimezone } from "@/lib/dates";
import type { Format } from "@/lib/format";
import { getFormat } from "@/lib/format-server";
import { pageTitle } from "@/lib/metadata";
import { isPharmacist } from "@/lib/pharmacist-duty";
import {
  canOpenRegisters,
  printMarks,
  registerCounts,
  registerEntryRows,
  registerSheets,
  sheetHeaders,
  sheetParam,
  type RegisterFilter,
  type RegisterRow,
} from "@/lib/register-queries";
import { REGISTER_TITLE, UNKNOWN_LOT, isSheetForm } from "@/lib/register-rules";
import { and, asc, eq, isNotNull, ne } from "drizzle-orm";
import { MarkPrintedButton, SignEntriesBar } from "./register-forms";
import { resolveRegisterView, viewQuery, type RegisterParams } from "./view";

export const generateMetadata = pageTitle("registers.title");

// Months shown in the "printed and signed" overview.
const MONTHS_SHOWN = 6;

/**
 * The ข.ย. registers (Module 5, step D): ข.ย.9 purchases, ข.ย.10 and 11 per
 * product and lot, ข.ย.12 prescriptions. Entries are written by purchases,
 * transfers and sales; here they are read, checked with a pharmacist's PIN,
 * printed in the official layout and exported.
 */
export default async function RegistersPage({ searchParams }: { searchParams: Promise<RegisterParams> }) {
  const { user, pharmacy, branch, branches } = await requirePharmacy();
  const [t, f, db, params] = await Promise.all([getT(), getFormat(pharmacy), getDb(), searchParams]);

  if (!canOpenRegisters(user)) {
    return (
      <>
        <PageHeader title={t("registers.title")} />
        <EmptyState icon={NotebookTabs} title={t("registers.notAllowed")} hint={t("registers.notAllowedHint")} />
      </>
    );
  }

  const today = todayInTimezone(pharmacy.timezone);
  const view = resolveRegisterView(params, { user, branch, branches, today });
  const filter: RegisterFilter = {
    pharmacyId: pharmacy.id,
    branchId: view.branch.id,
    form: view.form,
    from: view.from,
    to: view.to,
    q: view.q,
    status: view.status,
  };

  const counts = await registerCounts(db, filter);
  const sheetMode = isSheetForm(view.form) && !view.sheet;
  const rows = sheetMode ? [] : await registerEntryRows(db, filter, view.sheet);
  const sheets = sheetMode ? await registerSheets(db, filter) : [];
  const header =
    view.sheet && rows.length > 0
      ? (
          await sheetHeaders(db, pharmacy.id, pharmacy.timezone, [
            { ...view.sheet, productName: rows[0].productName, batchNumber: rows[0].batchNumber, unit: rows[0].unit },
          ])
        ).get(sheetParam(view.sheet))
      : undefined;

  // The months overview of this form.
  const thisMonth = `${today.slice(0, 7)}-01`;
  const months = Array.from({ length: MONTHS_SHOWN }, (_, i) => {
    const d = new Date(`${thisMonth}T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - i);
    return d.toISOString().slice(0, 10);
  });
  const marks = await printMarks(db, pharmacy.id, view.branch.id, months[months.length - 1]);
  const markOf = new Map(marks.filter((m) => m.form === view.form).map((m) => [m.month, m]));

  // Pharmacists who can check entries in this branch.
  const pharmacists = (
    await db
      .select({ id: users.id, name: users.name, pharmacistLicense: users.pharmacistLicense, pinHash: users.pinHash })
      .from(users)
      .where(
        and(
          eq(users.pharmacyId, pharmacy.id),
          eq(users.isActive, true),
          isNotNull(users.pharmacistLicense),
          ne(users.pharmacistLicense, ""),
          worksInBranch(view.branch.id),
        ),
      )
      .orderBy(asc(users.name))
  )
    .filter(isPharmacist)
    .map((p) => ({ id: p.id, name: p.name, hasPin: p.pinHash !== null }));

  const unchecked = rows.filter((row) => !row.signedAt).length;
  const branchOptions =
    user.role === "admin" && branches.length > 1
      ? branches.filter((b) => b.isActive || b.id === view.branch.id).map((b) => ({ value: b.id, label: b.name }))
      : null;
  const tabHref = (form: RegisterForm) => `/registers?${viewQuery({ ...view, form })}`;
  const sheetQuery: Record<string, string> = view.sheet ? { sheet: sheetParam(view.sheet) } : {};

  return (
    <>
      <PageHeader title={t("registers.title")} description={t("registers.description")}>
        <Link
          href={`/registers/print?${viewQuery(view, { ...sheetQuery, print: "1" })}`}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonClass({ variant: "outline" })}
        >
          <Printer />
          {t("registers.print")}
        </Link>
        <a href={`/registers/export?${viewQuery(view, sheetQuery)}`} className={buttonClass({ variant: "outline" })}>
          <FileSpreadsheet />
          {t("registers.excel")}
        </a>
      </PageHeader>

      <nav className="mb-4 flex flex-wrap gap-2" aria-label={t("registers.title")}>
        {REGISTER_FORMS.map((form) => (
          <Link
            key={form}
            href={tabHref(form)}
            aria-current={form === view.form ? "page" : undefined}
            className={buttonClass({ variant: form === view.form ? "primary" : "outline", size: "sm" })}
          >
            {REGISTER_TITLE[form].code}
            <span className="tabular-nums opacity-80">({f.number(counts.get(form) ?? 0)})</span>
          </Link>
        ))}
      </nav>
      <p className="mb-4 text-sm text-muted-foreground">
        <span className="font-medium text-foreground">{REGISTER_TITLE[view.form].title}</span>
        {" · "}
        {t(FORM_HINT[view.form])}
      </p>

      <Toolbar>
        <DateFilter param="from" label={t("registers.from")} fallback={view.from} max={today} />
        <DateFilter param="to" label={t("registers.to")} fallback={view.to} max={today} />
        <SearchInput placeholder={t("registers.searchProduct")} />
        <FilterSelect
          param="status"
          aria-label={t("registers.status")}
          options={[
            { value: "", label: t("registers.statusAll") },
            { value: "unchecked", label: t("registers.statusUnchecked") },
            { value: "checked", label: t("registers.statusChecked") },
          ]}
        />
        {branchOptions && <FilterSelect param="branch" aria-label={t("branches.current")} options={branchOptions} />}
      </Toolbar>

      <Card className="mb-4 p-4">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
          <BookCheck className="size-4 text-muted-foreground" />
          {t("registers.paperTitle", { code: REGISTER_TITLE[view.form].code })}
        </h2>
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {months.map((month) => {
            const mark = markOf.get(month);
            return (
              <li
                key={month}
                className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm"
              >
                <span className="font-medium">{f.monthLong(month.slice(0, 7))}</span>
                {mark ? (
                  <Badge tone="success" title={mark.markedBy ?? undefined}>
                    {t("registers.signedOn", { date: f.day(mark.signedOn) })}
                  </Badge>
                ) : (
                  <MarkPrintedButton
                    branchId={view.branch.id}
                    form={view.form}
                    month={month.slice(0, 7)}
                    monthLabel={f.monthLong(month.slice(0, 7))}
                    today={today}
                  />
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      {sheetMode ? (
        <SheetList sheets={sheets} view={view} t={t} f={f} />
      ) : (
        <>
          {view.sheet && (
            <div className="mb-4">
              <Link href={`/registers?${viewQuery(view)}`} className={buttonClass({ variant: "ghost", size: "sm" })}>
                <ArrowLeft />
                {t("registers.allSheets")}
              </Link>
              {header && (
                <Card className="mt-2 p-4">
                  <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
                    <Detail label={t("registers.drug")} value={header.productName} />
                    <Detail label={t("registers.manufacturer")} value={header.manufacturer} />
                    <Detail label={t("registers.lot")} value={header.batchNumber ?? UNKNOWN_LOT} />
                    <Detail label={t("registers.packSize")} value={header.packSize} />
                    <Detail label={t("registers.source")} value={header.source} />
                    <Detail
                      label={t("registers.quantityReceived")}
                      value={header.quantityReceived !== null ? `${f.number(header.quantityReceived)} ${header.unit}` : null}
                    />
                    <Detail label={t("registers.dateReceived")} value={header.dateReceived && f.day(header.dateReceived)} />
                  </dl>
                </Card>
              )}
            </div>
          )}
          {rows.length === 0 ? (
            <EmptyState icon={NotebookTabs} title={t(view.form === "ky9" ? "registers.noPurchases" : "registers.noSales")} hint={t("registers.emptyHint")} />
          ) : (
            <>
              <EntryTable rows={rows} form={view.form} t={t} f={f} />
              {unchecked > 0 && (
                <SignEntriesBar
                  branchId={view.branch.id}
                  form={view.form}
                  from={view.from}
                  to={view.to}
                  sheet={view.sheet ? sheetParam(view.sheet) : null}
                  unchecked={unchecked}
                  pharmacists={pharmacists}
                />
              )}
            </>
          )}
        </>
      )}
    </>
  );
}

const FORM_HINT: Record<RegisterForm, MessageKey> = {
  ky9: "registers.ky9Hint",
  ky10: "registers.ky10Hint",
  ky11: "registers.ky11Hint",
  ky12: "registers.ky12Hint",
};

type T = Awaited<ReturnType<typeof getT>>;

function Detail({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium">{value || "—"}</dd>
    </div>
  );
}

function SheetList({
  sheets,
  view,
  t,
  f,
}: {
  sheets: Awaited<ReturnType<typeof registerSheets>>;
  view: Parameters<typeof viewQuery>[0];
  t: T;
  f: Format;
}) {
  if (sheets.length === 0) {
    return <EmptyState icon={NotebookTabs} title={t("registers.noSales")} hint={t("registers.emptyHint")} />;
  }
  return (
    <Table>
      <THead>
        <TR>
          <TH>{t("registers.drug")}</TH>
          <TH>{t("registers.lot")}</TH>
          <TH className="text-right">{t("registers.entries")}</TH>
          <TH className="text-right">{t("registers.sold")}</TH>
          <TH>{t("registers.lastSale")}</TH>
          <TH>{t("registers.status")}</TH>
        </TR>
      </THead>
      <TBody>
        {sheets.map((sheet) => (
          <TR key={sheetParam(sheet)}>
            <TD>
              <Link
                href={`/registers?${viewQuery(view, { sheet: sheetParam(sheet) })}`}
                className="font-medium text-primary hover:underline"
              >
                {sheet.productName}
              </Link>
            </TD>
            <TD>{sheet.batchNumber ?? <span className="text-muted-foreground">{UNKNOWN_LOT}</span>}</TD>
            <TD className="text-right tabular-nums">{f.number(sheet.entries)}</TD>
            <TD className="text-right tabular-nums">
              {f.number(sheet.sold)} {sheet.unit}
            </TD>
            <TD>{f.day(sheet.lastDate)}</TD>
            <TD>
              {sheet.unchecked > 0 ? (
                <Badge tone="warning">{t("registers.uncheckedCount", { count: sheet.unchecked })}</Badge>
              ) : (
                <Badge tone="success">{t("registers.allChecked")}</Badge>
              )}
            </TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}

/** Quantity with its unit; a reversal shows as negative. */
const qty = (row: RegisterRow, f: Format) => `${f.number(row.quantity)} ${row.unit}`;

function EntryTable({ rows, form, t, f }: { rows: RegisterRow[]; form: RegisterForm; t: T; f: Format }) {
  return (
    <Table>
      <THead>
        <TR>
          <TH className="w-8">
            <span className="sr-only">{t("registers.select")}</span>
          </TH>
          <TH className="w-12">{t("registers.no")}</TH>
          <TH>{t("registers.date")}</TH>
          {form === "ky9" && (
            <>
              <TH>{t("registers.seller")}</TH>
              <TH>{t("registers.drug")}</TH>
              <TH>{t("registers.lot")}</TH>
              <TH className="text-right">{t("registers.quantity")}</TH>
              <TH>{t("registers.invoice")}</TH>
            </>
          )}
          {(form === "ky10" || form === "ky11") && (
            <>
              <TH className="text-right">{t("registers.quantitySold")}</TH>
              <TH>{t("registers.buyer")}</TH>
              <TH>{t("registers.note")}</TH>
            </>
          )}
          {form === "ky12" && (
            <>
              <TH>{t("registers.prescriber")}</TH>
              <TH>{t("registers.patient")}</TH>
              <TH>{t("registers.drugAndQuantity")}</TH>
            </>
          )}
          <TH>{t("registers.checkedBy")}</TH>
        </TR>
      </THead>
      <TBody>
        {rows.map((row, index) => (
          <TR key={row.id} className={row.reversesEntryId ? "text-destructive" : undefined}>
            <TD>
              {!row.signedAt && (
                <input
                  type="checkbox"
                  data-register-entry={row.id}
                  aria-label={t("registers.select")}
                  className="size-4 accent-primary"
                />
              )}
            </TD>
            <TD className="tabular-nums">{index + 1}</TD>
            <TD className="whitespace-nowrap">
              <Link href={documentHref(row)} className="hover:underline">
                {f.day(row.entryDate)}
              </Link>
            </TD>
            {form === "ky9" && (
              <>
                <TD>{row.counterpartyName ?? "—"}</TD>
                <TD className="font-medium">{row.productName}</TD>
                <TD>{row.batchNumber ?? <span className="text-muted-foreground">{UNKNOWN_LOT}</span>}</TD>
                <TD className="text-right whitespace-nowrap tabular-nums">{qty(row, f)}</TD>
                <TD>{row.documentNo ?? "—"}</TD>
              </>
            )}
            {(form === "ky10" || form === "ky11") && (
              <>
                <TD className="text-right whitespace-nowrap tabular-nums">{qty(row, f)}</TD>
                <TD>{row.counterpartyName ?? "—"}</TD>
                <TD className="text-sm">
                  {row.reversesEntryId
                    ? t("registers.reversal", { invoice: row.documentNo ?? "" })
                    : row.balanceAfter !== null
                      ? t("registers.left", { count: f.number(row.balanceAfter), unit: row.unit })
                      : "—"}
                </TD>
              </>
            )}
            {form === "ky12" && (
              <>
                <TD>
                  <p className="font-medium">{row.prescriberName}</p>
                  <p className="text-xs text-muted-foreground">
                    {[row.prescriberAddress, row.prescriberLicense].filter(Boolean).join(" · ")}
                  </p>
                </TD>
                <TD>
                  <p className="font-medium">
                    {row.counterpartyName}
                    {row.patientAge && (
                      <span className="font-normal text-muted-foreground"> · {t("registers.age", { age: row.patientAge })}</span>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">{row.counterpartyAddress}</p>
                </TD>
                <TD>
                  {row.productName} · <span className="whitespace-nowrap tabular-nums">{qty(row, f)}</span>
                  {row.reversesEntryId && (
                    <p className="text-xs">{t("registers.reversal", { invoice: row.documentNo ?? "" })}</p>
                  )}
                </TD>
              </>
            )}
            <TD className="text-sm">
              {row.signedAt ? (
                <span>
                  {row.signedBy}
                  <span className="block text-xs text-muted-foreground">{f.dateTime(row.signedAt)}</span>
                </span>
              ) : (
                <Badge tone="warning">{t("registers.notChecked")}</Badge>
              )}
            </TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}

function documentHref(row: RegisterRow): string {
  if (row.sourceType === "sale_item") return `/sales/${row.documentId}`;
  if (row.sourceType === "transfer_item") return `/transfers/${row.documentId}`;
  return `/purchases/${row.documentId}`;
}
