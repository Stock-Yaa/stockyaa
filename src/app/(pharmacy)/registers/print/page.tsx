import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/ui/page";
import { getDb } from "@/db";
import type { RegisterForm } from "@/db/schema";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { todayInTimezone } from "@/lib/dates";
import { pageTitle } from "@/lib/metadata";
import {
  canOpenRegisters,
  pharmacistsOf,
  registerEntryRows,
  registerSheets,
  sheetHeaders,
  sheetParam,
  type RegisterRow,
  type SheetHeader,
} from "@/lib/register-queries";
import {
  EMPTY_REGISTER_LINE,
  REGISTER_TITLE,
  UNKNOWN_LOT,
  balanceNote,
  isSheetForm,
  reversalNote,
  thaiDate,
  thaiLongDate,
} from "@/lib/register-rules";
import { PrintButton } from "../../sales/[id]/print-button";
import { resolveRegisterView, viewQuery, type RegisterParams } from "../view";

export const generateMetadata = pageTitle("registers.printTitle");

// The forms with many columns print across the page.
const LANDSCAPE: readonly RegisterForm[] = ["ky9", "ky12"];

// On paper: black on white, with the page number in the bottom corner.
const PAPER =
  "print:[--card:#fff] print:[--card-foreground:#000] print:[--foreground:#000] " +
  "print:[--muted-foreground:#000] print:[--border:#000]";

/**
 * A ข.ย. register in the official layout (Thai only, A4): the columns of the
 * FDA's forms, an empty signature column wide enough to sign in, and the
 * pharmacist on duty under the table. ข.ย.10 and 11 print one sheet per
 * product and lot. A period without entries prints the form with one line
 * saying so, as the law expects.
 */
export default async function RegisterPrintPage({
  searchParams,
}: {
  searchParams: Promise<RegisterParams & { print?: string }>;
}) {
  const { user, pharmacy, branch, branches } = await requirePharmacy();
  const [t, db, params] = await Promise.all([getT(), getDb(), searchParams]);
  if (!canOpenRegisters(user)) {
    return <EmptyState title={t("registers.notAllowed")} hint={t("registers.notAllowedHint")} />;
  }
  const today = todayInTimezone(pharmacy.timezone);
  const view = resolveRegisterView(params, { user, branch, branches, today });
  const shown = branches.find((b) => b.id === view.branch.id) ?? branch;
  const filter = {
    pharmacyId: pharmacy.id,
    branchId: shown.id,
    form: view.form,
    from: view.from,
    to: view.to,
    q: view.q,
    status: view.status,
  };

  const heading = {
    form: view.form,
    pharmacy: pharmacy.name,
    // A single branch named like the pharmacy is not repeated.
    branch: shown.name.trim().toLowerCase() === pharmacy.name.trim().toLowerCase() ? "" : shown.name,
    license: shown.licenseNumber || pharmacy.licenseNumber || "",
    address: shown.address || pharmacy.address || "",
    period: `${thaiLongDate(view.from)} ถึง ${thaiLongDate(view.to)}`,
  };

  let body: React.ReactNode;
  if (isSheetForm(view.form)) {
    const sheets = view.sheet
      ? [view.sheet]
      : (await registerSheets(db, filter)).map((s) => ({ productId: s.productId, batchId: s.batchId }));
    const sheetRows = await Promise.all(sheets.map((sheet) => registerEntryRows(db, filter, sheet)));
    const withRows = sheets
      .map((sheet, i) => ({ sheet, rows: sheetRows[i] }))
      .filter((s) => s.rows.length > 0);
    const headers = await sheetHeaders(
      db,
      pharmacy.id,
      pharmacy.timezone,
      withRows.map(({ sheet, rows }) => ({
        ...sheet,
        productName: rows[0].productName,
        batchNumber: rows[0].batchNumber,
        unit: rows[0].unit,
      })),
    );
    body =
      withRows.length === 0 ? (
        <SheetPaper heading={heading} header={null} rows={[]} />
      ) : (
        withRows.map(({ sheet, rows }, index) => (
          <SheetPaper
            key={sheetParam(sheet)}
            heading={heading}
            header={headers.get(sheetParam(sheet)) ?? null}
            rows={rows}
            breakBefore={index > 0}
          />
        ))
      );
  } else {
    const rows = await registerEntryRows(db, filter);
    body = view.form === "ky9" ? <Ky9Paper heading={heading} rows={rows} /> : <Ky12Paper heading={heading} rows={rows} />;
  }

  const landscape = LANDSCAPE.includes(view.form);
  return (
    <>
      <style>{`@page { size: A4 ${landscape ? "landscape" : "portrait"}; margin: 10mm 10mm 14mm; @bottom-right { content: "หน้า " counter(page) " / " counter(pages); font-size: 9pt; } }`}</style>
      <PageHeader title={`${REGISTER_TITLE[view.form].code} ${REGISTER_TITLE[view.form].title}`} description={t("registers.printHint")}>
        <Link href={`/registers?${viewQuery(view, view.sheet ? { sheet: sheetParam(view.sheet) } : {})}`} className={buttonClass({ variant: "ghost" })}>
          <ArrowLeft />
          {t("common.back")}
        </Link>
        <PrintButton auto={params.print === "1"} />
      </PageHeader>
      <div lang="th" className={`text-[11pt] leading-snug ${PAPER}`}>
        {body}
      </div>
    </>
  );
}

type Heading = {
  form: RegisterForm;
  pharmacy: string;
  branch: string;
  license: string;
  address: string;
  period: string;
};

function Paper({ breakBefore = false, children }: { breakBefore?: boolean; children: React.ReactNode }) {
  return (
    <article
      className={`mx-auto mb-6 w-full max-w-[297mm] rounded-xl border border-border bg-card p-6 text-card-foreground shadow-xs print:mb-0 print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none ${breakBefore ? "print:break-before-page" : ""}`}
    >
      {children}
    </article>
  );
}

/** Title block, repeated at the top of every printed page through the table head. */
function HeadingRow({ heading, columns }: { heading: Heading; columns: number }) {
  const { code, title } = REGISTER_TITLE[heading.form];
  return (
    <tr>
      <th colSpan={columns} className="border-0 pb-3 text-left font-normal">
        <p className="text-right font-semibold">{code}</p>
        <p className="text-center text-base font-bold">{title}</p>
        <p className="mt-1 text-center">
          ชื่อสถานที่ขายยา {heading.pharmacy}
          {heading.branch && <> สาขา {heading.branch}</>} ใบอนุญาตเลขที่ {heading.license || "................"}
        </p>
        {heading.address && <p className="text-center">ที่ตั้ง {heading.address}</p>}
        <p className="text-center">ระหว่างวันที่ {heading.period}</p>
      </th>
    </tr>
  );
}

const cell = "border border-[var(--border)] px-1.5 py-1 align-top";
const headCell = `${cell} text-center align-middle font-semibold`;
// Room to sign by hand on every line.
const signCell = `${cell} w-[38mm]`;
const rowHeight = "h-[9mm]";

function EmptyLine({ columns, form }: { columns: number; form: RegisterForm }) {
  return (
    <tr className={rowHeight}>
      <td className={cell} />
      <td colSpan={columns - 1} className={`${cell} text-center`}>
        {EMPTY_REGISTER_LINE[form]}
      </td>
    </tr>
  );
}

/** "ผู้มีหน้าที่ปฏิบัติการ: name ใบอนุญาตเลขที่ …" for each pharmacist of the entries, or blanks to fill in. */
function PharmacistLine({ rows }: { rows: RegisterRow[] }) {
  const people = pharmacistsOf(rows);
  return (
    <div className="mt-4 space-y-1">
      {(people.length > 0 ? people : [null]).map((p, i) => (
        <p key={p ? p.name : i}>
          ผู้มีหน้าที่ปฏิบัติการ: {p ? p.name : "...................................................."}
          {"  "}ใบอนุญาตเลขที่ {p?.license || "...................."}
        </p>
      ))}
    </div>
  );
}

const quantity = (row: RegisterRow) => `${row.quantity.toLocaleString("en-US")} ${row.unit}`;

function Ky9Paper({ heading, rows }: { heading: Heading; rows: RegisterRow[] }) {
  const columns = 8;
  return (
    <Paper>
      <table className="w-full border-collapse">
        <thead>
          <HeadingRow heading={heading} columns={columns} />
          <tr>
            <th className={`${headCell} w-[12mm]`}>ลำดับที่</th>
            <th className={`${headCell} w-[24mm]`}>วัน เดือน ปี ที่ซื้อ</th>
            <th className={headCell}>ชื่อผู้ขาย</th>
            <th className={headCell}>ชื่อยา</th>
            <th className={`${headCell} w-[30mm]`}>เลขที่หรืออักษรของครั้งที่ผลิต</th>
            <th className={`${headCell} w-[26mm]`}>จำนวน/ปริมาณ</th>
            <th className={`${headCell} w-[38mm]`}>ลายมือชื่อผู้มีหน้าที่ปฏิบัติการ</th>
            <th className={`${headCell} w-[30mm]`}>หมายเหตุ</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <EmptyLine columns={columns} form="ky9" />
          ) : (
            rows.map((row, i) => (
              <tr key={row.id} className={`${rowHeight} break-inside-avoid`}>
                <td className={`${cell} text-center`}>{i + 1}</td>
                <td className={`${cell} text-center whitespace-nowrap`}>{thaiDate(row.entryDate)}</td>
                <td className={cell}>{row.counterpartyName ?? ""}</td>
                <td className={cell}>{row.productName}</td>
                <td className={`${cell} text-center`}>{row.batchNumber || UNKNOWN_LOT}</td>
                <td className={`${cell} text-right whitespace-nowrap`}>{quantity(row)}</td>
                <td className={signCell} />
                <td className={cell}>{row.reversesEntryId ? reversalNote(row.documentNo) : (row.documentNo ?? "")}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
      <PharmacistLine rows={rows} />
    </Paper>
  );
}

function SheetPaper({
  heading,
  header,
  rows,
  breakBefore,
}: {
  heading: Heading;
  header: SheetHeader | null;
  rows: RegisterRow[];
  breakBefore?: boolean;
}) {
  const columns = 6;
  const field = (label: string, value: string | null | undefined) => (
    <span className="mr-4 inline-block">
      {label} <span className="font-semibold">{value || "................"}</span>
    </span>
  );
  return (
    <Paper breakBefore={breakBefore}>
      <table className="w-full border-collapse">
        <thead>
          <HeadingRow heading={heading} columns={columns} />
          <tr>
            <th colSpan={columns} className="border-0 pb-2 text-left font-normal">
              <p>
                {field("ชื่อยา", header?.productName)}
                {field("ชื่อผู้ผลิต/ผู้นำเข้า", header?.manufacturer)}
              </p>
              <p>
                {field("เลขที่หรืออักษรของครั้งที่ผลิต", header ? header.batchNumber || UNKNOWN_LOT : null)}
                {field("ขนาดบรรจุ", header?.packSize)}
              </p>
              <p>
                {field("ได้มาจาก", header?.source)}
                {field(
                  "จำนวนรับ",
                  header?.quantityReceived != null ? `${header.quantityReceived.toLocaleString("en-US")} ${header.unit}` : null,
                )}
                {field("วันที่รับ", header?.dateReceived ? thaiDate(header.dateReceived) : null)}
              </p>
            </th>
          </tr>
          <tr>
            <th className={`${headCell} w-[12mm]`}>ลำดับที่</th>
            <th className={`${headCell} w-[24mm]`}>วัน เดือน ปี ที่ขาย</th>
            <th className={`${headCell} w-[28mm]`}>จำนวน/ปริมาณที่ขาย</th>
            <th className={headCell}>ชื่อ-สกุล ผู้ซื้อ</th>
            <th className={`${headCell} w-[38mm]`}>ลายมือชื่อผู้มีหน้าที่ปฏิบัติการ</th>
            <th className={`${headCell} w-[34mm]`}>หมายเหตุ</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <EmptyLine columns={columns} form={heading.form} />
          ) : (
            rows.map((row, i) => (
              <tr key={row.id} className={`${rowHeight} break-inside-avoid`}>
                <td className={`${cell} text-center`}>{i + 1}</td>
                <td className={`${cell} text-center whitespace-nowrap`}>{thaiDate(row.entryDate)}</td>
                <td className={`${cell} text-right whitespace-nowrap`}>{quantity(row)}</td>
                <td className={cell}>{row.counterpartyName ?? ""}</td>
                <td className={signCell} />
                <td className={cell}>
                  {row.reversesEntryId && <p>{reversalNote(row.documentNo)}</p>}
                  {row.balanceAfter !== null && balanceNote(row.balanceAfter, row.unit)}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
      <PharmacistLine rows={rows} />
    </Paper>
  );
}

function Ky12Paper({ heading, rows }: { heading: Heading; rows: RegisterRow[] }) {
  const columns = 10;
  return (
    <Paper>
      <table className="w-full border-collapse text-[10pt]">
        <thead>
          <HeadingRow heading={heading} columns={columns} />
          <tr>
            <th rowSpan={2} className={`${headCell} w-[11mm]`}>ลำดับที่</th>
            <th rowSpan={2} className={`${headCell} w-[22mm]`}>วัน เดือน ปี ที่ขายยา</th>
            <th colSpan={2} className={headCell}>ผู้สั่งยา</th>
            <th colSpan={3} className={headCell}>ผู้ใช้ยา</th>
            <th rowSpan={2} className={headCell}>ชื่อยา และจำนวน/ปริมาณ</th>
            <th rowSpan={2} className={`${headCell} w-[34mm]`}>ลายมือชื่อผู้มีหน้าที่ปฏิบัติการ</th>
            <th rowSpan={2} className={`${headCell} w-[26mm]`}>หมายเหตุ</th>
          </tr>
          <tr>
            <th className={headCell}>ชื่อ-สกุล</th>
            <th className={headCell}>ที่อยู่หรือที่ทำงาน</th>
            <th className={headCell}>ชื่อ-สกุล</th>
            <th className={`${headCell} w-[12mm]`}>อายุ</th>
            <th className={headCell}>ที่อยู่</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <EmptyLine columns={columns} form="ky12" />
          ) : (
            rows.map((row, i) => (
              <tr key={row.id} className={`${rowHeight} break-inside-avoid`}>
                <td className={`${cell} text-center`}>{i + 1}</td>
                <td className={`${cell} text-center whitespace-nowrap`}>{thaiDate(row.entryDate)}</td>
                <td className={cell}>
                  {row.prescriberName}
                  {row.prescriberLicense && <span className="block text-[9pt]">{row.prescriberLicense}</span>}
                </td>
                <td className={cell}>{row.prescriberAddress}</td>
                <td className={cell}>{row.counterpartyName}</td>
                <td className={`${cell} text-center`}>{row.patientAge}</td>
                <td className={cell}>{row.counterpartyAddress}</td>
                <td className={cell}>
                  {row.productName} <span className="whitespace-nowrap">{quantity(row)}</span>
                </td>
                <td className={cell} />
                <td className={cell}>{row.reversesEntryId ? reversalNote(row.documentNo) : (row.documentNo ?? "")}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
      <PharmacistLine rows={rows} />
    </Paper>
  );
}
