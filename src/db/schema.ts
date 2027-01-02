import { relations, sql } from "drizzle-orm";
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { AI_PROVIDERS } from "../lib/ai-providers";

const money = (name: string) =>
  numeric(name, { precision: 12, scale: 2, mode: "number" });

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

// A manager works in their assigned branches like staff, and also runs the cash drawers:
// approves pay-outs, reviews counts and closes forgotten sessions.
export const USER_ROLES = ["superadmin", "admin", "manager", "staff"] as const;
export const PHARMACY_STATUSES = ["active", "suspended"] as const;
export const SUBSCRIPTION_STATUSES = ["trial", "active", "cancelled"] as const;
// Standard: one branch and one admin. Multi branch: up to maxBranches
// branches, any number of admins.
export const PLAN_TYPES = ["standard", "multi_branch"] as const;
export const PURCHASE_STATUSES = ["ordered", "received", "cancelled"] as const;
export const SALE_STATUSES = ["completed", "refunded"] as const;
export const PAYMENT_METHODS = ["cash", "card", "transfer"] as const;
// Selling price levels: every product has a regular price and may have a
// member and a staff price; a customer's level decides which one they pay.
export const PRICE_LEVELS = ["regular", "member", "staff"] as const;
// Running document numbers (see src/lib/numbering.ts), each with its own counter.
export const DOCUMENT_SERIES = ["sale", "tax", "credit", "purchase", "transfer"] as const;
// What identifies the buyer of a full tax receipt: a 13-digit Thai tax ID, or
// a passport number for a foreign buyer.
export const BUYER_ID_TYPES = ["tax_id", "passport"] as const;
// Date part of invoice numbers; the counter restarts whenever it changes.
export const INVOICE_DATE_FORMATS = ["none", "YYYY", "YYYYMM", "YYYYMMDD", "YYMM", "YYMMDD"] as const;
export const BILLING_METHODS = ["cash", "transfer", "stripe"] as const;
export const BILLING_PAYMENT_STATUSES = ["succeeded", "failed", "refunded"] as const;
// in = pay-in, out = pay-out (a petty cost paid from the drawer), drop = cash
// taken to the safe, no_sale = the drawer opened without a sale (amount 0).
// "expense" is the pay-out type of shifts recorded before pay-outs had categories.
export const CASH_MOVEMENT_TYPES = ["in", "out", "expense", "drop", "no_sale"] as const;
export const PAY_IN_CATEGORIES = ["float_topup", "other"] as const;
export const PAY_OUT_CATEGORIES = ["supplies", "transport", "cleaning", "other"] as const;
// Things a manager has to look at: a closing count that is out by more than
// the small tolerance, an opening count that differs from what the last
// session left, and a pay-out over the approval limit saved without a manager PIN.
export const CASH_REVIEW_KINDS = ["variance", "opening", "payout"] as const;
export const CASH_REVIEW_STATUSES = ["pending", "approved", "rejected"] as const;
// Dot colour of an expense category; each maps to a theme token (see expense-colors.ts).
export const EXPENSE_COLORS = [
  "teal",
  "amber",
  "indigo",
  "red",
  "green",
  "orange",
  "blue",
  "gray",
] as const;
export const NOTIFICATION_TYPES = [
  "out_of_stock",
  "low_stock",
  "expired",
  "expiring",
  "subscription_ended",
  "subscription_ending",
  "cash_review",
  "price_discount",
  "unclassified_products",
  "missed_clock_out",
  "incomplete_batches",
  "registers_unprinted",
  "unapproved_overtime",
  "stock_request",
  "stock_request_answered",
  // Staff ask (wishes for a month, a change to a shift): for managers.
  "schedule_request",
  // The answer, the approved schedule or a reminder: for one person (user_id).
  "schedule_answer",
] as const;
// Legal class of a product under the Thai Drug Act (Module 5). Every class
// except non_drug is a "drug". Chosen by a person; TMT does not carry it.
export const LEGAL_CLASSES = [
  "household",
  "packaged",
  "dangerous",
  "special_controlled",
  "psychotropic",
  "narcotic_3",
  "non_drug",
  "unclassified",
] as const;
// Regulatory flags on top of the class, worked out from a product's TMT
// ingredients (regulatory_ingredient_flags) or set by hand per product.
export const REGULATORY_FLAGS = [
  "ky11",
  "limit_tramadol",
  "limit_dxm",
  "limit_antihistamine_liquid",
] as const;
// Which dosage forms an ingredient rule covers: all, liquid forms only (the
// pharmacy's liquid dosage form words) or solid forms only (tablets, capsules).
export const FORM_GROUPS = ["any", "liquid", "solid"] as const;
export const FLAG_OVERRIDE_MODES = ["add", "remove"] as const;
// How staff commission is worked out (Module 4): each person's own sales, or
// each branch's total sales as a pool split by the hours people worked.
export const COMMISSION_METHODS = ["own_sales", "shop_split"] as const;
// Module 4, phase B. Positions a person can hold (one person can hold several).
export const STAFF_POSITIONS = ["pharmacist", "assistant", "cashier", "part_time"] as const;
export const PAY_TYPES = ["monthly", "hourly"] as const;
// How overtime is paid: the payroll settings' multiple of the hourly rate, or fixed baht per hour.
export const OT_MODES = ["multiplier", "fixed"] as const;
export const WHT_TYPES = ["none", "fixed", "percent"] as const;
// Daily rate of a partial month: salary ÷ days in that month, or ÷ 30 (capped at the salary).
export const DAILY_RATE_METHODS = ["calendar", "thirty"] as const;
// Weekly day-off rule: at least N days off per week, or per month.
export const DAY_OFF_PERIODS = ["week", "month"] as const;
// How a time entry was made or closed: the person's own login, a PIN at the
// shop's device, together with a cash drawer, by a manager, or closed by the app.
export const CLOCK_SOURCES = ["self", "pin", "drawer", "manager", "auto"] as const;
// Module 4, phase C. A rostered shift: normal hours, overtime planned ahead,
// or work on the person's day off or a public holiday (paid at holiday rates).
export const ROSTER_KINDS = ["normal", "planned_ot", "holiday"] as const;
// Leave the employer must give by law (Thai Labour Protection Act), plus unpaid.
export const LEAVE_KINDS = ["sick", "personal", "annual", "maternity", "paternity", "unpaid"] as const;
// What staff ask for and a manager answers (leave, a changed shift).
export const REQUEST_STATUSES = ["waiting", "approved", "rejected"] as const;
// Leave staff can ask for themselves; the other kinds are recorded by a manager.
export const REQUEST_LEAVE_KINDS = ["annual", "personal", "unpaid"] as const;
export const SHIFT_PREFS = ["morning", "evening", "any"] as const;
// A month's schedule: a draft only managers see, then approved into the roster.
export const SCHEDULE_STATUSES = ["draft", "approved"] as const;
// Module 4, phase D. A month's payroll: worked out live while it is a draft,
// reviewed by a manager, then approved and locked by an admin (frozen).
export const PAYROLL_STATUSES = ["draft", "reviewed", "locked"] as const;
// Lines of a payslip. Additions, deductions and adjustments are entered by
// hand; the rest is worked out (and stored when the month is locked).
export const PAYROLL_LINE_KINDS = [
  "base",
  "unpaid_leave",
  "hourly",
  "paid_leave",
  "ot",
  "holiday",
  "holiday_ot",
  "commission",
  "addition",
  "deduction",
  "adjustment",
  "advance",
  "sso",
  "wht",
  "sso_employer",
] as const;
export const MANUAL_LINE_KINDS = ["addition", "deduction", "adjustment"] as const;
export const MOVEMENT_TYPES = [
  "opening",
  "purchase",
  "sale",
  "refund",
  "adjustment",
  "transfer_out",
  "transfer_in",
] as const;
// A transfer leaves the sending branch when created and reaches the other
// branch when received; cancelling one in transit returns the stock.
export const TRANSFER_STATUSES = ["in_transit", "received", "cancelled"] as const;
// A branch asks another for stock: pending until the other branch sends it (as a
// transfer) or declines, or the asking branch withdraws it (cancelled).
export const STOCK_REQUEST_STATUSES = ["pending", "sent", "declined", "cancelled"] as const;
// Dispensing label sticker sizes (src/lib/label-layout.ts): presets named as
// the stickers are sold, or a custom size laid out like the nearest preset.
export const LABEL_PRESETS = ["standard", "compact", "large", "xl", "custom"] as const;
export const LABEL_LANGUAGES = ["th", "en"] as const;
// Layouts of the dispensing label on the same label data: with time-of-day
// boxes, text only (more room for directions), or blank to write by hand.
export const LABEL_TEMPLATES = ["standard", "textOnly", "blank"] as const;

// ---------------------------------------------------------------------------
// Platform (super admin)
// ---------------------------------------------------------------------------

export const plans = pgTable("plans", {
  id: id(),
  name: text("name").notNull(),
  description: text("description"),
  priceMonthly: money("price_monthly").notNull().default(0),
  // null = no yearly option.
  priceYearly: money("price_yearly"),
  currency: text("currency").notNull().default("THB"),
  type: text("type", { enum: PLAN_TYPES }).notNull().default("standard"),
  // How many active branches a pharmacy on this plan may run (always 1 on Standard).
  maxBranches: integer("max_branches").notNull().default(1),
  isActive: boolean("is_active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
});

export const pharmacies = pgTable("pharmacies", {
  id: id(),
  name: text("name").notNull(),
  email: text("email"),
  phone: text("phone"),
  address: text("address"),
  licenseNumber: text("license_number"),
  taxId: text("tax_id"),
  currency: text("currency").notNull().default("THB"),
  timezone: text("timezone").notNull().default("Asia/Bangkok"),
  // Selling prices always include VAT. A VAT-registered pharmacy shows the VAT
  // inside each sale (taxRate %) and can issue tax receipts; otherwise there
  // is no VAT at all.
  vatRegistered: boolean("vat_registered").notNull().default(false),
  taxRate: numeric("tax_rate", { precision: 5, scale: 2, mode: "number" })
    .notNull()
    .default(7),
  // Member and staff prices of products without their own: this many percent
  // off the regular price (null = the regular price).
  memberDiscount: numeric("member_discount", { precision: 5, scale: 2, mode: "number" }),
  staffDiscount: numeric("staff_discount", { precision: 5, scale: 2, mode: "number" }),
  // Batches expiring within this many days are flagged as "expiring soon".
  expiryAlertDays: integer("expiry_alert_days").notNull().default(90),
  receiptFooter: text("receipt_footer"),
  status: text("status", { enum: PHARMACY_STATUSES }).notNull().default("active"),
  planId: uuid("plan_id").references(() => plans.id, { onDelete: "set null" }),
  subscriptionStatus: text("subscription_status", { enum: SUBSCRIPTION_STATUSES })
    .notNull()
    .default("trial"),
  // null = no end date.
  subscriptionEndsAt: timestamp("subscription_ends_at", { withTimezone: true }),
  // Document number format (see src/lib/numbering.ts): a prefix per series,
  // then a shared optional date part and counter digits, e.g. INV- + YYYYMM
  // + 3 = INV-202611001. The counters live in document_counters and restart
  // when the date part changes. With numberPerBranch each branch counts on
  // its own and its code follows the prefix (INV-SKV-202611001).
  invoicePrefix: text("invoice_prefix").notNull().default("INV-"),
  invoiceDateFormat: text("invoice_date_format", { enum: INVOICE_DATE_FORMATS })
    .notNull()
    .default("none"),
  invoiceBuddhistYear: boolean("invoice_buddhist_year").notNull().default(false),
  invoiceDigits: integer("invoice_digits").notNull().default(6),
  taxInvoicePrefix: text("tax_invoice_prefix").notNull().default("TAX-"),
  creditNotePrefix: text("credit_note_prefix").notNull().default("CN-"),
  purchasePrefix: text("purchase_prefix").notNull().default("PO-"),
  transferPrefix: text("transfer_prefix").notNull().default("TR-"),
  numberPerBranch: boolean("number_per_branch").notNull().default(false),
  // Last automatic notification scan, so page loads scan at most every few minutes.
  notificationsScannedAt: timestamp("notifications_scanned_at", { withTimezone: true }),
  // Cash drawer rules. A closing count out by up to cashMinorTolerance only
  // needs a reason; beyond it the cashier may recount (cashRecounts times) and
  // then a manager reviews it; beyond cashMajorTolerance the drawer is also
  // blocked until the manager decides. Pay-outs above payoutApprovalLimit need
  // a manager.
  cashMinorTolerance: money("cash_minor_tolerance").notNull().default(20),
  cashMajorTolerance: money("cash_major_tolerance").notNull().default(200),
  payoutApprovalLimit: money("payout_approval_limit").notNull().default(300),
  cashRecounts: integer("cash_recounts").notNull().default(1),
  // Dispensing labels: the sticker the pharmacy prints on, chosen once.
  labelPreset: text("label_preset", { enum: LABEL_PRESETS }).notNull().default("standard"),
  // Custom sticker size in mm (labelPreset = custom).
  labelWidthMm: integer("label_width_mm"),
  labelHeightMm: integer("label_height_mm"),
  // Print the label turned 90 degrees, for printers fed a narrow roll.
  labelRotate: boolean("label_rotate").notNull().default(false),
  // Logo for the label, already black and white, as a small PNG data URL.
  labelLogo: text("label_logo"),
  // The label template chosen by default; the pharmacist can change it per label.
  labelTemplate: text("label_template", { enum: LABEL_TEMPLATES }).notNull().default("standard"),
  // Shelf price tags: their own size, apart from the dispensing label.
  shelfTagWidthMm: integer("shelf_tag_width_mm").notNull().default(50),
  shelfTagHeightMm: integer("shelf_tag_height_mm").notNull().default(30),
  // Dosage form words that make a form "liquid" for the regulatory flags
  // (matched case-insensitively as part of the TMT dosage form).
  liquidDosageForms: text("liquid_dosage_forms")
    .array()
    .notNull()
    .default(sql`'{syrup,elixir,linctus,oral solution,oral suspension,oral drops,oral liquid,oral emulsion,ยาน้ำ,ยาน้ำเชื่อม}'::text[]`),
  createdAt: createdAt(),
});

/**
 * A location of a pharmacy. Products, prices, customers and suppliers are
 * shared by every branch; stock, sales, purchases and the cash drawer belong
 * to one. Branches are deactivated, never deleted, so their history stays.
 */
export const branches = pgTable(
  "branches",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    address: text("address"),
    phone: text("phone"),
    // Branch number printed on tax receipts (Thai Revenue Department): 00000 = head office.
    taxBranchCode: text("tax_branch_code"),
    // Short code in document numbers when each branch has its own (e.g. SKV).
    code: text("code"),
    // Shop-split commission: this percent of the branch's monthly sales is
    // shared by its staff. null = the pharmacy's default commission percent.
    shopCommissionPct: numeric("shop_commission_pct", { precision: 5, scale: 2, mode: "number" }),
    // Module 5: refuse dangerous and specially controlled drugs at the POS
    // while no pharmacist is on duty in the branch.
    pharmacistLock: boolean("pharmacist_lock").notNull().default(true),
    // Module 4 roster: a licensed pharmacist must be rostered in every opening
    // hour. The owner may switch this off (after a warning).
    requirePharmacist: boolean("require_pharmacist").notNull().default(true),
    // Draft schedules: days off a month for each person (leave is extra), the
    // most days worked in a row, and the unpaid break in a shift.
    scheduleDaysOff: integer("schedule_days_off").notNull().default(6),
    scheduleMaxRun: integer("schedule_max_run").notNull().default(6),
    scheduleBreakMinutes: integer("schedule_break_minutes").notNull().default(0),
    // Each branch holds its own drug-selling licence, printed on the ข.ย.
    // registers (the pharmacy's licence number when empty).
    licenseNumber: text("license_number"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("branches_pharmacy_name_idx").on(t.pharmacyId, t.name),
    uniqueIndex("branches_pharmacy_code_idx").on(t.pharmacyId, t.code),
  ],
);

/**
 * Where a document series' counter is: the last number issued (seq) in date
 * part `period` ("" without one). `scope` is "" for the whole pharmacy, or a
 * branch id when each branch has its own numbers.
 */
export const documentCounters = pgTable(
  "document_counters",
  {
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    series: text("series", { enum: DOCUMENT_SERIES }).notNull(),
    scope: text("scope").notNull().default(""),
    seq: integer("seq").notNull().default(0),
    period: text("period").notNull().default(""),
  },
  (t) => [uniqueIndex("document_counters_key_idx").on(t.pharmacyId, t.series, t.scope)],
);

export const users = pgTable(
  "users",
  {
    id: id(),
    name: text("name").notNull(),
    // Always stored lower-cased.
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: text("role", { enum: USER_ROLES }).notNull(),
    // null for super admins.
    pharmacyId: uuid("pharmacy_id").references(() => pharmacies.id, {
      onDelete: "cascade",
    }),
    // A manager's or staff member's main branch; payroll counts them there. They
    // may work in more (userBranches). null for admins, who work in every
    // branch, and for super admins.
    branchId: uuid("branch_id").references(() => branches.id, { onDelete: "set null" }),
    isActive: boolean("is_active").notNull().default(true),
    // bcrypt hash of the 4-6 digit PIN used at the cash drawer; null = no PIN yet.
    pinHash: text("pin_hash"),
    // Wrong PINs in a row; at the limit the PIN is locked until pinLockedUntil.
    pinFailures: integer("pin_failures").notNull().default(0),
    pinLockedUntil: timestamp("pin_locked_until", { withTimezone: true }),
    // Wrong passwords in a row; at the limit sign-in is refused until loginLockedUntil.
    loginFailures: integer("login_failures").notNull().default(0),
    loginLockedUntil: timestamp("login_locked_until", { withTimezone: true }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    // Pharmacist licence number (ภ.), printed with the name on dispensing labels.
    pharmacistLicense: text("pharmacist_license"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("users_email_idx").on(t.email)],
);

/**
 * Branches a manager or staff member works in besides their main one
 * (users.branchId, never repeated here). They switch between them in the header.
 */
export const userBranches = pgTable(
  "user_branches",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.branchId] }),
    index("user_branches_branch_idx").on(t.branchId),
  ],
);

/**
 * A person on the pharmacy's payroll (Module 4). Linked to a user when they
 * use the app; staff who never sign in (cleaner, delivery) have no user.
 * Kept when the user is deleted, so payroll history keeps its name.
 */
export const staffProfiles = pgTable(
  "staff_profiles",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    // Null for someone who does not use the app (cleaner, delivery).
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    // Percent of the person's own sales (ex VAT); null = the pharmacy default.
    commissionPct: numeric("commission_pct", { precision: 5, scale: 2, mode: "number" }),
    // Where someone without a login works (a user works in users.branch_id).
    branchId: uuid("branch_id").references(() => branches.id, { onDelete: "set null" }),
    positions: text("positions").array().notNull().default(sql`'{}'::text[]`),
    // Usual day off, 0 = Sunday … 6 = Saturday; null = none set.
    weeklyDayOff: integer("weekly_day_off"),
    inSso: boolean("in_sso").notNull().default(true),
    // 13-digit ID number for the social security file. Personal: admins and that file only.
    nationalId: text("national_id"),
    whtType: text("wht_type", { enum: WHT_TYPES }).notNull().default("none"),
    // Baht per month (fixed) or percent of gross (percent).
    whtValue: numeric("wht_value", { precision: 12, scale: 2, mode: "number" }),
    bankName: text("bank_name"),
    bankAccount: text("bank_account"),
    // Clock-in PIN of someone without a login (users keep theirs on users).
    pinHash: text("pin_hash"),
    pinFailures: integer("pin_failures").notNull().default(0),
    pinLockedUntil: timestamp("pin_locked_until", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("staff_profiles_user_idx").on(t.userId),
    index("staff_profiles_pharmacy_idx").on(t.pharmacyId),
  ],
);

/**
 * Periods of employment: someone who leaves and rejoins gets a new period.
 * Both days count (end_date is the last day worked); null end = still employed.
 */
export const staffEmployments = pgTable(
  "staff_employments",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => staffProfiles.id, { onDelete: "cascade" }),
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }),
    createdAt: createdAt(),
  },
  (t) => [index("staff_employments_profile_idx").on(t.profileId, t.startDate)],
);

/**
 * Pay at each date: a monthly salary or an hourly rate, from effective_from
 * until the next row. Rows are added, never edited, so old payroll keeps its rate.
 */
export const salaryHistory = pgTable(
  "salary_history",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => staffProfiles.id, { onDelete: "cascade" }),
    payType: text("pay_type", { enum: PAY_TYPES }).notNull(),
    amount: money("amount").notNull(),
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    setBy: uuid("set_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("salary_history_profile_day_idx").on(t.profileId, t.effectiveFrom)],
);

/**
 * How a person's overtime is paid at each date, from effective_from until the
 * next row. No row = the multiples in the payroll settings. Works like
 * salary_history, so a change never reaches earlier months.
 */
export const otRateHistory = pgTable(
  "ot_rate_history",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => staffProfiles.id, { onDelete: "cascade" }),
    mode: text("mode", { enum: OT_MODES }).notNull(),
    // Per hour of overtime; set when the mode is fixed.
    rate: money("rate"),
    // Per hour of overtime on a day off or holiday; null = the settings' multiple.
    holidayRate: money("holiday_rate"),
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    setBy: uuid("set_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("ot_rate_history_profile_day_idx").on(t.profileId, t.effectiveFrom)],
);

/**
 * Actual hours (Module 4 time clock). Pay is based on these, not on the
 * roster. An entry still open on a later day is a missed clock-out, which a
 * manager fixes (and the fix goes into audit_log).
 */
export const timeEntries = pgTable(
  "time_entries",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => staffProfiles.id, { onDelete: "cascade" }),
    clockIn: timestamp("clock_in", { withTimezone: true }).notNull(),
    clockOut: timestamp("clock_out", { withTimezone: true }),
    inSource: text("in_source", { enum: CLOCK_SOURCES }).notNull(),
    outSource: text("out_source", { enum: CLOCK_SOURCES }),
    // Unpaid break taken; null = the pharmacy's rule (1 h after 5 h of work).
    breakMinutes: integer("break_minutes"),
    note: text("note"),
    // Extra time outside the roster a manager approved as paid overtime
    // (null = not reviewed). Time inside a planned-OT shift needs no approval.
    otApprovedMinutes: integer("ot_approved_minutes"),
    otApprovedBy: uuid("ot_approved_by").references(() => users.id, { onDelete: "set null" }),
    otApprovedAt: timestamp("ot_approved_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("time_entries_branch_in_idx").on(t.pharmacyId, t.branchId, t.clockIn),
    index("time_entries_profile_in_idx").on(t.profileId, t.clockIn),
    // A person is clocked in at most once at a time.
    uniqueIndex("time_entries_one_open_idx")
      .on(t.profileId)
      .where(sql`${t.clockOut} is null`),
  ],
);

// How a pharmacist's duty session ended: own PIN, clocking out, closed at the
// start of the next day, ended by a manager, or the licence was removed.
export const DUTY_END_REASONS = ["pin", "clock", "auto", "manager", "license"] as const;

/**
 * A pharmacist on duty in a branch (Module 5). Clocking in starts one and
 * clocking out ends it; a pharmacist can also step out without clocking out.
 * The branch is "covered" while at least one session started today is open.
 */
export const pharmacistSessions = pgTable(
  "pharmacist_sessions",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endedHow: text("ended_how", { enum: DUTY_END_REASONS }),
    endedBy: uuid("ended_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    index("pharmacist_sessions_branch_idx").on(t.pharmacyId, t.branchId, t.startedAt),
    // One open session per pharmacist and branch.
    uniqueIndex("pharmacist_sessions_one_open_idx")
      .on(t.userId, t.branchId)
      .where(sql`${t.endedAt} is null`),
  ],
);

/** Every switch of a branch's pharmacist lock: who, when, on or off. */
export const pharmacistLockChanges = pgTable(
  "pharmacist_lock_changes",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    switchedOn: boolean("switched_on").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("pharmacist_lock_changes_branch_idx").on(t.branchId, t.createdAt)],
);

// The drug registers a Thai pharmacy must keep (Module 5): ข.ย.9 purchases,
// ข.ย.10 specially controlled drugs sold, ข.ย.11 listed dangerous drugs sold,
// ข.ย.12 drugs sold on prescription.
export const REGISTER_FORMS = ["ky9", "ky10", "ky11", "ky12"] as const;
// What wrote a register entry.
export const REGISTER_SOURCES = ["purchase_item", "transfer_item", "sale_item"] as const;

/**
 * One line of a ข.ย. register. Written in the same transaction as the
 * purchase receipt, transfer or sale, and never edited or deleted: a refund
 * adds a reversing entry with a negative quantity. Names and numbers are
 * copied so renaming a product or supplier never changes a register. The
 * only later change is marking the entry as checked (signedBy / signedAt),
 * once.
 */
export const registerEntries = pgTable(
  "register_entries",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    form: text("form", { enum: REGISTER_FORMS }).notNull(),
    // Day of the purchase, sale or refund in the pharmacy's time zone.
    entryDate: date("entry_date", { mode: "string" }).notNull(),
    productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
    productName: text("product_name").notNull(),
    batchId: uuid("batch_id").references(() => batches.id, { onDelete: "set null" }),
    batchNumber: text("batch_number"),
    manufacturer: text("manufacturer"),
    // Signed: a reversal is negative.
    quantity: integer("quantity").notNull(),
    unit: text("unit").notNull(),
    // ข.ย.10 / 11: units of the lot left in the branch after this entry.
    balanceAfter: integer("balance_after"),
    // Supplier (ข.ย.9), buyer (ข.ย.10 / 11) or patient (ข.ย.12).
    counterpartyName: text("counterparty_name"),
    counterpartyAddress: text("counterparty_address"),
    patientAge: text("patient_age"),
    prescriberName: text("prescriber_name"),
    prescriberAddress: text("prescriber_address"),
    prescriberLicense: text("prescriber_license"),
    sourceType: text("source_type", { enum: REGISTER_SOURCES }).notNull(),
    sourceId: uuid("source_id").notNull(),
    // The purchase, transfer or sale, and its number (supplier invoice for ข.ย.9).
    documentId: uuid("document_id").notNull(),
    documentNo: text("document_no"),
    // Pharmacist on duty when a sale was made.
    pharmacistId: uuid("pharmacist_id").references(() => users.id, { onDelete: "set null" }),
    reversesEntryId: uuid("reverses_entry_id"),
    signedBy: uuid("signed_by").references(() => users.id, { onDelete: "set null" }),
    signedAt: timestamp("signed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("register_entries_form_idx").on(t.pharmacyId, t.branchId, t.form, t.entryDate),
    index("register_entries_lot_idx").on(t.productId, t.batchId),
    index("register_entries_document_idx").on(t.documentId),
    // An entry is written once per source line and form; a reversal once per entry.
    uniqueIndex("register_entries_source_idx")
      .on(t.form, t.sourceId)
      .where(sql`${t.reversesEntryId} is null`),
    uniqueIndex("register_entries_reverses_idx")
      .on(t.reversesEntryId)
      .where(sql`${t.reversesEntryId} is not null`),
  ],
);

/** Prescriber and patient of a sale made on prescription (ข.ย.12). */
export const salePrescriptions = pgTable(
  "sale_prescriptions",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    saleId: uuid("sale_id")
      .notNull()
      .references(() => sales.id, { onDelete: "cascade" }),
    prescriberName: text("prescriber_name").notNull(),
    prescriberAddress: text("prescriber_address").notNull(),
    prescriberLicense: text("prescriber_license"),
    patientName: text("patient_name").notNull(),
    patientAge: text("patient_age").notNull(),
    patientAddress: text("patient_address").notNull(),
    // Photo of the prescription in private storage.
    imagePath: text("image_path"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("sale_prescriptions_sale_idx").on(t.saleId)],
);

/** A month of one register printed and signed by hand, per branch. */
export const registerPrintMarks = pgTable(
  "register_print_marks",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    form: text("form", { enum: REGISTER_FORMS }).notNull(),
    // First day of the month (YYYY-MM-01).
    month: date("month", { mode: "string" }).notNull(),
    // The day it was signed on paper.
    signedOn: date("signed_on", { mode: "string" }).notNull(),
    markedBy: uuid("marked_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("register_print_marks_idx").on(t.branchId, t.form, t.month)],
);

/** Who changed what, for records that must be traceable (time entries, payroll). */
export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id").references(() => branches.id, { onDelete: "set null" }),
    entity: text("entity").notNull(),
    entityId: uuid("entity_id").notNull(),
    action: text("action").notNull(),
    before: jsonb("before").$type<Record<string, unknown>>(),
    after: jsonb("after").$type<Record<string, unknown>>(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("audit_log_entity_idx").on(t.pharmacyId, t.entity, t.entityId)],
);

/**
 * Opening hours of a branch per weekday (0 = Sunday … 6 = Saturday), as wall
 * clock "HH:MM" in the pharmacy's time zone. Both null = closed that day; a
 * close at or before the open means after midnight. No row = closed.
 */
export const openingHours = pgTable(
  "opening_hours",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    weekday: integer("weekday").notNull(),
    opensAt: text("opens_at"),
    closesAt: text("closes_at"),
  },
  (t) => [uniqueIndex("opening_hours_branch_day_idx").on(t.branchId, t.weekday)],
);

/** Special hours on one date (a holiday, a stocktake): they replace the weekday's. */
export const openingHourDates = pgTable(
  "opening_hour_dates",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    // Both null = closed that day.
    opensAt: text("opens_at"),
    closesAt: text("closes_at"),
    note: text("note"),
  },
  (t) => [uniqueIndex("opening_hour_dates_branch_day_idx").on(t.branchId, t.day)],
);

/** The pharmacy's public holiday calendar (staff work in several branches, so one per pharmacy). */
export const publicHolidays = pgTable(
  "public_holidays",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    name: text("name").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("public_holidays_pharmacy_day_idx").on(t.pharmacyId, t.day)],
);

/** Shift templates of a branch, to fill the roster quickly (e.g. 09:00–18:00, 1 h break). */
export const shiftTemplates = pgTable(
  "shift_templates",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    startsAt: text("starts_at").notNull(),
    endsAt: text("ends_at").notNull(),
    breakMinutes: integer("break_minutes").notNull().default(60),
    createdAt: createdAt(),
  },
  (t) => [index("shift_templates_branch_idx").on(t.branchId)],
);

/**
 * Minimum staffing of a branch for a time slot on some weekdays: how many
 * people, and how many of them pharmacists (with a licence), assistants and
 * cashiers. One person may count for several positions. More than
 * `maxPeople` is overstaffed.
 */
export const staffingRules = pgTable(
  "staffing_rules",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    weekdays: integer("weekdays").array().notNull(),
    slotStart: text("slot_start").notNull(),
    slotEnd: text("slot_end").notNull(),
    minPeople: integer("min_people").notNull().default(1),
    maxPeople: integer("max_people"),
    pharmacists: integer("pharmacists").notNull().default(0),
    assistants: integer("assistants").notNull().default(0),
    cashiers: integer("cashiers").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("staffing_rules_branch_idx").on(t.branchId)],
);

/**
 * The roster: who works where and when. Times are wall clock "HH:MM" on
 * `day`; an end at or before the start ends the next day. Branch data.
 */
export const rosterEntries = pgTable(
  "roster_entries",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => staffProfiles.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    startsAt: text("starts_at").notNull(),
    endsAt: text("ends_at").notNull(),
    breakMinutes: integer("break_minutes").notNull().default(0),
    kind: text("kind", { enum: ROSTER_KINDS }).notNull().default("normal"),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("roster_entries_branch_day_idx").on(t.pharmacyId, t.branchId, t.day),
    index("roster_entries_profile_day_idx").on(t.profileId, t.day),
  ],
);

/**
 * A pharmacy's leave entitlements per kind. No row = the legal defaults
 * (see LEAVE_DEFAULTS in src/lib/leave.ts). Days a year: null = no cap.
 */
export const leavePolicies = pgTable(
  "leave_policies",
  {
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: LEAVE_KINDS }).notNull(),
    allowanceDays: numeric("allowance_days", { precision: 5, scale: 1, mode: "number" }),
    paidDays: numeric("paid_days", { precision: 5, scale: 1, mode: "number" }).notNull(),
    minServiceMonths: integer("min_service_months").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.pharmacyId, t.kind] })],
);

/**
 * Leave taken or planned. `paidDays` of `days` are paid (worked out from the
 * entitlement left that year when it is recorded); the rest is unpaid and
 * deducted at the daily rate in payroll.
 */
export const leaveRecords = pgTable(
  "leave_records",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => staffProfiles.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: LEAVE_KINDS }).notNull(),
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }).notNull(),
    days: numeric("days", { precision: 5, scale: 1, mode: "number" }).notNull(),
    paidDays: numeric("paid_days", { precision: 5, scale: 1, mode: "number" }).notNull(),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("leave_records_profile_idx").on(t.profileId, t.startDate)],
);

/**
 * What a person would like for a month ("YYYY-MM"): one row per person, for
 * every branch they work in. Leave they ask for is in leave_requests.
 */
export const scheduleWishes = pgTable(
  "schedule_wishes",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => staffProfiles.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
    pref: text("pref", { enum: SHIFT_PREFS }).notNull().default("any"),
    // Weekdays they agree to overtime on (0 = Sunday); empty = no overtime.
    otDays: jsonb("ot_days").$type<number[]>().notNull(),
    // Days off they would like, "YYYY-MM-DD".
    daysOff: jsonb("days_off").$type<string[]>().notNull(),
    note: text("note"),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex("schedule_wishes_profile_month_idx").on(t.profileId, t.month)],
);

/**
 * Leave a person asked for. It counts nowhere until a manager approves it,
 * which writes the leave record; deleting that record deletes the request.
 */
export const leaveRequests = pgTable(
  "leave_requests",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => staffProfiles.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: REQUEST_LEAVE_KINDS }).notNull(),
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }).notNull(),
    status: text("status", { enum: REQUEST_STATUSES }).notNull().default("waiting"),
    leaveRecordId: uuid("leave_record_id").references(() => leaveRecords.id, { onDelete: "cascade" }),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("leave_requests_profile_idx").on(t.profileId, t.startDate)],
);

/** A branch's schedule for a month. Approving it writes the roster, which is the truth from then on. */
export const schedules = pgTable(
  "schedules",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
    status: text("status", { enum: SCHEDULE_STATUSES }).notNull().default("draft"),
    // Who is in it, where a manager chose otherwise than the default: person key -> in or out.
    people: jsonb("people").$type<Record<string, boolean>>().notNull(),
    // The draft: its first day (later than the 1st when made during the month) and staff profile ids.
    fromDay: date("from_day", { mode: "string" }),
    builtFor: jsonb("built_for").$type<string[]>().notNull(),
    builtAt: timestamp("built_at", { withTimezone: true }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("schedules_branch_month_idx").on(t.branchId, t.month)],
);

/** The shifts of a draft schedule, at most one per person and day. Gone once it is approved. */
export const scheduleShifts = pgTable(
  "schedule_shifts",
  {
    scheduleId: uuid("schedule_id")
      .notNull()
      .references(() => schedules.id, { onDelete: "cascade" }),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => staffProfiles.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    startsAt: text("starts_at").notNull(),
    endsAt: text("ends_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.scheduleId, t.profileId, t.day] })],
);

/**
 * A person asks for another shift on a day, to add one, or to have the day
 * off (no times). The roster changes only when a manager approves.
 */
export const shiftRequests = pgTable(
  "shift_requests",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => staffProfiles.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    startsAt: text("starts_at"),
    endsAt: text("ends_at"),
    reason: text("reason"),
    status: text("status", { enum: REQUEST_STATUSES }).notNull().default("waiting"),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("shift_requests_branch_day_idx").on(t.branchId, t.day),
    index("shift_requests_profile_day_idx").on(t.profileId, t.day),
    // One open question per person and day.
    uniqueIndex("shift_requests_waiting_idx").on(t.branchId, t.profileId, t.day).where(sql`${t.status} = 'waiting'`),
  ],
);

/** A pharmacy's payroll rules (Module 4). No row = the defaults. */
export const payrollSettings = pgTable("payroll_settings", {
  pharmacyId: uuid("pharmacy_id")
    .primaryKey()
    .references(() => pharmacies.id, { onDelete: "cascade" }),
  commissionMethod: text("commission_method", { enum: COMMISSION_METHODS }).notNull().default("own_sales"),
  // Commission percent of anyone without their own.
  defaultCommissionPct: numeric("default_commission_pct", { precision: 5, scale: 2, mode: "number" })
    .notNull()
    .default(1),
  // Section 3 of the Module 4 spec (Thai Labour Protection Act and Social
  // Security). All settings, so a change in the law is a setting change.
  normalHoursDay: numeric("normal_hours_day", { precision: 4, scale: 2, mode: "number" }).notNull().default(8),
  normalHoursWeek: numeric("normal_hours_week", { precision: 5, scale: 2, mode: "number" }).notNull().default(48),
  // Unpaid break taken off after this many hours of work.
  breakAfterHours: numeric("break_after_hours", { precision: 4, scale: 2, mode: "number" }).notNull().default(5),
  breakMinutes: integer("break_minutes").notNull().default(60),
  // Hourly rate of monthly staff = salary ÷ this ÷ normal hours a day.
  hourlyRateDays: integer("hourly_rate_days").notNull().default(30),
  otRate: numeric("ot_rate", { precision: 4, scale: 2, mode: "number" }).notNull().default(1.5),
  // Normal hours on a day off or public holiday: monthly staff get this
  // extra (already paid for the day), daily or hourly staff this in total.
  holidayRateMonthly: numeric("holiday_rate_monthly", { precision: 4, scale: 2, mode: "number" }).notNull().default(1),
  holidayRateHourly: numeric("holiday_rate_hourly", { precision: 4, scale: 2, mode: "number" }).notNull().default(2),
  holidayOtRate: numeric("holiday_ot_rate", { precision: 4, scale: 2, mode: "number" }).notNull().default(3),
  // OT plus holiday work allowed in a week (blocked beyond it).
  otCapWeek: numeric("ot_cap_week", { precision: 5, scale: 2, mode: "number" }).notNull().default(36),
  ssoEmployeePct: numeric("sso_employee_pct", { precision: 5, scale: 2, mode: "number" }).notNull().default(5),
  ssoEmployerPct: numeric("sso_employer_pct", { precision: 5, scale: 2, mode: "number" }).notNull().default(5),
  ssoCeiling: money("sso_ceiling").notNull().default(17500),
  ssoFloor: money("sso_floor").notNull().default(1650),
  // Which pay counts as wage for social security (base always does).
  ssoIncludeOt: boolean("sso_include_ot").notNull().default(true),
  ssoIncludeHoliday: boolean("sso_include_holiday").notNull().default(true),
  ssoIncludeCommission: boolean("sso_include_commission").notNull().default(true),
  dailyRateMethod: text("daily_rate_method", { enum: DAILY_RATE_METHODS }).notNull().default("calendar"),
  dayOffPeriod: text("day_off_period", { enum: DAY_OFF_PERIODS }).notNull().default("week"),
  dayOffCount: integer("day_off_count").notNull().default(1),
  // Minutes late or early before it is logged.
  graceMinutes: integer("grace_minutes").notNull().default(5),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A month's payroll of a pharmacy. While it is a draft or reviewed, the
 * payslips are worked out live from hours, leave, sales and settings (only
 * hand-entered lines are stored). Locking stores every line and a copy of
 * each payslip, after which nothing about the month changes: corrections go
 * into a later month as adjustments.
 */
export const payrollRuns = pgTable(
  "payroll_runs",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    // First day of the month (YYYY-MM-01).
    month: date("month", { mode: "string" }).notNull(),
    status: text("status", { enum: PAYROLL_STATUSES }).notNull().default("draft"),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    lockedBy: uuid("locked_by").references(() => users.id, { onDelete: "set null" }),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("payroll_runs_month_idx").on(t.pharmacyId, t.month)],
);

/**
 * One line of a payslip. Signed: deductions are negative. `quantity` is days,
 * hours, the commission base or the wage counted for social security;
 * `rate` the daily or hourly rate or a percent; `multiplier` the overtime or
 * holiday factor (null on overtime paid at a fixed rate per hour).
 */
export const payrollLines = pgTable(
  "payroll_lines",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    runId: uuid("run_id")
      .notNull()
      .references(() => payrollRuns.id, { onDelete: "cascade" }),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => staffProfiles.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: PAYROLL_LINE_KINDS }).notNull(),
    fromDay: date("from_day", { mode: "string" }),
    toDay: date("to_day", { mode: "string" }),
    quantity: numeric("quantity", { precision: 14, scale: 2, mode: "number" }),
    rate: numeric("rate", { precision: 14, scale: 4, mode: "number" }),
    multiplier: numeric("multiplier", { precision: 5, scale: 2, mode: "number" }),
    amount: money("amount").notNull(),
    note: text("note"),
    // Entered by hand (an addition, deduction or adjustment).
    manual: boolean("manual").notNull().default(false),
    // A hand-entered addition that counts as wage for social security.
    ssoWage: boolean("sso_wage").notNull().default(false),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("payroll_lines_run_idx").on(t.runId, t.profileId)],
);

/**
 * A copy of each payslip made when the month is locked: the person's name,
 * branch and bank as they were, and the totals.
 */
export const payrollSlips = pgTable(
  "payroll_slips",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    runId: uuid("run_id")
      .notNull()
      .references(() => payrollRuns.id, { onDelete: "cascade" }),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => staffProfiles.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    branchId: uuid("branch_id").references(() => branches.id, { onDelete: "set null" }),
    payType: text("pay_type", { enum: PAY_TYPES }),
    bankName: text("bank_name"),
    bankAccount: text("bank_account"),
    // Days employed in the month (first and last).
    fromDay: date("from_day", { mode: "string" }),
    toDay: date("to_day", { mode: "string" }),
    gross: money("gross").notNull(),
    deductions: money("deductions").notNull(),
    net: money("net").notNull(),
    ssoWage: money("sso_wage").notNull(),
    ssoEmployee: money("sso_employee").notNull(),
    ssoEmployer: money("sso_employer").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("payroll_slips_run_profile_idx").on(t.runId, t.profileId)],
);

/**
 * Pay advanced during a month. Deducted in the first payroll that covers its
 * day and is locked (run_id is set then), so an advance is deducted once.
 */
export const salaryAdvances = pgTable(
  "salary_advances",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => staffProfiles.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    amount: money("amount").notNull(),
    note: text("note"),
    runId: uuid("run_id").references(() => payrollRuns.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("salary_advances_profile_idx").on(t.pharmacyId, t.profileId, t.day)],
);

/**
 * Subscription payments from pharmacies to the platform: recorded by hand
 * (cash, transfer) or, later, by Stripe. Kept when a pharmacy or plan is
 * deleted, with their names copied in, so platform revenue stays complete.
 */
export const billingPayments = pgTable(
  "billing_payments",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id").references(() => pharmacies.id, {
      onDelete: "set null",
    }),
    pharmacyName: text("pharmacy_name").notNull(),
    planId: uuid("plan_id").references(() => plans.id, { onDelete: "set null" }),
    planName: text("plan_name"),
    amount: money("amount").notNull(),
    currency: text("currency").notNull(),
    method: text("method", { enum: BILLING_METHODS }).notNull(),
    status: text("status", { enum: BILLING_PAYMENT_STATUSES })
      .notNull()
      .default("succeeded"),
    // Whole months of access this payment bought (12 = one year).
    months: integer("months"),
    periodStart: timestamp("period_start", { withTimezone: true }),
    periodEnd: timestamp("period_end", { withTimezone: true }),
    reference: text("reference"),
    note: text("note"),
    stripeInvoiceId: text("stripe_invoice_id"),
    recordedBy: uuid("recorded_by").references(() => users.id, { onDelete: "set null" }),
    paidAt: timestamp("paid_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    index("billing_payments_paid_idx").on(t.paidAt),
    index("billing_payments_pharmacy_idx").on(t.pharmacyId, t.paidAt),
    uniqueIndex("billing_payments_stripe_invoice_idx").on(t.stripeInvoiceId),
  ],
);

// ---------------------------------------------------------------------------
// Tenant data: every table below carries pharmacy_id and every query must
// filter on it.
// ---------------------------------------------------------------------------

export const categories = pgTable(
  "categories",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("categories_pharmacy_name_idx").on(t.pharmacyId, t.name)],
);

export const products = pgTable(
  "products",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    genericName: text("generic_name"),
    categoryId: uuid("category_id").references(() => categories.id, {
      onDelete: "set null",
    }),
    manufacturer: text("manufacturer"),
    dosageForm: text("dosage_form"),
    strength: text("strength"),
    barcode: text("barcode"),
    unit: text("unit").notNull().default("pcs"),
    // Pack size as printed on the box (e.g. "10's", "500's", "60 ml"), for the ข.ย.10 / 11 sheet header.
    packSize: text("pack_size"),
    // For the legal sale limits: tablets, capsules or bottles in one unit sold
    // (a strip of 10 = 10; blank = 1), and the size of one bottle in ml.
    piecesPerUnit: integer("pieces_per_unit"),
    packVolumeMl: numeric("pack_volume_ml", { precision: 10, scale: 2, mode: "number" }),
    // Regular price. Member and staff prices are optional: a fixed price, or a
    // percent off the regular price (at most one of the two is set). Neither =
    // the pharmacy's rule, or the regular price.
    salePrice: money("sale_price").notNull().default(0),
    memberPrice: money("member_price"),
    staffPrice: money("staff_price"),
    memberDiscount: numeric("member_discount", { precision: 5, scale: 2, mode: "number" }),
    staffDiscount: numeric("staff_discount", { precision: 5, scale: 2, mode: "number" }),
    // Default cost used to pre-fill purchases; real cost lives on each batch.
    costPrice: money("cost_price").notNull().default(0),
    reorderLevel: integer("reorder_level").notNull().default(10),
    requiresPrescription: boolean("requires_prescription").notNull().default(false),
    // The TMT trade product (TPU code) this is, for the dispensing label: the
    // drug database (drug_tmt_products) leads from it to the dose. No foreign
    // key: the drug tables are replaced as a whole by each sync.
    tpuId: integer("tpu_id"),
    // The legal class in effect today, kept in step with product_legal_classes
    // (which holds the history and any change scheduled for a later date).
    legalClass: text("legal_class", { enum: LEGAL_CLASSES }).notNull().default("unclassified"),
    // Products with history are archived (isActive = false), never deleted.
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    index("products_pharmacy_name_idx").on(t.pharmacyId, t.name),
    index("products_pharmacy_barcode_idx").on(t.pharmacyId, t.barcode),
    index("products_pharmacy_class_idx").on(t.pharmacyId, t.legalClass),
  ],
);

/**
 * The last shelf price tag printed for a product in each branch, with the
 * price that is on it: a product whose price differs needs a new tag there.
 */
export const shelfTagPrints = pgTable(
  "shelf_tag_prints",
  {
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    price: money("price").notNull(),
    printedAt: timestamp("printed_at", { withTimezone: true }).notNull().defaultNow(),
    printedBy: uuid("printed_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    primaryKey({ columns: [t.branchId, t.productId] }),
    index("shelf_tag_prints_product_idx").on(t.productId),
  ],
);

/**
 * A product's legal class over time. Rows are never edited or deleted: a
 * change closes the open row (valid_to = the new row's valid_from) and adds a
 * new one, so registers written before the change keep the old class.
 * valid_to is exclusive; a row with valid_to = valid_from was replaced on its
 * first day. A product with no rows is unclassified.
 */
export const productLegalClasses = pgTable(
  "product_legal_classes",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    legalClass: text("legal_class", { enum: LEGAL_CLASSES }).notNull(),
    // YYYY-MM-DD in the pharmacy's time zone.
    validFrom: date("valid_from", { mode: "string" }).notNull(),
    // Exclusive; null = still in effect.
    validTo: date("valid_to", { mode: "string" }),
    note: text("note"),
    setBy: uuid("set_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("product_legal_classes_product_idx").on(t.productId, t.validFrom),
    index("product_legal_classes_pharmacy_idx").on(t.pharmacyId, t.validFrom),
  ],
);

/**
 * An admin's correction to a product's automatic regulatory flags: add a flag
 * the ingredients do not give it, or remove one they do. Kept until removed.
 */
export const productFlagOverrides = pgTable(
  "product_flag_overrides",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    flag: text("flag", { enum: REGULATORY_FLAGS }).notNull(),
    mode: text("mode", { enum: FLAG_OVERRIDE_MODES }).notNull(),
    setBy: uuid("set_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("product_flag_overrides_product_flag_idx").on(t.productId, t.flag)],
);

export const suppliers = pgTable(
  "suppliers",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    contactPerson: text("contact_person"),
    phone: text("phone"),
    email: text("email"),
    address: text("address"),
    taxId: text("tax_id"),
    notes: text("notes"),
    createdAt: createdAt(),
  },
  (t) => [index("suppliers_pharmacy_idx").on(t.pharmacyId)],
);

export const purchases = pgTable(
  "purchases",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    // The branch the goods are delivered to.
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    // Human-readable number, e.g. PO-000012 (see nextPurchaseReference).
    reference: text("reference").notNull(),
    supplierId: uuid("supplier_id").references(() => suppliers.id, {
      onDelete: "set null",
    }),
    supplierInvoice: text("supplier_invoice"),
    status: text("status", { enum: PURCHASE_STATUSES }).notNull().default("ordered"),
    total: money("total").notNull().default(0),
    notes: text("notes"),
    orderedAt: timestamp("ordered_at", { withTimezone: true }).notNull().defaultNow(),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("purchases_pharmacy_idx").on(t.pharmacyId, t.orderedAt),
    index("purchases_branch_idx").on(t.branchId, t.orderedAt),
  ],
);

export const purchaseItems = pgTable(
  "purchase_items",
  {
    id: id(),
    purchaseId: uuid("purchase_id")
      .notNull()
      .references(() => purchases.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    batchNumber: text("batch_number"),
    // YYYY-MM-DD
    expiryDate: date("expiry_date", { mode: "string" }),
    quantity: integer("quantity").notNull(),
    costPrice: money("cost_price").notNull().default(0),
    // Manufacturer or importer, for the ข.ย.10 / ข.ย.11 sheet headers.
    manufacturer: text("manufacturer"),
  },
  (t) => [index("purchase_items_purchase_idx").on(t.purchaseId)],
);

/**
 * What a supplier calls one of our products, remembered from bills people have
 * checked, so the next bill fills itself in. One row per supplier, item and
 * unit: the same item sold by the box and by the strip has two.
 */
export const supplierItems = pgTable(
  "supplier_items",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "cascade" }),
    // "code:P-1042", or "name:…" when the bill has no product codes (itemKey in lib/bill-match).
    itemKey: text("item_key").notNull(),
    // The bill's unit, normalised (unitKey in lib/bill-match); "" when it has none.
    unitKey: text("unit_key").notNull().default(""),
    // As last printed on a bill, for people to read.
    name: text("name").notNull(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    // Our units in one of the supplier's: 20 for a box of 20 strips sold by the strip.
    factor: integer("factor").notNull().default(1),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("supplier_items_key_idx").on(t.supplierId, t.itemKey, t.unitKey),
    index("supplier_items_product_idx").on(t.productId),
  ],
);

/**
 * Photos of the supplier's bill a purchase was filled in from, in page order.
 * A photo is stored when it is read and has no purchase until the bill is
 * saved; ones that never got a purchase are removed later (lib/bill-photos).
 */
export const purchasePhotos = pgTable(
  "purchase_photos",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    purchaseId: uuid("purchase_id").references(() => purchases.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    page: integer("page").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    index("purchase_photos_purchase_idx").on(t.purchaseId, t.page),
    index("purchase_photos_unused_idx")
      .on(t.pharmacyId, t.createdAt)
      .where(sql`${t.purchaseId} is null`),
  ],
);

export const batches = pgTable(
  "batches",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    batchNumber: text("batch_number"),
    // YYYY-MM-DD, null = no expiry.
    expiryDate: date("expiry_date", { mode: "string" }),
    // Units currently on hand in this batch.
    quantity: integer("quantity").notNull().default(0),
    costPrice: money("cost_price").notNull().default(0),
    purchaseId: uuid("purchase_id").references(() => purchases.id, {
      onDelete: "set null",
    }),
    // Manufacturer or importer, for the ข.ย.10 / ข.ย.11 sheet headers.
    manufacturer: text("manufacturer"),
    createdAt: createdAt(),
  },
  (t) => [
    index("batches_pharmacy_product_idx").on(t.pharmacyId, t.productId),
    index("batches_pharmacy_expiry_idx").on(t.pharmacyId, t.expiryDate),
    index("batches_branch_product_idx").on(t.branchId, t.productId),
  ],
);

export const stockMovements = pgTable(
  "stock_movements",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    batchId: uuid("batch_id").references(() => batches.id, { onDelete: "set null" }),
    type: text("type", { enum: MOVEMENT_TYPES }).notNull(),
    // Signed: positive adds stock, negative removes it.
    quantity: integer("quantity").notNull(),
    reason: text("reason"),
    // Sale, purchase or transfer id this movement belongs to, when there is one.
    referenceId: uuid("reference_id"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("stock_movements_pharmacy_idx").on(t.pharmacyId, t.createdAt),
    index("stock_movements_branch_idx").on(t.branchId, t.createdAt),
  ],
);

export const customers = pgTable(
  "customers",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    phone: text("phone"),
    email: text("email"),
    address: text("address"),
    notes: text("notes"),
    // Pre-fill full tax receipts: tax ID and head office / branch number.
    taxIdType: text("tax_id_type", { enum: BUYER_ID_TYPES }).notNull().default("tax_id"),
    taxId: text("tax_id"),
    taxBranch: text("tax_branch"),
    // Which selling price the customer pays at the POS.
    priceLevel: text("price_level", { enum: PRICE_LEVELS }).notNull().default("regular"),
    createdAt: createdAt(),
  },
  (t) => [index("customers_pharmacy_idx").on(t.pharmacyId)],
);

export const sales = pgTable(
  "sales",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    // Human-readable number, e.g. INV-000123 (see nextInvoiceNumber).
    invoiceNumber: text("invoice_number").notNull(),
    customerId: uuid("customer_id").references(() => customers.id, {
      onDelete: "set null",
    }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    subtotal: money("subtotal").notNull().default(0),
    discount: money("discount").notNull().default(0),
    tax: money("tax").notNull().default(0),
    total: money("total").notNull().default(0),
    paymentMethod: text("payment_method", { enum: PAYMENT_METHODS })
      .notNull()
      .default("cash"),
    amountPaid: money("amount_paid").notNull().default(0),
    changeDue: money("change_due").notNull().default(0),
    status: text("status", { enum: SALE_STATUSES }).notNull().default("completed"),
    // The selling price the items were charged at (the customer's level).
    priceLevel: text("price_level", { enum: PRICE_LEVELS }).notNull().default("regular"),
    // true: the total includes the VAT in `tax`; false (sales before VAT-inclusive
    // pricing): `tax` was added on top of subtotal - discount.
    taxIncluded: boolean("tax_included").notNull().default(true),
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
    notes: text("notes"),
    // The cash drawer session the sale was rung up in (required for cash), and
    // the one whose drawer paid out a cash refund.
    shiftId: uuid("shift_id").references(() => cashShifts.id, { onDelete: "set null" }),
    // Pharmacist on duty in the branch when the sale was made (null: none).
    pharmacistId: uuid("pharmacist_id").references(() => users.id, { onDelete: "set null" }),
    // Full name of the buyer, required when the sale has a ข.ย.10 or ข.ย.11 line.
    buyerName: text("buyer_name"),
    // Sold on a prescription (details in sale_prescriptions; ข.ย.12).
    onPrescription: boolean("on_prescription").notNull().default(false),
    // A specially controlled drug sold without a prescription: the pharmacist
    // who allowed it with their PIN.
    prescriptionWaivedBy: uuid("prescription_waived_by").references(() => users.id, {
      onDelete: "set null",
    }),
    refundShiftId: uuid("refund_shift_id").references(() => cashShifts.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
  },
  (t) => [
    index("sales_pharmacy_created_idx").on(t.pharmacyId, t.createdAt),
    index("sales_branch_created_idx").on(t.branchId, t.createdAt),
    index("sales_shift_idx").on(t.shiftId),
    index("sales_refund_shift_idx").on(t.refundShiftId),
    uniqueIndex("sales_pharmacy_invoice_idx").on(t.pharmacyId, t.invoiceNumber),
  ],
);

export const saleItems = pgTable(
  "sale_items",
  {
    id: id(),
    saleId: uuid("sale_id")
      .notNull()
      .references(() => sales.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    batchId: uuid("batch_id").references(() => batches.id, { onDelete: "set null" }),
    // Snapshot so receipts stay correct if the product is renamed later.
    productName: text("product_name").notNull(),
    quantity: integer("quantity").notNull(),
    unitPrice: money("unit_price").notNull(),
    // Cost of the batch the units came from, for profit reporting.
    costPrice: money("cost_price").notNull().default(0),
    total: money("total").notNull(),
    // The product's legal class and regulatory flags on the day of the sale,
    // so later changes never rewrite the registers. null = sold before legal
    // classes existed.
    legalClass: text("legal_class", { enum: LEGAL_CLASSES }),
    flags: text("flags", { enum: REGULATORY_FLAGS }).array().notNull().default(sql`'{}'::text[]`),
  },
  (t) => [index("sale_items_sale_idx").on(t.saleId)],
);

/** How many of each note and coin, keyed by face value ("1000": 2). */
export type CashCounts = Record<string, number>;

/** One count of the drawer at closing, kept so recounts can be compared. */
export type CashCountAttempt = {
  counts: CashCounts | null;
  total: number;
  expected: number;
  userId: string;
  at: string;
};

/**
 * A cash drawer of a branch (front counter, consult desk, …). Each one has its
 * own sessions; whatever cash a session leaves is counted by the next one.
 * Deactivated, never deleted, so its history stays.
 */
export const cashDrawers = pgTable(
  "cash_drawers",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("cash_drawers_branch_name_idx").on(t.branchId, t.name)],
);

/**
 * A cash drawer session (shift). At most one is open per drawer (closedAt is
 * null). Expected cash = opening balance + cash sales - cash refunds + pay-ins
 * - pay-outs - expenses - drops. Sales and refunds point at the session whose
 * drawer took or paid the cash, so a closed session never changes; its totals
 * are also copied in when it closes.
 */
export const cashShifts = pgTable(
  "cash_shifts",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    drawerId: uuid("drawer_id")
      .notNull()
      .references(() => cashDrawers.id, { onDelete: "cascade" }),
    // Whoever entered their PIN to open it: the person accountable for the drawer.
    openedBy: uuid("opened_by").references(() => users.id, { onDelete: "set null" }),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
    // The float counted into the drawer, and how it was made up.
    openingBalance: money("opening_balance").notNull(),
    openingCounts: jsonb("opening_counts").$type<CashCounts>(),
    // What the previous session of the drawer left in it; null for a drawer's first session.
    previousShiftId: uuid("previous_shift_id"),
    expectedOpening: money("expected_opening"),
    // Counts of the drawer at closing; the last one closes the session.
    countAttempts: jsonb("count_attempts").$type<CashCountAttempt[]>().notNull().default([]),
    closedBy: uuid("closed_by").references(() => users.id, { onDelete: "set null" }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    // Set when the shift closes.
    cashSales: money("cash_sales"),
    cashRefunds: money("cash_refunds"),
    payIns: money("pay_ins"),
    payOuts: money("pay_outs"),
    expenses: money("expenses"),
    drops: money("drops"),
    cardSales: money("card_sales"),
    transferSales: money("transfer_sales"),
    salesCount: integer("sales_count"),
    expectedCash: money("expected_cash"),
    countedCash: money("counted_cash"),
    closingCounts: jsonb("closing_counts").$type<CashCounts>(),
    // counted - expected: positive = over, negative = short.
    difference: money("difference"),
    // The cashier's explanation of a difference.
    note: text("note"),
    // Cash taken to the safe at closing; the rest stays in the drawer for the next session.
    closingDrop: money("closing_drop"),
    closingBag: text("closing_bag"),
    leftInDrawer: money("left_in_drawer"),
    createdAt: createdAt(),
  },
  (t) => [
    index("cash_shifts_pharmacy_idx").on(t.pharmacyId, t.openedAt),
    index("cash_shifts_branch_idx").on(t.branchId, t.openedAt),
    index("cash_shifts_drawer_idx").on(t.drawerId, t.openedAt),
    uniqueIndex("cash_shifts_one_open_idx")
      .on(t.drawerId)
      .where(sql`${t.closedAt} is null`),
  ],
);

/** Cash put into or taken out of the drawer during a shift, other than sales and refunds. */
export const cashMovements = pgTable(
  "cash_movements",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    shiftId: uuid("shift_id")
      .notNull()
      .references(() => cashShifts.id, { onDelete: "cascade" }),
    type: text("type", { enum: CASH_MOVEMENT_TYPES }).notNull(),
    amount: money("amount").notNull(),
    // PAY_IN_CATEGORIES, or PAY_OUT_CATEGORIES for pay-outs recorded before
    // they became expenses; null for drops, no-sales and older rows.
    category: text("category"),
    // Pay-outs: the expense the pay-out was booked as (its category and amount).
    expenseId: uuid("expense_id").references((): AnyPgColumn => expenses.id, {
      onDelete: "set null",
    }),
    reason: text("reason").notNull(),
    // Cash drops: the bag or envelope number and the notes that went in it.
    bagNumber: text("bag_number"),
    counts: jsonb("counts").$type<CashCounts>(),
    // Pay-outs: path of the receipt photo in file storage.
    receiptPath: text("receipt_path"),
    // The manager whose PIN allowed a pay-out over the approval limit.
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("cash_movements_shift_idx").on(t.shiftId, t.createdAt)],
);

/**
 * An item in the manager's review queue (see CASH_REVIEW_KINDS). A pending
 * blocking review keeps its drawer from opening until a manager decides.
 */
export const cashReviews = pgTable(
  "cash_reviews",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    drawerId: uuid("drawer_id")
      .notNull()
      .references(() => cashDrawers.id, { onDelete: "cascade" }),
    shiftId: uuid("shift_id")
      .notNull()
      .references(() => cashShifts.id, { onDelete: "cascade" }),
    movementId: uuid("movement_id").references(() => cashMovements.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: CASH_REVIEW_KINDS }).notNull(),
    // Signed difference for counts (negative = short), the amount for a pay-out.
    amount: money("amount").notNull(),
    blocking: boolean("blocking").notNull().default(false),
    // Whose count or pay-out it is.
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    status: text("status", { enum: CASH_REVIEW_STATUSES }).notNull().default("pending"),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewNote: text("review_note"),
    createdAt: createdAt(),
  },
  (t) => [
    index("cash_reviews_pharmacy_status_idx").on(t.pharmacyId, t.status, t.createdAt),
    index("cash_reviews_shift_idx").on(t.shiftId),
    index("cash_reviews_drawer_idx").on(t.drawerId, t.status),
  ],
);

export const expenseCategories = pgTable(
  "expense_categories",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color", { enum: EXPENSE_COLORS }).notNull().default("teal"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("expense_categories_pharmacy_name_idx").on(t.pharmacyId, t.name)],
);

/** A business cost (rent, salaries, utilities, …) on a calendar day. */
export const expenses = pgTable(
  "expenses",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    // The branch the cost belongs to; null = the whole business (head office).
    branchId: uuid("branch_id").references(() => branches.id, { onDelete: "cascade" }),
    // A category that still has expenses cannot be deleted. NO ACTION rather
    // than RESTRICT: it is checked after the cascade when a pharmacy is deleted.
    categoryId: uuid("category_id")
      .notNull()
      .references(() => expenseCategories.id),
    // YYYY-MM-DD, the pharmacy's own calendar day.
    expenseDate: date("expense_date", { mode: "string" }).notNull(),
    amount: money("amount").notNull(),
    description: text("description").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("expenses_pharmacy_date_idx").on(t.pharmacyId, t.expenseDate),
    index("expenses_category_idx").on(t.categoryId),
  ],
);

/**
 * A customer's regular medicine and when they should come back for more.
 * Customers and products belong to the whole pharmacy, so reminders do too.
 * A sale of the product to the customer moves `nextDueDate` on by
 * `intervalDays` from the day of the sale.
 */
export const refillReminders = pgTable(
  "refill_reminders",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    // How many days one refill lasts.
    intervalDays: integer("interval_days").notNull(),
    // YYYY-MM-DD, the pharmacy's own calendar day.
    nextDueDate: date("next_due_date", { mode: "string" }).notNull(),
    lastRefillDate: date("last_refill_date", { mode: "string" }),
    // Paused reminders are kept but never come due.
    isActive: boolean("is_active").notNull().default(true),
    notes: text("notes"),
    createdAt: createdAt(),
  },
  (t) => [
    index("refill_reminders_pharmacy_due_idx").on(t.pharmacyId, t.nextDueDate),
    uniqueIndex("refill_reminders_customer_product_idx").on(t.customerId, t.productId),
  ],
);

/**
 * A pharmacy's AI settings: the AI provider it uses, its API keys and which AI
 * features are on. No row means the defaults (no key, every feature on). Keys
 * are stored encrypted (src/lib/secrets.ts) and never sent back to the browser.
 * The key of the provider that is not in use stays, so switching back is easy.
 */
export const aiSettings = pgTable("ai_settings", {
  pharmacyId: uuid("pharmacy_id")
    .primaryKey()
    .references(() => pharmacies.id, { onDelete: "cascade" }),
  provider: text("provider", { enum: AI_PROVIDERS }).notNull().default("openai"),
  openaiKey: text("openai_key"),
  // Last characters of the key, to show which key is saved.
  openaiKeyHint: text("openai_key_hint"),
  anthropicKey: text("anthropic_key"),
  anthropicKeyHint: text("anthropic_key_hint"),
  predictionsEnabled: boolean("predictions_enabled").notNull().default(true),
  expiryEnabled: boolean("expiry_enabled").notNull().default(true),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * An alert for the pharmacy (low stock, expiry, subscription). The text is
 * built from `type` and `data` when shown, so it follows the reader's language.
 * `key` names the condition (and, for alerts that repeat, the week), so a scan
 * never creates the same alert twice.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    // Stock alerts belong to a branch; subscription alerts (null) to the whole pharmacy.
    branchId: uuid("branch_id").references(() => branches.id, { onDelete: "cascade" }),
    // Only this person sees it (an answer to what they asked); null = by role and branch.
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    type: text("type", { enum: NOTIFICATION_TYPES }).notNull(),
    key: text("key").notNull(),
    data: jsonb("data").$type<Record<string, string | number | null>>().notNull(),
    // Shared by everyone in the pharmacy; null = unread.
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("notifications_pharmacy_key_idx").on(t.pharmacyId, t.key),
    index("notifications_pharmacy_created_idx").on(t.pharmacyId, t.createdAt),
  ],
);

/** Stock sent from one branch of a pharmacy to another. */
export const stockTransfers = pgTable(
  "stock_transfers",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    // Human-readable number, e.g. TR-000004 (see nextTransferReference).
    reference: text("reference").notNull(),
    fromBranchId: uuid("from_branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    toBranchId: uuid("to_branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    status: text("status", { enum: TRANSFER_STATUSES }).notNull().default("in_transit"),
    notes: text("notes"),
    sentBy: uuid("sent_by").references(() => users.id, { onDelete: "set null" }),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    // Set when the transfer is received or cancelled.
    closedBy: uuid("closed_by").references(() => users.id, { onDelete: "set null" }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("stock_transfers_pharmacy_idx").on(t.pharmacyId, t.sentAt),
    uniqueIndex("stock_transfers_pharmacy_reference_idx").on(t.pharmacyId, t.reference),
  ],
);

/**
 * One batch's worth of a transfer. The batch number, expiry and cost travel
 * with the stock so the receiving branch gets the same batch.
 */
export const stockTransferItems = pgTable(
  "stock_transfer_items",
  {
    id: id(),
    transferId: uuid("transfer_id")
      .notNull()
      .references(() => stockTransfers.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    // The sending branch's batch the units came out of (returned to it on cancel).
    sourceBatchId: uuid("source_batch_id").references(() => batches.id, {
      onDelete: "set null",
    }),
    batchNumber: text("batch_number"),
    // YYYY-MM-DD, null = no expiry.
    expiryDate: date("expiry_date", { mode: "string" }),
    quantity: integer("quantity").notNull(),
    costPrice: money("cost_price").notNull().default(0),
  },
  (t) => [index("stock_transfer_items_transfer_idx").on(t.transferId)],
);

/**
 * One branch asking another for stock. Named like a transfer: fromBranch is
 * asked to send, toBranch needs the stock. Sending it makes a transfer.
 */
export const stockRequests = pgTable(
  "stock_requests",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    fromBranchId: uuid("from_branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    toBranchId: uuid("to_branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    status: text("status", { enum: STOCK_REQUEST_STATUSES }).notNull().default("pending"),
    notes: text("notes"),
    requestedBy: uuid("requested_by").references(() => users.id, { onDelete: "set null" }),
    // Set when the request is sent, declined or cancelled.
    closedBy: uuid("closed_by").references(() => users.id, { onDelete: "set null" }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    declineReason: text("decline_reason"),
    // The transfer that answered it. Cancelling that transfer reopens the request.
    transferId: uuid("transfer_id").references(() => stockTransfers.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("stock_requests_pharmacy_idx").on(t.pharmacyId, t.createdAt),
    index("stock_requests_transfer_idx").on(t.transferId),
  ],
);

export const stockRequestItems = pgTable(
  "stock_request_items",
  {
    requestId: uuid("request_id")
      .notNull()
      .references(() => stockRequests.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    // Units asked for; what was really sent is on the transfer.
    quantity: integer("quantity").notNull(),
  },
  (t) => [primaryKey({ columns: [t.requestId, t.productId] })],
);

/**
 * A full tax receipt (Thai ใบกำกับภาษีเต็มรูป) for a sale, with its own running
 * number and the buyer's details as they were when it was issued. One per sale.
 */
export const taxInvoices = pgTable(
  "tax_invoices",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    saleId: uuid("sale_id")
      .notNull()
      .references(() => sales.id, { onDelete: "cascade" }),
    number: text("number").notNull(),
    buyerName: text("buyer_name").notNull(),
    buyerIdType: text("buyer_id_type", { enum: BUYER_ID_TYPES }).notNull().default("tax_id"),
    // A 13-digit tax ID, or a passport number (buyerIdType).
    buyerTaxId: text("buyer_tax_id").notNull(),
    buyerAddress: text("buyer_address").notNull(),
    // "Head office" (สำนักงานใหญ่) or a branch number.
    buyerBranch: text("buyer_branch"),
    issuedBy: uuid("issued_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("tax_invoices_sale_idx").on(t.saleId),
    uniqueIndex("tax_invoices_pharmacy_number_idx").on(t.pharmacyId, t.number),
    index("tax_invoices_pharmacy_created_idx").on(t.pharmacyId, t.createdAt),
  ],
);

/**
 * A credit note (ใบลดหนี้) cancelling a full tax receipt when its sale is
 * refunded: refunds are whole sales, so it credits the full amount.
 */
export const creditNotes = pgTable(
  "credit_notes",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    taxInvoiceId: uuid("tax_invoice_id")
      .notNull()
      .references(() => taxInvoices.id, { onDelete: "cascade" }),
    saleId: uuid("sale_id")
      .notNull()
      .references(() => sales.id, { onDelete: "cascade" }),
    number: text("number").notNull(),
    reason: text("reason").notNull(),
    issuedBy: uuid("issued_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("credit_notes_tax_invoice_idx").on(t.taxInvoiceId),
    uniqueIndex("credit_notes_pharmacy_number_idx").on(t.pharmacyId, t.number),
  ],
);

/** Photos of a product; one of them is its main photo. Files live in private storage. */
export const productImages = pgTable(
  "product_images",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    isMain: boolean("is_main").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index("product_images_product_idx").on(t.productId, t.createdAt),
    // At most one main photo per product.
    uniqueIndex("product_images_one_main_idx")
      .on(t.productId)
      .where(sql`${t.isMain}`),
  ],
);

// ---------------------------------------------------------------------------
// Drug database (platform-wide, managed by the super admin)
//
// A copy of the client's "StockYaa drug info database" Google Sheet, replaced
// as a whole by each sync (src/lib/drug-database.ts). It is shared by every
// pharmacy, so these tables have no pharmacy_id. The chain from a product to
// its label is tpu_id -> gpu_id -> ingredient -> dose rule (src/lib/dosing.ts).
// Rows keep the sheet's approved flag: only approved rows pre-fill a label.
// `hasErrors` marks a row with a value the sync could not read; such a row
// is never used for a dose, not even in test mode.
// ---------------------------------------------------------------------------

const measure = (name: string) => numeric(name, { mode: "number" });

export const DOSE_MODES = ["fixed", "rule", "lead", "none"] as const;
export const PATIENT_GROUPS = ["adult", "child"] as const;

/** TMT trade products (TPU): every registered brand of a medicine in Thailand. */
export const drugTmtProducts = pgTable(
  "drug_tmt_products",
  {
    tpuId: integer("tpu_id").primaryKey(),
    gpuId: integer("gpu_id").notNull(),
    tradeName: text("trade_name").notNull(),
    manufacturer: text("manufacturer"),
  },
  (t) => [index("drug_tmt_products_gpu_idx").on(t.gpuId)],
);

/**
 * TMT generic products (GPU) with the label columns. A GPU can have more than
 * one row (one per patient group or age band); the TMT columns, dose_mode,
 * round_to and warning labels are the same on each.
 */
export const drugGpus = pgTable(
  "drug_gpus",
  {
    id: id(),
    gpuId: integer("gpu_id").notNull(),
    /** Row number in the sheet, to point at it in messages. */
    sheetRow: integer("sheet_row").notNull(),
    gpuName: text("gpu_name").notNull(),
    activeIngredient: text("active_ingredient"),
    strength: text("strength"),
    dosageForm: text("dosage_form"),
    route: text("route"),
    dispUnit: text("disp_unit"),
    combination: boolean("combination").notNull().default(false),
    doseMode: text("dose_mode"),
    doseIngredient: text("dose_ingredient"),
    roundTo: measure("round_to"),
    patientGroup: text("patient_group"),
    indicationEn: text("indication_en"),
    indicationTh: text("indication_th"),
    amountPerDose: measure("amount_per_dose"),
    amountPerDoseMax: measure("amount_per_dose_max"),
    amountUnit: text("amount_unit"),
    timesPerDayMax: measure("times_per_day_max"),
    intervalHoursMin: measure("interval_hours_min"),
    asNeeded: boolean("as_needed").notNull().default(false),
    maxPerDay: measure("max_per_day"),
    maxPerDayUnit: text("max_per_day_unit"),
    maxDays: measure("max_days"),
    minAgeMonths: measure("min_age_months"),
    maxAgeMonths: measure("max_age_months"),
    minWeightKg: measure("min_weight_kg"),
    maxWeightKg: measure("max_weight_kg"),
    timing: text("timing"),
    warningLabel1: text("warning_label_1"),
    warningLabel2: text("warning_label_2"),
    warningLabel3: text("warning_label_3"),
    noteEn: text("note_en"),
    noteTh: text("note_th"),
    version: integer("version"),
    approved: boolean("approved").notNull().default(false),
    hasErrors: boolean("has_errors").notNull().default(false),
  },
  (t) => [index("drug_gpus_gpu_idx").on(t.gpuId)],
);

/** One row per ingredient of a GPU, with its strength as numbers. */
export const drugGpuIngredients = pgTable(
  "drug_gpu_ingredients",
  {
    gpuId: integer("gpu_id").notNull(),
    position: integer("position").notNull(),
    ingredient: text("ingredient").notNull(),
    ingredientStrength: text("ingredient_strength"),
    route: text("route"),
    strengthAmount: measure("strength_amount"),
    strengthUnit: text("strength_unit"),
    perAmount: measure("per_amount"),
    perUnit: text("per_unit"),
  },
  (t) => [primaryKey({ columns: [t.gpuId, t.position] })],
);

/** Dose rules: one row per ingredient, route, patient group and age or weight band. */
export const drugDosing = pgTable(
  "drug_dosing",
  {
    id: id(),
    sheetRow: integer("sheet_row").notNull(),
    ingredient: text("ingredient").notNull(),
    route: text("route").notNull(),
    dosageForm: text("dosage_form"),
    patientGroup: text("patient_group"),
    indicationEn: text("indication_en"),
    indicationTh: text("indication_th"),
    doseBasis: text("dose_basis"),
    doseLow: measure("dose_low"),
    doseHigh: measure("dose_high"),
    doseUnit: text("dose_unit"),
    dosePeriod: text("dose_period"),
    timesPerDayMax: measure("times_per_day_max"),
    intervalHoursMin: measure("interval_hours_min"),
    asNeeded: boolean("as_needed").notNull().default(false),
    maxSingleDose: measure("max_single_dose"),
    maxSingleDoseUnit: text("max_single_dose_unit"),
    maxPerDay: measure("max_per_day"),
    maxPerDayUnit: text("max_per_day_unit"),
    maxDays: measure("max_days"),
    minAgeMonths: measure("min_age_months"),
    maxAgeMonths: measure("max_age_months"),
    minWeightKg: measure("min_weight_kg"),
    maxWeightKg: measure("max_weight_kg"),
    timing: text("timing"),
    noteEn: text("note_en"),
    noteTh: text("note_th"),
    source: text("source"),
    version: integer("version"),
    approved: boolean("approved").notNull().default(false),
    hasErrors: boolean("has_errors").notNull().default(false),
  },
  (t) => [index("drug_dosing_ingredient_idx").on(t.ingredient, t.route)],
);

/** The information card for an ingredient given by a route. */
export const drugInfo = pgTable(
  "drug_info",
  {
    ingredient: text("ingredient").notNull(),
    route: text("route").notNull(),
    nameTh: text("name_th"),
    drugClass: text("drug_class"),
    /** The card's text sections, keyed by sheet column (indication_en, …). */
    sections: jsonb("sections").$type<Record<string, string>>().notNull(),
    source: text("source"),
    version: integer("version"),
    approved: boolean("approved").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.ingredient, t.route] })],
);

/** Warning sticker texts, by code (W001, …). */
export const drugWarningLabels = pgTable("drug_warning_labels", {
  code: text("code").primaryKey(),
  textEn: text("text_en"),
  textTh: text("text_th"),
  // Must appear on the patient's label: printed on a second sticker if it does not fit.
  mustPrint: boolean("must_print").notNull().default(false),
  version: integer("version"),
  approved: boolean("approved").notNull().default(false),
});

export type DrugSyncProblem =
  | "number"
  | "wholeNumber"
  | "yesNo"
  | "value"
  | "required"
  | "duplicate"
  // A Dosing row whose numbers contradict each other (dose above its own limits).
  | "inconsistent";
export type DrugSyncIssue = { tab: string; row: number; column: string; value: string; problem: DrugSyncProblem };

/** One row per sync of the drug database; the latest is what is loaded. */
/**
 * Platform-wide: which ingredients give a product a regulatory flag (ข.ย.11,
 * sale limits), from the อย. notices. A product gets the flag when any of its
 * TMT ingredients contains `ingredient` (case-insensitive) and its dosage form
 * is in `formGroup`. Kept as data so a new notice only means editing rows.
 */
export const regulatoryIngredientFlags = pgTable(
  "regulatory_ingredient_flags",
  {
    id: id(),
    ingredient: text("ingredient").notNull(),
    flag: text("flag", { enum: REGULATORY_FLAGS }).notNull(),
    formGroup: text("form_group", { enum: FORM_GROUPS }).notNull().default("any"),
    sourceNote: text("source_note"),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("regulatory_ingredient_flags_key_idx").on(t.ingredient, t.flag, t.formGroup)],
);

/**
 * Platform-wide: the legal quantity limits per sale (ประกาศ อย. หลักเกณฑ์
 * วิธีการ และเงื่อนไขในการขายยา พ.ศ. 2558). The cart lines with `flag` whose
 * dosage form is in `formGroup` are added together: at most `maxUnits`
 * tablets, capsules or bottles and at most `maxVolumeMl` ml of liquid, and
 * the cashier confirms the buyer is at least `minBuyerAge`. Kept as data so a
 * new notice only means editing a row (super admin).
 */
export const saleLimitRules = pgTable(
  "sale_limit_rules",
  {
    id: id(),
    flag: text("flag", { enum: REGULATORY_FLAGS }).notNull(),
    formGroup: text("form_group", { enum: FORM_GROUPS }).notNull().default("any"),
    maxUnits: integer("max_units"),
    maxVolumeMl: integer("max_volume_ml"),
    minBuyerAge: integer("min_buyer_age"),
    messageTh: text("message_th").notNull(),
    messageEn: text("message_en").notNull(),
    sourceNote: text("source_note"),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("sale_limit_rules_key_idx").on(t.flag, t.formGroup)],
);

export const drugDatabaseSyncs = pgTable("drug_database_syncs", {
  id: id(),
  sourceUrl: text("source_url").notNull(),
  /** Rows loaded per tab, and how many of them are approved. */
  counts: jsonb("counts").$type<Record<string, { rows: number; approved?: number }>>().notNull(),
  /** Cells the sync could not read (the first few hundred). */
  issues: jsonb("issues").$type<DrugSyncIssue[]>().notNull(),
  issueCount: integer("issue_count").notNull().default(0),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

/**
 * What was printed on each dispensing label: the record of what was dispensed
 * (Thai GPP). Branch data. Holds patient names, so it is shown to admins and
 * managers only, and never in reports. A label printed from the POS before
 * the sale is completed has no sale.
 */
export const dispensedLabels = pgTable(
  "dispensed_labels",
  {
    id: id(),
    pharmacyId: uuid("pharmacy_id")
      .notNull()
      .references(() => pharmacies.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    saleId: uuid("sale_id").references(() => sales.id, { onDelete: "set null" }),
    productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
    // Who printed it, and the pharmacist named on it.
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    pharmacistId: uuid("pharmacist_id").references(() => users.id, { onDelete: "set null" }),
    pharmacistName: text("pharmacist_name").notNull(),
    pharmacistLicense: text("pharmacist_license").notNull(),
    patientName: text("patient_name").notNull(),
    language: text("language", { enum: LABEL_LANGUAGES }).notNull(),
    preset: text("preset", { enum: LABEL_PRESETS }).notNull(),
    // The template printed; a blank label has no product and is written by hand.
    template: text("template", { enum: LABEL_TEMPLATES }).notNull().default("standard"),
    copies: integer("copies").notNull().default(1),
    indication: text("indication").notNull(),
    /** The label exactly as printed (drug, quantity, directions, slots, warnings). */
    printed: jsonb("printed").$type<Record<string, unknown>>().notNull(),
    /** The Thai suggestion for the same item, kept when the label was printed in English. */
    thai: jsonb("thai").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [
    index("dispensed_labels_pharmacy_idx").on(t.pharmacyId, t.createdAt),
    index("dispensed_labels_sale_idx").on(t.saleId),
  ],
);

// ---------------------------------------------------------------------------
// Relations (for db.query.*)
// ---------------------------------------------------------------------------

export const pharmaciesRelations = relations(pharmacies, ({ one, many }) => ({
  plan: one(plans, { fields: [pharmacies.planId], references: [plans.id] }),
  users: many(users),
  branches: many(branches),
}));

export const branchesRelations = relations(branches, ({ one }) => ({
  pharmacy: one(pharmacies, { fields: [branches.pharmacyId], references: [pharmacies.id] }),
}));

export const usersRelations = relations(users, ({ one }) => ({
  pharmacy: one(pharmacies, {
    fields: [users.pharmacyId],
    references: [pharmacies.id],
  }),
}));

export const productsRelations = relations(products, ({ one, many }) => ({
  category: one(categories, {
    fields: [products.categoryId],
    references: [categories.id],
  }),
  batches: many(batches),
}));

export const batchesRelations = relations(batches, ({ one }) => ({
  product: one(products, { fields: [batches.productId], references: [products.id] }),
}));

export const purchasesRelations = relations(purchases, ({ one, many }) => ({
  supplier: one(suppliers, {
    fields: [purchases.supplierId],
    references: [suppliers.id],
  }),
  items: many(purchaseItems),
}));

export const purchaseItemsRelations = relations(purchaseItems, ({ one }) => ({
  purchase: one(purchases, {
    fields: [purchaseItems.purchaseId],
    references: [purchases.id],
  }),
  product: one(products, {
    fields: [purchaseItems.productId],
    references: [products.id],
  }),
}));

export const salesRelations = relations(sales, ({ one, many }) => ({
  customer: one(customers, {
    fields: [sales.customerId],
    references: [customers.id],
  }),
  user: one(users, { fields: [sales.userId], references: [users.id] }),
  items: many(saleItems),
}));

export const saleItemsRelations = relations(saleItems, ({ one }) => ({
  sale: one(sales, { fields: [saleItems.saleId], references: [sales.id] }),
  product: one(products, { fields: [saleItems.productId], references: [products.id] }),
}));

export const stockMovementsRelations = relations(stockMovements, ({ one }) => ({
  product: one(products, {
    fields: [stockMovements.productId],
    references: [products.id],
  }),
  batch: one(batches, { fields: [stockMovements.batchId], references: [batches.id] }),
  user: one(users, { fields: [stockMovements.userId], references: [users.id] }),
}));

export type Plan = typeof plans.$inferSelect;
export type BillingPayment = typeof billingPayments.$inferSelect;
export type Pharmacy = typeof pharmacies.$inferSelect;
export type Branch = typeof branches.$inferSelect;
export type User = typeof users.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type Product = typeof products.$inferSelect;
export type Supplier = typeof suppliers.$inferSelect;
export type Purchase = typeof purchases.$inferSelect;
export type PurchaseItem = typeof purchaseItems.$inferSelect;
export type Batch = typeof batches.$inferSelect;
export type StockMovement = typeof stockMovements.$inferSelect;
export type Customer = typeof customers.$inferSelect;
export type Sale = typeof sales.$inferSelect;
export type SaleItem = typeof saleItems.$inferSelect;
export type PriceLevel = (typeof PRICE_LEVELS)[number];
export type TaxInvoice = typeof taxInvoices.$inferSelect;
export type CreditNote = typeof creditNotes.$inferSelect;
export type BuyerIdType = (typeof BUYER_ID_TYPES)[number];
export type DocumentSeries = (typeof DOCUMENT_SERIES)[number];
export type ProductImage = typeof productImages.$inferSelect;
export type CashDrawer = typeof cashDrawers.$inferSelect;
export type CashShift = typeof cashShifts.$inferSelect;
export type CashMovement = typeof cashMovements.$inferSelect;
export type CashMovementType = (typeof CASH_MOVEMENT_TYPES)[number];
export type CashReview = typeof cashReviews.$inferSelect;
export type CashReviewKind = (typeof CASH_REVIEW_KINDS)[number];
export type CashReviewStatus = (typeof CASH_REVIEW_STATUSES)[number];
export type ExpenseCategory = typeof expenseCategories.$inferSelect;
export type ExpenseColor = (typeof EXPENSE_COLORS)[number];
export type Expense = typeof expenses.$inferSelect;
export type RefillReminder = typeof refillReminders.$inferSelect;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
export type LegalClass = (typeof LEGAL_CLASSES)[number];
export type RegulatoryFlag = (typeof REGULATORY_FLAGS)[number];
export type FormGroup = (typeof FORM_GROUPS)[number];
export type SaleLimitRule = typeof saleLimitRules.$inferSelect;
export type RosterKind = (typeof ROSTER_KINDS)[number];
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export type RequestLeaveKind = (typeof REQUEST_LEAVE_KINDS)[number];
export type ShiftPref = (typeof SHIFT_PREFS)[number];
export type Schedule = typeof schedules.$inferSelect;
export type ScheduleWish = typeof scheduleWishes.$inferSelect;
export type LeaveRequest = typeof leaveRequests.$inferSelect;
export type ShiftRequest = typeof shiftRequests.$inferSelect;
export type LeaveKind = (typeof LEAVE_KINDS)[number];
export type PayrollStatus = (typeof PAYROLL_STATUSES)[number];
export type PayrollLineKind = (typeof PAYROLL_LINE_KINDS)[number];
export type ManualLineKind = (typeof MANUAL_LINE_KINDS)[number];
export type RosterEntry = typeof rosterEntries.$inferSelect;
export type StaffingRule = typeof staffingRules.$inferSelect;
export type ShiftTemplate = typeof shiftTemplates.$inferSelect;
export type LeaveRecord = typeof leaveRecords.$inferSelect;
export type ProductLegalClass = typeof productLegalClasses.$inferSelect;
export type CommissionMethod = (typeof COMMISSION_METHODS)[number];
export type StaffProfile = typeof staffProfiles.$inferSelect;
export type PayrollSettings = typeof payrollSettings.$inferSelect;
export type PayrollRun = typeof payrollRuns.$inferSelect;
export type PayrollLine = typeof payrollLines.$inferSelect;
export type PayrollSlip = typeof payrollSlips.$inferSelect;
export type SalaryAdvance = typeof salaryAdvances.$inferSelect;
export type StaffPosition = (typeof STAFF_POSITIONS)[number];
export type PayType = (typeof PAY_TYPES)[number];
export type OtMode = (typeof OT_MODES)[number];
export type WhtType = (typeof WHT_TYPES)[number];
export type ClockSource = (typeof CLOCK_SOURCES)[number];
export type TimeEntry = typeof timeEntries.$inferSelect;
export type DutyEndReason = (typeof DUTY_END_REASONS)[number];
export type PharmacistSession = typeof pharmacistSessions.$inferSelect;
export type RegisterForm = (typeof REGISTER_FORMS)[number];
export type RegisterEntry = typeof registerEntries.$inferSelect;
export type SalePrescription = typeof salePrescriptions.$inferSelect;
export type Notification = typeof notifications.$inferSelect;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];
export type StockRequestStatus = (typeof STOCK_REQUEST_STATUSES)[number];
export type StockRequest = typeof stockRequests.$inferSelect;
export type StockTransfer = typeof stockTransfers.$inferSelect;
export type StockTransferItem = typeof stockTransferItems.$inferSelect;
