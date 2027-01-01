import { Sarabun } from "next/font/google";
import { barsPath, encodeBarcode } from "@/lib/barcode";
import {
  BARCODE_SIDE_MM,
  barWidth,
  namePt,
  pagesOf,
  pricePt,
  sheetLayout,
  tagScale,
  type TagSize,
} from "@/lib/shelf-tags";

/*
 * The printed shelf price tag, as on the client's sample page of 26 December
 * 2026: name, large price, unit in Thai and English, barcode and print date.
 * Sizes are mm and pt at 50 × 30 mm; --s scales them to another tag size. Black
 * on white only: the colours are paper, not theme.
 */

const sarabun = Sarabun({
  subsets: ["latin", "thai"],
  weight: ["500", "700", "800"],
  preload: false,
});

/** Loads every weight in both scripts: text that is hidden until it prints does not load its font. */
export function loadTagFonts(): Promise<unknown> {
  return Promise.all(
    [500, 700, 800].map((weight) => document.fonts.load(`${weight} 12px ${sarabun.style.fontFamily}`, "฿0Aก")),
  );
}

export const TAG_CSS = `
.tag { position: relative; box-sizing: border-box; overflow: hidden; background: #fff; color: #000; font-weight: 500; line-height: 1; }
.tag.cut { outline: 0.2mm solid #999; outline-offset: -0.1mm; }
.tag > * { position: absolute; margin: 0; }
.tag .name { left: calc(2.4mm * var(--s)); right: calc(2.4mm * var(--s)); top: calc(1.2mm * var(--s)); height: calc(8.8mm * var(--s));
  display: flex; align-items: center; font-weight: 700; line-height: calc(4.2mm * var(--s)); }
.tag .name span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere;
  /* Room for what hangs below and above a line (g, ญ, tone marks), which would be cut off. */
  padding: calc(0.5mm * var(--s)) 0; margin: calc(-0.5mm * var(--s)) 0; }
.tag .price { left: calc(2.4mm * var(--s)); top: calc(8.8mm * var(--s)); font-size: calc(29pt * var(--s)); white-space: nowrap; }
.tag .price small { font-size: calc(17pt * var(--s)); font-weight: 700; }
.tag .price b { font-weight: 800; }
.tag .unit { right: calc(2.4mm * var(--s)); top: calc(11.5mm * var(--s)); height: calc(6.9mm * var(--s)); max-width: calc(15mm * var(--s));
  display: flex; flex-direction: column; justify-content: flex-end; text-align: right; font-size: calc(8pt * var(--s)); line-height: calc(3.44mm * var(--s)); overflow-wrap: anywhere; }
.tag .bars { left: ${BARCODE_SIDE_MM}mm; top: calc(20mm * var(--s)); height: calc(6.3mm * var(--s)); display: block; }
.tag .code, .tag .date { top: calc(26.7mm * var(--s)); font-size: calc(6pt * var(--s)); white-space: nowrap; }
.tag .code { left: ${BARCODE_SIDE_MM}mm; text-align: center; letter-spacing: 0.04em; }
.tag .date { right: calc(2.4mm * var(--s)); }
.tag-sheet { position: relative; width: 210mm; height: 296.5mm; overflow: hidden; background: #fff; color: #000; }
.tag-sheet + .tag-sheet, .tag-one + .tag-one { break-before: page; }
.tag-sheet .scale { position: absolute; left: 7mm; top: 5mm; margin: 0; font-size: 8.5pt; font-weight: 500; line-height: 4mm; }
.tag-sheet .ruler { position: absolute; right: 7mm; top: 7mm; width: 50mm; height: 4.2mm; box-sizing: border-box; border: 0.27mm solid #000; border-top: 0;
  text-align: center; font-size: 8pt; font-weight: 500; line-height: 3.4mm; }
.tag-sheet .grid-tags { position: absolute; display: grid; }
`;

export type TagContent = {
  name: string;
  price: { symbol: string; amount: string };
  /** "ต่อขวด", "per bottle". */
  unitLines: string[];
  barcode: string | null;
  /** As printed: 26/12/26. */
  date: string;
};

export function ShelfTag({
  tag,
  size,
  printer,
  cut = false,
}: {
  tag: TagContent;
  size: TagSize;
  /** Paper or a label printer: decides the width of the bars. */
  printer: "a4" | "sticker";
  /** Draw the line to cut along. */
  cut?: boolean;
}) {
  const code = encodeBarcode(tag.barcode);
  const barMm = code && barWidth(code.modules.length, size, printer);
  const barsMm = code && barMm ? code.modules.length * barMm : null;
  return (
    <div
      className={`tag ${sarabun.className}${cut ? " cut" : ""}`}
      style={{ width: `${size.widthMm}mm`, height: `${size.heightMm}mm`, ["--s" as string]: tagScale(size) }}
    >
      <p className="name" style={{ fontSize: `calc(${namePt(tag.name)}pt * var(--s))` }}>
        <span>{tag.name}</span>
      </p>
      <p className="price">
        <small>{tag.price.symbol}</small>
        <b style={{ fontSize: `calc(${pricePt(tag.price.amount)}pt * var(--s))` }}>{tag.price.amount}</b>
      </p>
      <div className="unit">
        {tag.unitLines.map((line) => (
          <span key={line}>{line}</span>
        ))}
      </div>
      {code && barsMm !== null && (
        <svg
          className="bars"
          style={{ width: `${barsMm}mm` }}
          viewBox={`0 0 ${code.modules.length} 1`}
          preserveAspectRatio="none"
          shapeRendering="crispEdges"
          aria-hidden
        >
          <path d={barsPath(code.modules)} fill="#000" />
        </svg>
      )}
      {tag.barcode && (
        <span className="code" style={barsMm === null ? undefined : { width: `${barsMm}mm` }}>
          {tag.barcode}
        </span>
      )}
      <span className="date">{tag.date}</span>
    </div>
  );
}

/** A4 pages of tags to cut out, each with the scale reminder and a 5 cm ruler to check it. */
export function TagSheets({
  tags,
  size,
  scaleLines,
  ruler,
}: {
  tags: (TagContent & { id: string })[];
  size: TagSize;
  /** "Print at 100%…" in each language. */
  scaleLines: string[];
  ruler: string;
}) {
  const layout = sheetLayout(size);
  return pagesOf(tags, layout.perPage).map((page) => (
    <div key={page[0].id} className={`tag-sheet ${sarabun.className}`}>
      <p className="scale">
        {scaleLines.map((line) => (
          <span key={line} className="block">
            {line}
          </span>
        ))}
      </p>
      <div className="ruler">{ruler}</div>
      <div
        className="grid-tags"
        style={{
          left: `${layout.leftMm}mm`,
          top: `${layout.topMm}mm`,
          gridTemplateColumns: `repeat(${layout.columns}, ${size.widthMm}mm)`,
          gridAutoRows: `${size.heightMm}mm`,
        }}
      >
        {page.map((tag) => (
          <ShelfTag key={tag.id} tag={tag} size={size} printer="a4" cut />
        ))}
      </div>
    </div>
  ));
}

/** One tag per page of its own size, for a sticker printer. */
export function TagStickers({ tags, size }: { tags: (TagContent & { id: string })[]; size: TagSize }) {
  return tags.map((tag) => (
    <div key={tag.id} className="tag-one">
      <ShelfTag tag={tag} size={size} printer="sticker" />
    </div>
  ));
}
