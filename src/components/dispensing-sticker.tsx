"use client";

import { useCallback, useState } from "react";
import {
  PRESET_SPECS,
  blankLabelContent,
  slotBoxes,
  type LabelContent,
  type LabelSize,
  type LabelTemplate,
  type PresetSpec,
  type Slot,
  type SlotBox,
  type StickerWords,
} from "@/lib/label-layout";

export type { StickerWords };

/*
 * The printed dispensing sticker, from the client's reference design
 * (stockyaa-label-design.html): sizes in mm, type in pt, black on white only,
 * because label printers are thermal and print no grey or colour. The colours
 * here are paper, not theme, so they do not follow dark mode.
 *
 * The layout is fixed: every section always prints, and an empty field prints
 * its caption and a line to write on. Each template is its own layout over the
 * same label data (STICKER_TEMPLATES); a new one is added there.
 */

/**
 * What may be left out when the content does not fit, in the client's order:
 * 1 logo, 2 + Thai name, 3 + second warning. The legal items never are.
 */
export type DropLevel = 0 | 1 | 2 | 3;

const ICON: Record<Slot, React.ReactNode> = {
  morning: <path d="M3 18h18M7 18a5 5 0 0 1 10 0M12 4v6M9 7l3-3 3 3" />,
  noon: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" />
    </>
  ),
  evening: <path d="M3 18h18M7 18a5 5 0 0 1 10 0M12 10V4M9 7l3 3 3-3" />,
  bedtime: <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />,
};

export const STICKER_CSS = `
.dl { background: #fff; color: #000; border: 0.2mm solid #000; box-sizing: border-box; overflow: hidden;
  display: flex; flex-direction: column; line-height: 1.25; }
.dl p { margin: 0; }
.dl .hd { display: flex; align-items: center; gap: 1.5mm; border-bottom: 0.3mm solid #000; padding-bottom: 0.8mm; }
.dl .logo { flex: none; width: var(--logo); height: var(--logo); display: flex; align-items: center; justify-content: center; }
.dl .logo img { max-width: 100%; max-height: 100%; object-fit: contain; }
.dl .hd-text { min-width: 0; flex: 1; }
.dl .shop { font-size: var(--f-shop); font-weight: 700; }
.dl .small { font-size: var(--f-small); }
.dl .name { font-size: var(--f-name); font-weight: 700; }
.dl .txt { font-size: var(--f-txt); }
.dl .dir { font-size: var(--f-dir); font-weight: 700; }
.dl .dir2 { font-size: var(--f-dir2); }
.dl .body { display: flex; flex-direction: column; gap: var(--gap); padding-top: var(--gap); flex: none; }
.dl.cols .body { flex-direction: row; gap: 2mm; }
.dl.cols .who { flex: 0 0 38%; min-width: 0; }
.dl.cols .how { flex: 1; min-width: 0; }
.dl.stack .how { border-top: 0.2mm solid #000; padding-top: var(--gap); }
.dl .who .row { display: flex; justify-content: space-between; gap: 2mm; }
.dl.cols .who .row { display: block; }
.dl .grow { flex: 1; min-width: 0; }
.dl .clamp2 { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.dl .fills { display: flex; gap: 1.5mm; align-items: baseline; }
.dl .fill { display: flex; flex-wrap: wrap; flex: 1 1 auto; align-items: baseline; column-gap: 1mm; min-width: 0; }
.dl .fill .cap { font-weight: 400; font-size: var(--f-small); white-space: nowrap; }
.dl .line { flex: 1; min-width: 8mm; height: 0.8em; border-bottom: 0.2mm solid #000; }
.dl .slots { display: flex; gap: 1mm; margin-top: 1mm; }
.dl .slot { flex: 1; min-width: 0; border: 0.3mm solid #000; border-radius: 1mm; text-align: center; padding: 0.4mm 0; }
.dl .slot.off { border: 0.2mm dashed #000; }
.dl .slot svg { width: var(--icon); height: var(--icon); display: block; margin: 0 auto; }
.dl .slot span { display: block; font-size: var(--f-slot); }
.dl .slot b { display: block; font-size: var(--f-num); font-weight: 700; }
.dl .slot.inline { display: flex; justify-content: center; align-items: center; gap: 1.2mm; padding: 0.6mm 0; }
.dl .slot.inline b.empty { min-width: 3mm; }
.dl .warn { font-size: var(--f-small); padding-top: var(--gap); }
.dl .ft { margin-top: auto; border-top: 0.3mm solid #000; padding-top: 0.8mm; display: flex; align-items: baseline; gap: 1.5mm; font-size: var(--f-small); }
.dl.standard { padding: 2mm 2.5mm; --logo: 6mm; --gap: 0.8mm; --icon: 3mm;
  --f-shop: 8pt; --f-small: 6.5pt; --f-name: 8pt; --f-txt: 7pt; --f-dir: 9.5pt; --f-dir2: 8pt; --f-slot: 6pt; --f-num: 9pt; }
.dl.compact { padding: 2mm 2.5mm; --logo: 0mm; --gap: 0.8mm; --icon: 0mm;
  --f-shop: 8pt; --f-small: 6.5pt; --f-name: 8pt; --f-txt: 7pt; --f-dir: 10pt; --f-dir2: 8pt; --f-slot: 7pt; --f-num: 8.5pt; }
.dl.large { padding: 3mm; --logo: 9mm; --gap: 1.4mm; --icon: 4.5mm;
  --f-shop: 10pt; --f-small: 7.5pt; --f-name: 10pt; --f-txt: 8.5pt; --f-dir: 13pt; --f-dir2: 10pt; --f-slot: 7.5pt; --f-num: 12pt; }
.dl.xl { padding: 3mm 3.5mm; --logo: 9mm; --gap: 1.1mm; --icon: 4mm;
  --f-shop: 10.5pt; --f-small: 8pt; --f-name: 10.5pt; --f-txt: 9pt; --f-dir: 14pt; --f-dir2: 10.5pt; --f-slot: 8pt; --f-num: 11pt; }
@media print { .dl { border: none; } }
`;

const lines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

const filled = (value: string | null | undefined) => !!value?.trim();

/**
 * An empty field as printed: its caption, then a line to write on. In a narrow
 * column the line goes under the caption, the width of the column.
 */
function Fill({ caption }: { caption?: string }) {
  return (
    <span className="fill" data-blank>
      {caption && <span className="cap">{caption}</span>}
      <span className="line" />
    </span>
  );
}

/** What every layout gets: the label data and how much has been dropped to fit. */
type LayoutProps = {
  content: LabelContent;
  spec: PresetSpec;
  words: StickerWords;
  level: DropLevel;
};

function Header({ content, spec, words, level }: LayoutProps) {
  const showLogo = spec.logo && !!content.logo && level < 1;
  const address = filled(content.pharmacyAddress);
  const phone = filled(content.pharmacyPhone);
  return (
    <div className="hd">
      {showLogo && (
        <div className="logo">
          {/* A data URL made at upload; next/image adds nothing for it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={content.logo!} alt="" />
        </div>
      )}
      <div className="hd-text">
        <p className="shop">{filled(content.pharmacyName) ? content.pharmacyName : <Fill caption={words.fields.pharmacy} />}</p>
        {address && phone ? (
          <p className="small">
            {content.pharmacyAddress} · {content.pharmacyPhone}
          </p>
        ) : (
          <p className="small fills">
            {address ? <span>{content.pharmacyAddress}</span> : <Fill caption={words.fields.address} />}
            {phone ? <span>{content.pharmacyPhone}</span> : <Fill caption={words.fields.phone} />}
          </p>
        )}
      </div>
    </div>
  );
}

function Footer({ content, words }: LayoutProps) {
  const name = filled(content.pharmacistName);
  const license = filled(content.pharmacistLicense);
  return (
    <div className="ft">
      {name && license ? (
        <span>
          {content.pharmacistName} {words.licensePrefix}
          {content.pharmacistLicense} {words.signature}
        </span>
      ) : (
        <>
          {name ? <span>{content.pharmacistName}</span> : <Fill caption={words.fields.pharmacist} />}
          {license ? (
            <span>
              {words.licensePrefix}
              {content.pharmacistLicense}
            </span>
          ) : (
            <Fill caption={words.licensePrefix.trim()} />
          )}
          <span>{words.signature}</span>
        </>
      )}
      <span className="line" />
    </div>
  );
}

function PatientRow({ content, words }: LayoutProps) {
  return (
    <div className="row">
      {filled(content.patientName) ? (
        <p className="name">{content.patientName}</p>
      ) : (
        <p className="name grow">
          <Fill caption={words.fields.patient} />
        </p>
      )}
      {filled(content.date) ? (
        <p className="small">{content.date}</p>
      ) : (
        <p className="small grow">
          <Fill caption={words.fields.date} />
        </p>
      )}
    </div>
  );
}

function Drug({ content, spec, words, level }: LayoutProps) {
  const name = filled(content.drugName);
  const strength = content.noStrength || filled(content.strength);
  if (!name && !strength) {
    return (
      <p className="name">
        <Fill caption={words.fields.drug} />
      </p>
    );
  }
  if (!name || !strength) {
    return (
      <p className="name fills">
        {name ? <span>{content.drugName}</span> : <Fill caption={words.fields.drugName} />}
        {strength ? <span>{content.strength}</span> : <Fill caption={words.fields.strength} />}
      </p>
    );
  }
  const showThai = spec.thaiName && content.language === "th" && !!content.thaiName && level < 2;
  return (
    <p className="name clamp2" data-clamp>
      {content.drugName} {content.noStrength ? "" : content.strength}
      {showThai && <span style={{ fontWeight: 400 }}> ({content.thaiName})</span>}
    </p>
  );
}

/** Patient, date, medicine, quantity and what it is used for. */
function Who(props: LayoutProps) {
  const { content, words } = props;
  return (
    <div className="who">
      <PatientRow {...props} />
      <Drug {...props} />
      <p className="small">
        {filled(content.quantity) ? `${words.quantity} ${content.quantity}` : <Fill caption={words.quantity} />}
      </p>
      {filled(content.indication) ? (
        <p className="txt clamp2" data-clamp>
          {words.usedFor} {content.indication}
        </p>
      ) : (
        <p className="txt">
          <Fill caption={words.usedFor} />
        </p>
      )}
    </div>
  );
}

/** The directions: the first line largest. Empty, a caption and `blankLines` lines to write on. */
function Directions({ content, words, blankLines }: LayoutProps & { blankLines: number }) {
  const [main, ...rest] = lines(content.directions);
  if (!main) {
    return (
      <>
        <p className="txt">
          <Fill caption={words.fields.directions} />
        </p>
        {Array.from({ length: blankLines - 1 }, (_, i) => (
          <p key={i} className="txt">
            <Fill />
          </p>
        ))}
      </>
    );
  }
  return (
    <>
      <p className="dir">{main}</p>
      {rest.map((line, i) => (
        <p key={i} className="dir2">
          {line}
        </p>
      ))}
    </>
  );
}

function SlotBoxes({ boxes, spec, words }: { boxes: SlotBox[]; spec: PresetSpec; words: StickerWords }) {
  if (boxes.length === 0) return null;
  return (
    <div className="slots">
      {boxes.map(({ slot, state, amount }) => (
        <div
          key={slot}
          className={`slot${state === "off" ? " off" : ""}${spec.icons ? "" : " inline"}`}
          data-slot={state}
        >
          {spec.icons && (
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="#000"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              {ICON[slot]}
            </svg>
          )}
          <span>{words.slots[slot]}</span>
          {/* An empty box keeps the number's height, to write in. */}
          <b className={state === "empty" ? "empty" : undefined}>
            {state === "used" ? amount : state === "off" ? "–" : " "}
          </b>
        </div>
      ))}
    </div>
  );
}

function Warnings({ content, words, level }: LayoutProps) {
  const warnings = level >= 3 ? content.warnings.slice(0, 1) : content.warnings;
  return (
    <div className="warn">
      {warnings.length === 0 ? (
        <Fill caption={words.fields.warnings} />
      ) : (
        warnings.map((w, i) => <p key={i}>⚠ {w.text}</p>)
      )}
    </div>
  );
}

/** The body shared by the layouts: who and what on one side, how to take it on the other. */
function Body(props: LayoutProps & { boxes: SlotBox[]; blankDirectionLines: number }) {
  return (
    <>
      <div className="body">
        <Who {...props} />
        <div className="how">
          <Directions {...props} blankLines={props.blankDirectionLines} />
          <SlotBoxes boxes={props.boxes} spec={props.spec} words={props.words} />
        </div>
      </div>
      <Warnings {...props} />
    </>
  );
}

/**
 * The label templates: each lays out the same label data between the header
 * and the footer. None of them changes the dose or the directions.
 */
export const STICKER_TEMPLATES: Record<LabelTemplate, (props: LayoutProps) => React.ReactNode> = {
  /** The reference design: four time-of-day boxes, always printed. */
  standard: (props) => <Body {...props} boxes={slotBoxes("standard", props.content.slots)} blankDirectionLines={1} />,
  /** No boxes, more room for directions: creams, drops, when-needed medicines. */
  textOnly: (props) => <Body {...props} boxes={slotBoxes("textOnly", props.content.slots)} blankDirectionLines={2} />,
  /** Written by hand: every field a caption and a line, four empty boxes. */
  blank: (props) => {
    const blank = { ...props, content: blankLabelContent(props.content) };
    return <Body {...blank} boxes={slotBoxes("blank", null)} blankDirectionLines={2} />;
  },
};

/** The second sticker for must-print warnings that did not fit on the first. */
function WarningsOnly(props: LayoutProps) {
  return (
    <div className="body">
      <div className="who">
        <PatientRow {...props} />
        <Drug {...props} />
      </div>
      <Warnings {...props} />
    </div>
  );
}

/** One sticker at true size. `warningsOnly` prints the second sticker for warnings that did not fit. */
export function DispensingSticker({
  content,
  size,
  words,
  template = "standard",
  level = 0,
  warningsOnly = false,
  labelRef,
}: {
  content: LabelContent;
  size: LabelSize;
  words: StickerWords;
  template?: LabelTemplate;
  level?: DropLevel;
  warningsOnly?: boolean;
  labelRef?: React.Ref<HTMLDivElement>;
}) {
  const spec = PRESET_SPECS[size.layout];
  const props: LayoutProps = { content, spec, words, level };
  const Layout = STICKER_TEMPLATES[template];
  return (
    <div
      ref={labelRef}
      className={`dl ${size.layout} ${spec.columns && !warningsOnly ? "cols" : "stack"}`}
      style={{ width: `${size.widthMm}mm`, height: `${size.heightMm}mm` }}
      data-template={template}
    >
      <Header {...props} />
      {warningsOnly ? <WarningsOnly {...props} /> : <Layout {...props} />}
      <Footer {...props} />
    </div>
  );
}

/** A sticker turned 90 degrees, for printers fed a narrow roll. */
export function Rotated({ size, children }: { size: LabelSize; children: React.ReactNode }) {
  if (!size.rotate) return <>{children}</>;
  return (
    <div style={{ width: `${size.heightMm}mm`, height: `${size.widthMm}mm`, overflow: "hidden" }}>
      <div
        style={{
          width: `${size.widthMm}mm`,
          height: `${size.heightMm}mm`,
          transform: "rotate(90deg) translateY(-100%)",
          transformOrigin: "top left",
        }}
      >
        {children}
      </div>
    </div>
  );
}

/** True when the label's content runs past its edges or a two-line field is cut. */
function overflows(label: HTMLElement): boolean {
  if (label.scrollHeight > label.clientHeight + 1 || label.scrollWidth > label.clientWidth + 1) return true;
  const body = label.querySelector<HTMLElement>(".body");
  const footer = label.querySelector<HTMLElement>(".ft");
  if (body && footer && body.getBoundingClientRect().bottom > footer.getBoundingClientRect().top + 0.5) return true;
  const warn = label.querySelector<HTMLElement>(".warn");
  if (warn && footer && warn.getBoundingClientRect().bottom > footer.getBoundingClientRect().top + 0.5) return true;
  // A blank field wider than its column runs into the next one.
  if ([...label.querySelectorAll<HTMLElement>("[data-blank]")].some((el) => el.scrollWidth > el.clientWidth + 1)) return true;
  // A clamped field reads a few pixels taller than its box even when it fits
  // (font metrics); a cut-off line adds a whole line height.
  return [...label.querySelectorAll<HTMLElement>("[data-clamp]")].some((el) => {
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 12;
    return el.scrollHeight > el.clientHeight + lineHeight / 2;
  });
}

export type Fit = { level: DropLevel; overflow: boolean };
export type FitResults = Partial<Record<DropLevel, boolean>>;
const LEVELS: DropLevel[] = [0, 1, 2, 3];

/**
 * The first drop level at which everything fits, or null until all levels are
 * measured. `overflow` stays true when even the last level does not fit: the
 * pharmacist is warned that text will be cut off (printing is never blocked).
 */
export function fitFrom(results: FitResults | undefined): Fit | null {
  if (!results || !LEVELS.every((l) => results[l] !== undefined)) return null;
  const first = LEVELS.find((l) => results[l] === false);
  return { level: first ?? 3, overflow: first === undefined };
}

/**
 * Hidden copies of the sticker at each drop level, measured after layout and
 * whenever their size or the content changes. `onMeasure` should be stable.
 */
export function MeasureSticker({
  content,
  size,
  words,
  template,
  onMeasure,
}: {
  content: LabelContent;
  size: LabelSize;
  words: StickerWords;
  template: LabelTemplate;
  onMeasure: (level: DropLevel, overflow: boolean) => void;
}) {
  const contentKey = JSON.stringify(content);
  return (
    <div aria-hidden style={{ position: "fixed", left: -10000, top: 0, visibility: "hidden", pointerEvents: "none" }}>
      {LEVELS.map((level) => (
        <MeasuredCopy
          key={level}
          level={level}
          contentKey={contentKey}
          onMeasure={onMeasure}
          content={content}
          size={size}
          words={words}
          template={template}
        />
      ))}
    </div>
  );
}

function MeasuredCopy({
  level,
  contentKey,
  onMeasure,
  content,
  size,
  words,
  template,
}: {
  level: DropLevel;
  contentKey: string;
  onMeasure: (level: DropLevel, overflow: boolean) => void;
  content: LabelContent;
  size: LabelSize;
  words: StickerWords;
  template: LabelTemplate;
}) {
  // A new ref callback when the content changes, so it is measured again.
  const ref = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return;
      const measure = () => onMeasure(level, overflows(el));
      const observer = new ResizeObserver(measure);
      observer.observe(el);
      el.querySelectorAll(".body, .warn").forEach((child) => observer.observe(child));
      void document.fonts?.ready.then(measure);
      measure();
      return () => observer.disconnect();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- contentKey re-measures on any change
    [level, onMeasure, contentKey, template, size.layout, size.widthMm, size.heightMm],
  );
  return (
    <DispensingSticker
      content={content}
      size={{ ...size, rotate: false }}
      words={words}
      template={template}
      level={level}
      labelRef={ref}
    />
  );
}

/** Measures one sticker on its own (the settings preview). */
export function useStickerFit() {
  const [results, setResults] = useState<FitResults>({});
  const onMeasure = useCallback((level: DropLevel, overflow: boolean) => {
    setResults((r) => (r[level] === overflow ? r : { ...r, [level]: overflow }));
  }, []);
  return { fit: fitFrom(results), onMeasure };
}
