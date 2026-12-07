"use client";

import { useCallback, useState } from "react";
import {
  PRESET_SPECS,
  WARNING_CHECKS,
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
 * The printed dispensing sticker: the client's form of 6 December 2026 (her
 * 80 × 50 mm examples in Thai and English), black on white only, because
 * label printers are thermal and print no grey or colour. Sizes in mm, type
 * in pt. The colours here are paper, not theme, so they do not follow dark
 * mode.
 *
 * Every field is its caption and a dotted line; a filled label prints its
 * value on the line and ticks the boxes, a blank one leaves them to be
 * written by hand. Every section always prints. Each template is its own
 * layout over the same label data (STICKER_TEMPLATES); a new one is added
 * there.
 */

/**
 * What may be left out when the content does not fit, in the client's order:
 * 1 logo, 2 + Thai name, 3 + all "Other" warnings but the first. The legal
 * items never are.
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
  display: flex; flex-direction: column; line-height: 1.18; font-size: var(--f); }
.dl p { margin: 0; }
.dl .hd { display: flex; align-items: center; gap: 1.5mm; border-bottom: 0.3mm solid #000; padding-bottom: 0.6mm; }
.dl .logo { flex: none; width: var(--logo); height: var(--logo); display: flex; align-items: center; justify-content: center; }
.dl .logo img { max-width: 100%; max-height: 100%; object-fit: contain; }
.dl .hd-text { min-width: 0; flex: 1; }
.dl .shop { font-size: var(--f-shop); font-weight: 700; line-height: 1.2; }
.dl .addr { font-size: var(--f-small); }
.dl .form { display: flex; flex-direction: column; gap: var(--gap); padding-top: var(--gap); flex: none; }
.dl .r { display: flex; align-items: baseline; gap: 1.6mm; white-space: nowrap; }
.dl .r.spread { justify-content: space-between; gap: 0.6mm; }
.dl .f { display: flex; align-items: baseline; gap: 0.8mm; flex: 1 1 auto; min-width: 0; }
.dl .f.fix { flex: 0 0 auto; gap: 0.5mm; }
.dl .v { flex: 1 1 auto; min-width: 5mm; border-bottom: 0.25mm dotted #000; font-weight: 700; font-size: var(--f-val);
  line-height: 1.1; white-space: normal; padding: 0 0.4mm; overflow-wrap: anywhere; }
.dl .v:empty::after { content: "\\00a0"; }
.dl .fix .v { flex: none; width: var(--slot-w); min-width: 0; text-align: center; }
.dl .cb { flex: none; width: var(--box); height: var(--box); border: 0.25mm solid #000; display: inline-flex;
  align-items: center; justify-content: center; align-self: center; margin-right: 0.6mm; }
.dl .cb svg { width: 100%; height: 100%; }
.dl .tick { display: inline-flex; align-items: center; }
.dl .slot { display: inline-flex; align-items: baseline; gap: 0.6mm; }
.dl .slot svg { width: var(--icon); height: var(--icon); align-self: center; }
.dl .slot .v { flex: none; width: var(--slot-w); text-align: center; }
.dl .wt { display: flex; align-items: center; gap: 1.2mm; }
.dl .wt::after { content: ""; flex: 1; border-bottom: 0.25mm solid #000; }
.dl .checks { display: grid; grid-template-columns: 1fr 1fr; column-gap: 1.5mm; row-gap: var(--gap-check); font-size: var(--f-check); }
.dl .checks .tick { align-items: flex-start; }
.dl .checks .cb { align-self: flex-start; margin-top: 0.15em; }
.dl .checks .f .v { font-size: var(--f-check); }
.dl .warn2 p { font-size: var(--f-check); }
.dl .ft { margin-top: auto; padding-top: 0.6mm; display: flex; align-items: baseline; gap: 2mm; }
.dl .ft .f:last-child { flex: 0 1 38%; }
.dl.standard { padding: 1.5mm 2.2mm; --logo: 6mm; --gap: 0.25mm; --gap-check: 0.1mm; --icon: 2.6mm; --box: 2.1mm; --slot-w: 5mm;
  --f: 6.2pt; --f-val: 6.8pt; --f-shop: 9pt; --f-small: 5.8pt; --f-check: 5.6pt; }
.dl.compact { padding: 1.5mm 2mm; --logo: 0mm; --gap: 0.25mm; --gap-check: 0.1mm; --icon: 0mm; --box: 1.9mm; --slot-w: 4.5mm;
  --f: 5.7pt; --f-val: 6.6pt; --f-shop: 8.5pt; --f-small: 5.6pt; --f-check: 5.2pt; }
.dl.large { padding: 2.6mm 3mm; --logo: 9mm; --gap: 1.3mm; --gap-check: 0.9mm; --icon: 3mm; --box: 2.4mm; --slot-w: 5.5mm;
  --f: 6.4pt; --f-val: 7.6pt; --f-shop: 10.5pt; --f-small: 6.2pt; --f-check: 6pt; }
.dl.xl { padding: 2.6mm 3.4mm; --logo: 9mm; --gap: 0.9mm; --gap-check: 0.5mm; --icon: 3.4mm; --box: 2.6mm; --slot-w: 6.5mm;
  --f: 7.6pt; --f-val: 8.6pt; --f-shop: 11pt; --f-small: 7pt; --f-check: 7pt; }
@media print { .dl { border: none; } }
`;

const lines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

const filled = (value: string | null | undefined) => !!value?.trim();

/**
 * A field of the form: its caption, then the value on a dotted line (empty: to
 * write by hand). `share` gives it a fixed part of the row; `after` is a
 * caption after the line ("times a day").
 */
function Field({
  caption,
  value,
  share,
  after,
}: {
  caption?: string;
  value?: React.ReactNode;
  share?: string;
  after?: string;
}) {
  const empty = value === undefined || value === null || (typeof value === "string" && !value.trim());
  return (
    <span className="f" style={share ? { flex: `0 0 ${share}` } : undefined} data-blank={empty || undefined}>
      {caption && <span className="cap">{caption}</span>}
      <span className="v">{empty ? null : value}</span>
      {after && <span className="cap">{after}</span>}
    </span>
  );
}

/** A tick box, ticked or empty, with its caption. */
function Tick({ on, children }: { on: boolean; children: React.ReactNode }) {
  return (
    <span className="tick" data-check={on ? "on" : "off"}>
      <span className="cb">
        {on && (
          <svg viewBox="0 0 12 12" fill="none" stroke="#000" strokeWidth="2" aria-hidden>
            <path d="M2.5 6.5l2.5 2.5 4.5-6" />
          </svg>
        )}
      </span>
      {children}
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
        {filled(content.pharmacyName) ? (
          <p className="shop">{content.pharmacyName}</p>
        ) : (
          <p className="shop r">
            <Field caption={words.pharmacy} />
          </p>
        )}
        {address && phone ? (
          <p className="addr">
            {content.pharmacyAddress} · {content.pharmacyPhone}
          </p>
        ) : (
          <p className="addr r">
            {address ? <span>{content.pharmacyAddress}</span> : <Field caption={words.address} />}
            {phone ? <span>{content.pharmacyPhone}</span> : <Field caption={words.phone} />}
          </p>
        )}
      </div>
    </div>
  );
}

function Footer({ content, words }: LayoutProps) {
  const license = filled(content.pharmacistLicense) ? ` ${words.licensePrefix}${content.pharmacistLicense}` : "";
  const name = filled(content.pharmacistName) ? `${content.pharmacistName}${license}` : "";
  return (
    <div className="ft">
      <Field caption={words.pharmacist} value={name} />
      <Field caption={words.signature} />
    </div>
  );
}

/** Name and date, medicine and strength, quantity and what it is used for. */
function Who({ content, spec, words, level }: LayoutProps) {
  const showThai = spec.thaiName && content.language === "th" && !!content.thaiName && level < 2;
  const strength = content.noStrength ? "" : content.strength.trim();
  const medicine = [content.drugName.trim(), strength].filter(Boolean).join(" ");
  return (
    <>
      <p className="r">
        <Field caption={words.name} value={content.patientName} />
        <Field caption={words.date} value={content.date} share="34%" />
      </p>
      <p className="r">
        <Field
          caption={words.medicine}
          value={
            medicine ? (
              <>
                {medicine}
                {showThai && <span style={{ fontWeight: 400 }}> ({content.thaiName})</span>}
              </>
            ) : undefined
          }
        />
      </p>
      <p className="r">
        <Field caption={words.quantity} value={content.quantity} share="34%" />
        <Field caption={words.usedFor} value={content.indication} />
      </p>
    </>
  );
}

/** Take [amount] [times] times a day; meals, interval and when needed; the time-of-day fields. */
function DoseRows({ content, spec, words, boxes }: LayoutProps & { boxes: SlotBox[] }) {
  const d = content.dose;
  return (
    <>
      <p className="r">
        <Field caption={words.take} value={d.amount} />
        <Field caption={words.timesBefore || undefined} value={d.timesPerDay} share="34%" after={words.timesAfter} />
      </p>
      <p className="r spread">
        <Tick on={d.beforeMeals}>{words.beforeMeals}</Tick>
        <Tick on={d.afterMeals}>{words.afterMeals}</Tick>
        <Tick on={filled(d.everyHours)}>
          <span className="f fix" data-blank={!filled(d.everyHours) || undefined}>
            <span className="cap">{words.every}</span>
            <span className="v">{filled(d.everyHours) ? d.everyHours : null}</span>
            <span className="cap">{words.hours}</span>
          </span>
        </Tick>
        <Tick on={d.whenNeeded}>{words.whenNeeded}</Tick>
      </p>
      <p className="r spread">
        {boxes.map(({ slot, state, amount }) => (
          <span key={slot} className="slot" data-slot={state}>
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
            <span className="v">{state === "used" ? amount : state === "off" ? "–" : null}</span>
          </span>
        ))}
      </p>
    </>
  );
}

/** Free-text directions on dotted lines, at least `min` lines (text-only template). */
function DirectionLines({ content, words, min }: LayoutProps & { min: number }) {
  const text = lines(content.directions);
  const rows = Array.from({ length: Math.max(min, text.length) }, (_, i) => text[i] ?? "");
  return (
    <>
      {rows.map((line, i) => (
        <p key={i} className="r">
          <Field caption={i === 0 ? words.directions : undefined} value={line} />
        </p>
      ))}
    </>
  );
}

/** The warnings checklist in two columns, "Other" last with the warnings that are not on the list. */
function Warnings({ content, words, level }: LayoutProps) {
  const others = level >= 3 ? content.warnings.slice(0, 1) : content.warnings;
  const other = others.map((w) => w.text).join("; ");
  return (
    <>
      <p className="wt">{words.warnings}</p>
      <div className="checks">
        {WARNING_CHECKS.map((check) => (
          <Tick key={check} on={content.checks.includes(check)}>
            <span>{words.checks[check]}</span>
          </Tick>
        ))}
        <Tick on={!!other}>
          <Field caption={words.other} value={other} />
        </Tick>
      </div>
    </>
  );
}

/** The form between the header and the footer, shared by the layouts. */
function Form(props: LayoutProps & { directions: "dose" | "text"; boxes: SlotBox[] }) {
  return (
    <div className="form">
      <Who {...props} />
      {props.directions === "dose" ? <DoseRows {...props} /> : <DirectionLines {...props} min={3} />}
      <Warnings {...props} />
    </div>
  );
}

/**
 * The label templates: each lays out the same label data between the header
 * and the footer. None of them changes the dose or the directions.
 */
export const STICKER_TEMPLATES: Record<LabelTemplate, (props: LayoutProps) => React.ReactNode> = {
  /** The client's form: dose fields, tick boxes and the four time-of-day fields. */
  standard: (props) => <Form {...props} directions="dose" boxes={slotBoxes("standard", props.content.slots)} />,
  /** Directions as free text on dotted lines: creams, drops, when-needed medicines. */
  textOnly: (props) => <Form {...props} directions="text" boxes={[]} />,
  /** Written by hand: every field a dotted line, no box ticked. */
  blank: (props) => (
    <Form {...props} content={blankLabelContent(props.content)} directions="dose" boxes={slotBoxes("blank", null)} />
  ),
};

/** The second sticker for must-print warnings that did not fit on the first. */
function WarningsOnly(props: LayoutProps) {
  return (
    <div className="form">
      <Who {...props} />
      <p className="wt">{props.words.warnings}</p>
      <div className="warn2">
        {props.content.warnings.map((w, i) => (
          <p key={i}>⚠ {w.text}</p>
        ))}
      </div>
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
      className={`dl ${size.layout}`}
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
  const form = label.querySelector<HTMLElement>(".form");
  const footer = label.querySelector<HTMLElement>(".ft");
  if (form && footer && form.getBoundingClientRect().bottom > footer.getBoundingClientRect().top + 0.5) return true;
  // A row or field wider than its room runs into the next one or past the edge.
  return [...label.querySelectorAll<HTMLElement>(".r, .f, .tick, .checks")].some(
    (el) => el.scrollWidth > el.clientWidth + 1,
  );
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
      el.querySelectorAll(".form").forEach((child) => observer.observe(child));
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
