import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { requirePharmacy } from "@/lib/auth";
import type { CsvCell } from "@/lib/csv";
import { todayInTimezone } from "@/lib/dates";
import { canOpenRegisters, registerEntryRows } from "@/lib/register-queries";
import { UNKNOWN_LOT, balanceNote, reversalNote, thaiDate } from "@/lib/register-rules";
import { xlsxResponse } from "@/lib/xlsx";
import { resolveRegisterView } from "../view";

/**
 * Excel of the register shown on the page (same form, period, branch and
 * filters), in the official columns, Thai like the forms. ข.ย.10 and 11 list
 * every sheet's entries with the drug and lot as columns.
 */
export async function GET(request: Request) {
  const { user, pharmacy, branch, branches } = await requirePharmacy();
  if (!canOpenRegisters(user)) notFound();
  const db = await getDb();
  const url = new URL(request.url);
  const params = Object.fromEntries(url.searchParams);
  const view = resolveRegisterView(params, {
    user,
    branch,
    branches,
    today: todayInTimezone(pharmacy.timezone),
  });
  const rows = await registerEntryRows(
    db,
    {
      pharmacyId: pharmacy.id,
      branchId: view.branch.id,
      form: view.form,
      from: view.from,
      to: view.to,
      q: view.q,
      status: view.status,
    },
    view.sheet,
  );
  const checked = (row: (typeof rows)[number]) =>
    row.signedAt ? `${row.signedBy ?? ""} ${row.signedAt.toISOString().slice(0, 10)}`.trim() : "";

  let table: CsvCell[][];
  if (view.form === "ky9") {
    table = [
      ["ลำดับที่", "วัน เดือน ปี ที่ซื้อ", "ชื่อผู้ขาย", "ชื่อยา", "เลขที่หรืออักษรของครั้งที่ผลิต", "จำนวน", "หน่วย", "หมายเหตุ", "ตรวจแล้วโดย"],
      ...rows.map((row, i): CsvCell[] => [
        i + 1,
        thaiDate(row.entryDate),
        row.counterpartyName ?? "",
        row.productName,
        row.batchNumber || UNKNOWN_LOT,
        row.quantity,
        row.unit,
        row.reversesEntryId ? reversalNote(row.documentNo) : (row.documentNo ?? ""),
        checked(row),
      ]),
    ];
  } else if (view.form === "ky12") {
    table = [
      [
        "ลำดับที่",
        "วัน เดือน ปี ที่ขายยา",
        "ผู้สั่งยา ชื่อ-สกุล",
        "ผู้สั่งยา ที่อยู่หรือที่ทำงาน",
        "เลขที่ใบอนุญาตผู้สั่งยา",
        "ผู้ใช้ยา ชื่อ-สกุล",
        "อายุ",
        "ที่อยู่",
        "ชื่อยา",
        "จำนวน",
        "หน่วย",
        "หมายเหตุ",
        "ตรวจแล้วโดย",
      ],
      ...rows.map((row, i): CsvCell[] => [
        i + 1,
        thaiDate(row.entryDate),
        row.prescriberName ?? "",
        row.prescriberAddress ?? "",
        row.prescriberLicense ?? "",
        row.counterpartyName ?? "",
        row.patientAge ?? "",
        row.counterpartyAddress ?? "",
        row.productName,
        row.quantity,
        row.unit,
        row.reversesEntryId ? reversalNote(row.documentNo) : (row.documentNo ?? ""),
        checked(row),
      ]),
    ];
  } else {
    table = [
      ["ลำดับที่", "ชื่อยา", "เลขที่หรืออักษรของครั้งที่ผลิต", "ผู้ผลิต/ผู้นำเข้า", "วัน เดือน ปี ที่ขาย", "จำนวน", "หน่วย", "ชื่อ-สกุล ผู้ซื้อ", "หมายเหตุ", "บิล", "ตรวจแล้วโดย"],
      ...rows.map((row, i): CsvCell[] => [
        i + 1,
        row.productName,
        row.batchNumber || UNKNOWN_LOT,
        row.manufacturer ?? "",
        thaiDate(row.entryDate),
        row.quantity,
        row.unit,
        row.counterpartyName ?? "",
        [row.reversesEntryId ? reversalNote(row.documentNo) : "", row.balanceAfter !== null ? balanceNote(row.balanceAfter, row.unit) : ""]
          .filter(Boolean)
          .join(" "),
        row.documentNo ?? "",
        checked(row),
      ]),
    ];
  }
  return xlsxResponse(`${view.form}-${view.from}-${view.to}.xlsx`, table, { sheetName: view.form.toUpperCase() });
}
