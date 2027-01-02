<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# StockYaa

Multi-tenant pharmacy management SaaS. A **super admin** (`/superadmin`) creates pharmacies and manages their subscriptions; each **pharmacy admin** manages one pharmacy (`/dashboard`, `/pos`, `/products`, …). Target market is Thailand.

A pharmacy has one or more **branches** (`/branches`; the plan's `maxBranches` caps the active ones). Products, prices, categories, suppliers, customers and settings are shared by the whole pharmacy; **stock, sales, purchases and the cash drawer belong to one branch**. Admins work in every branch; managers and staff in their main one (`users.branchId`, which payroll uses) plus any in `user_branches`. Whoever has several switches from the header (`stockyaa_branch` cookie) and works in one at a time. Stock moves between branches through `/transfers` (sent, in transit, then received or cancelled). A branch asks another for stock through `/transfers/requests`; anyone in the asked branch can answer, and sending makes a transfer.

The month's roster can be made from staff wishes: staff send them (and ask for leave or a changed shift) on `/staff/wishes`; managers answer, build a draft with the fixed rules of `src/lib/schedule.ts`, and approve it into the roster on `/staff/schedule`. Staff actions only write requests; after approval `roster_entries` is the truth, and every shift change passes `src/lib/roster-write.ts`. A notification with a `userId` is seen by that person only.

A purchase can be filled in from photos of the supplier's bill (`/purchases/scan`, AI through the pharmacy's own key at the provider it chose on `/ai/settings`, OpenAI or Anthropic: `src/lib/photo-reader.ts` picks the reader, `openai-vision.ts` or `anthropic-vision.ts`; names and key formats are in `ai-providers.ts`). The AI only copies text; dates, matching, pack sizes and totals are worked out in `src/lib/bill-read.ts`, `bill-match.ts` and `bill-review.ts` (pure, tested). **Nothing the AI read reaches stock before a person ticks its row**: the app never sets `confirmed` itself, not even for remembered matches, and warnings about the whole bill need an answer. Free goods share the cost of the paid ones of the same product (the client's decision); a free row joins its paid row in `joinFreeRows`. It saves through `createPurchase`, like a purchase typed by hand.

Shelf price tags (`/products/tags`, A4 or stickers; layout and bars in `src/lib/shelf-tags.ts` and `barcode.ts`, pure, tested) are printed per branch. `shelf_tag_prints` keeps the **price on the last tag** of each product in each branch, and a product needs a new tag when that differs from `salePrice`. It is written only after a person says the tags came out, and `checkTags` refuses to print prices that changed while the page was open. Unit names in both languages: `src/lib/units.ts`. Only admins and managers change the prices of a saved product (`saveProduct` ignores them from staff); anyone can price a new one.

## Standing requirements

- **Bilingual: English and Thai.** No hard-coded UI text, ever. Every string lives in `src/i18n/messages/en/<namespace>.ts` with the same key in `src/i18n/messages/th/<namespace>.ts` (the Thai file is typed `typeof en`, so a missing key fails type-check). Keys are `"namespace.key"`; placeholders are `{name}`.
  - Server components and actions: `const t = await getT()` from `@/i18n/server`.
  - Client components: `const t = useT()` from `@/i18n/client`.
- **Dark mode.** The theme is a cookie read by the root layout (no script, no flash); with no cookie the system preference applies. Use only the semantic colour tokens from `src/app/globals.css` (`bg-background`, `bg-card`, `bg-muted`, `text-foreground`, `text-muted-foreground`, `border-border`, `bg-primary`, `text-primary-foreground`, `bg-accent`, `text-destructive`, `text-success`, `text-warning`, `text-info`, e.g. `bg-success/15`). Never raw palette classes (`bg-white`, `text-gray-500`, `bg-emerald-100`), which break dark mode.
- **Tenant isolation.** Every pharmacy page and server action starts with `const { user, pharmacy, branch } = await requirePharmacy()` and every query filters on `pharmacy.id`, including updates and deletes addressed by id. Super admin pages and actions start with `requireSuperAdmin()`. Never trust an id from the client without the pharmacy filter.
- **Branch isolation.** Queries on branch data (`batches`, `stock_movements`, `sales`, `purchases`, `cash_shifts`, and their child tables through them) also filter on the branch: `inScope(table, branchScope(branch))` from `src/lib/branches.ts`. A row of another branch is "not found". The type checker does not catch a missing read filter, so check by hand. Cross-branch views are deliberate and admin-only: the dashboard and reports through `resolveReportScope` (`src/lib/report-scope.ts`, `?branch=`), and transfers and requests with `?scope=all`; customers stay pharmacy-wide. The exception is stock **quantities** of other branches (`stockPerBranch` / `stockElsewhere` in `src/lib/stock.ts`), which every role sees; never add costs there, and transfer costs are hidden from staff (`isManager`). To list the people of a branch use `worksInBranch(branch.id)`, not `users.branchId`. Actions that write branch data start with `if (branchChanged(formData, branch)) return { ok: false, message: t("branches.changedElsewhere") }` (`useFormAction` sends the rendering branch automatically); actions without FormData take the branch id explicitly. Admin-only pages check `canSwitchBranch(user)` (true for admins only, although staff with several branches can switch too).
- **Database** is Postgres through Drizzle (`src/db/schema.ts`). Locally it is embedded PGlite in `./.pglite` (auto-migrated and seeded); production is Supabase via `DATABASE_URL`. No Supabase-specific or Stripe code yet; both come later.

## Conventions

- Follow `src/app/(pharmacy)/suppliers/` as the model module: `page.tsx` (server component: list, search, pagination), `actions.ts` (`"use server"`, zod validation, returns `ActionState`), a client form component using `useFormAction`.
- UI kit in `src/components/ui/`: `Button`/`buttonClass`, `Input`/`Select`/`Textarea`/`Field`, `Card`/`StatCard`/`Badge`, `Table` parts, `PageHeader`/`Toolbar`/`EmptyState`, `Modal`/`ModalFooter`, `ConfirmButton`, `SearchInput`/`FilterSelect`/`Pagination`. Icons from `lucide-react`.
- Validation helpers in `src/lib/validation.ts`; their error messages are translation keys.
- Money, numbers and dates: `getFormat(pharmacy)` on the server (`@/lib/format-server`), `useFormat()` in client components (`@/components/pharmacy-context`). `f.money`, `f.number`, `f.dateTime` (timestamps), `f.day` (YYYY-MM-DD strings such as expiry dates). Money columns come back from Drizzle as JS numbers; round computed money with `round2`.
- Stock changes go through `src/lib/stock.ts` inside `db.transaction` (`addBatch`, `deductStockFefo`, `changeBatchQuantity`, each with a `branchId`) so every change writes a `stock_movements` row.
- Calendar days and time zones live in `src/lib/dates.ts`: "today" is `todayInTimezone(pharmacy.timezone)`, and date filters turn days into instants with `zonedDayStart` / `zonedRange`. Do not write new offset maths.
- Inside `db.transaction` use only `tx`, never `db`: production may run with a single pooled connection (`DATABASE_POOL_MAX=1`) and a second query on `db` would wait forever.
- Browser-tab titles are translated: `export const generateMetadata = pageTitle("suppliers.title")` from `@/lib/metadata`.
- Code shared by the pharmacy and super admin areas belongs in `src/lib` or `src/components`, not in either route folder.
- SQL aggregates return strings from Postgres: write ``sql<number>`sum(...)`.mapWith(Number)``.
- Sessions carry a fingerprint of the password hash (`src/lib/auth.ts`), so changing a password signs out every other session; call `createSession` again when a user changes their own.
- Components must be pure: no `Date.now()` / `new Date()` during render and no `setState` inside `useEffect` (lint errors). Use `src/lib/time.ts` for the clock.
- Next.js 16: `params` and `searchParams` are Promises; `cookies()` is async.
- After changing `src/db/schema.ts` run `npm run db:generate` and commit the new file in `drizzle/`.
- Checks: `npm run typecheck` and `npm run lint`.
