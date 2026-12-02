# Evama.net / btcmanager — Project Status

This file is a living summary meant to let any new Claude session (or any
developer) pick up this project quickly without needing prior chat history.
Update it whenever a phase of work finishes. The in-app `/tasks` page is the
authoritative, granular roadmap tracker (backed by the `DevTask` table) —
this file is the higher-level narrative companion to it.

## What this is

A personal, multi-asset finance and life dashboard, live at **evama.net**.
Started as a Bitcoin portfolio tracker and grew into a much broader
platform: investments (BTC, Trading 212, Vanguard), UK self-employment
bookkeeping (income/expenses/receipts/bank/tax), vehicle & fuel tracking,
and a document vault with expiry reminders.

- **Repo:** `Honeycrypto25/btcmanager` (GitHub, public)
- **Deploy:** Vercel, auto-deploys `main` → production (evama.net)
- **Stack:** Next.js 16 (App Router, Turbopack), React 19, TypeScript,
  Prisma 7 (`@prisma/adapter-pg`), Neon Postgres, NextAuth v4, Cloudflare
  R2 (file storage), Recharts (charts), Resend (email)
- **Build quirk:** `prisma db push --accept-data-loss` runs automatically
  as part of the Vercel `build` script, so additive schema changes deploy
  themselves — no manual migration step needed for new nullable columns.

## Modules (all live in production)

- **BTC** (`/btc`) — Bitcoin wallet tracking, the original feature.
- **Trading 212** (`/t212`) — live sync via official T212 API, daily cron.
- **Vanguard** (`/vanguard`) — manually-entered holdings (no public API).
- **Investments** (`/investments`) — unified overview of BTC + T212 +
  Vanguard, each in its own currency (never combined into one number).
- **Goals** (`/goals`) — simple progress-bar savings/investment goals.
- **Self Employed** (`/self-employed`) — UK sole-trader bookkeeping:
  - Income & Expenses ledgers, tax-year aware
  - **Receipts** (`/self-employed/receipts`) — photo/PDF upload to R2,
    live Google Cloud Vision OCR auto-fills merchant/amount/VAT/date/
    payment method; can be linked to a vehicle (fuel purchases); can be
    converted directly into an Expense (for cash purchases with no bank
    transaction)
  - **Bank** (`/self-employed/bank`) — CSV statement import (any bank,
    user maps columns), deterministic matching against receipts,
    transactions can be converted to Income/Expense or ignored; date
    range + description filter on the transactions list
  - **Tax** (`/self-employed/tax`) — Income Tax + Class 4 NI estimate
    (UK rates 2022-23 through 2026-27), SIPP contribution simulator
  - Accounting export (CSV/ZIP per tax year), advanced reports (top
    merchants, YoY comparison, trend)
- **Vehicles** (`/vehicles`) — fuel journal (MPG/cost-per-mile from
  consecutive full-tank fill-ups), maintenance records, a **Statistics**
  tab (weekly/monthly consumption & distance charts, MPG↔L/100km toggle,
  price evolution, cheapest-supplier ranking), fuel receipts without a
  mileage reading are still included with an estimated distance (from
  the vehicle's own average MPG, clearly labeled as an estimate).
- **Documents** (`/documents`) — general document vault (R2), retention
  policy + expiry badges, manual delete only.
- **Reminders** (`/reminders`) — expiry/renewal reminders (insurance,
  MOT, etc.), urgency-colored.
- **Tasks** (`/tasks`) — internal dev roadmap tracker (`DevTask` model),
  auto-seeds/advances status on page load; treat as the source of truth
  for "what phase are we in."
- **Facturare** (`/invoicing`) — invoicing module, migrated from the
  standalone "incoice" / "Ledger Loom" app (its own Next.js app + own Neon
  DB + its own single-account JWT login). Now a per-user section like
  every other module: `InvoiceCompany` / `InvoiceClient` / `Invoice`
  Prisma models, gated by NextAuth + `requireSectionAccess("invoicing")`,
  server actions in `src/app/actions/invoices.ts`. Invoice numbering
  (`src/lib/invoices/series.ts`), address formatting
  (`src/lib/invoices/address.ts`) and PDF generation
  (`src/lib/invoices/pdf.ts`, via `pdf-lib`) are ports of incoice's own
  `lib/*` files, kept on plain types so they stay easy to unit-test.
  Generated PDFs are stored as **private** R2 objects
  (`src/lib/r2/invoices.ts`, `users/{userId}/invoices/{invoiceId}.pdf`)
  served through a short-lived signed URL — unlike incoice's original
  Vercel Blob storage, which made every invoice PDF a public, guessable
  URL (invoices carry bank account details). One-off data migration from
  incoice's Neon DB: `scripts/migrate-invoices.ts` (see its header comment
  for how to run it) — regenerates every PDF fresh rather than copying the
  old public blob file. incoice's `billing_period` / saved
  `service_descriptions` feature was NOT ported (the uploaded incoice
  snapshot's `lib/storage.ts` predated that feature — `app/actions.ts`
  referenced it but the table/column didn't exist in the same zip), so
  that's a gap versus incoice's latest state if it was ever finished
  there. Once this module is live and the migration has run, the standalone
  incoice Vercel deployment + its Neon database can be decommissioned.

- **Documente** (`/personal-documents`) — personal/family document vault,
  separate from the vehicle-linked `/documents` module above. Each document
  belongs to a `person` (free text, autocompleted from names used before —
  no fixed family-member list) and is a "series" (`PersonalDocument`) that
  can hold several yearly renewals (`PersonalDocumentVersion`, one file +
  issue/expiry date each) — e.g. "Licență Taxi — Sergiu" keeps every year's
  file, but the list only ever shows the ACTIVE one (whichever version has
  the latest `expiryDate`; see `pickActiveVersion` in
  `src/lib/documents/personal-lifecycle.ts`). The list sorts by that active
  expiry ascending (soonest first) and can be filtered by person, category,
  status and free text. Files live in R2 under their own prefix
  (`src/lib/r2/personal-documents.ts`,
  `users/{userId}/personal-documents/{documentId}/{versionId}.<ext>`),
  deliberately separate from both Receipts and the vehicle Document vault.
  Uploading a new version resets the reminder clock (clears
  `lastReminderSentAt`), so renewing a document is what silences its
  reminders — nothing else does.
  - **Reminders**: `/api/cron/personal-document-reminders` runs once/day
    (`src/lib/email/personal-document-reminders.ts`, via Resend, same
    `REPORT_EMAIL_TO`/`RESEND_API_KEY` env vars as the weekly/monthly
    portfolio reports). Cadence (`shouldSendReminderToday` in
    `personal-lifecycle.ts`): one email at T-30, weekly at T-23/16/9, then
    daily from T-7 onward — including every day after expiry, indefinitely,
    until a new version is uploaded.
  - **Share**: a mail icon per document sends a signed R2 link (7-day
    expiry) to a typed-in recipient email — never the file as an
    attachment, so a sensitive document (ID, passport) doesn't sit
    permanently in someone else's inbox.
  - Gated by `requireSectionAccess("documents")`; mutations (create,
    upload a version, edit, delete) require admin, same pattern as every
    other module.

- **Ipotecă** (`/mortgage`) — admin-only mortgage affordability estimate
  for two self-employed (sole trader) applicants. Upload SA302 / Tax Year
  Overview PDFs per person; figures (self-employment profit, PAYE pay,
  total income, tax due, tax year) are auto-extracted with unpdf
  (`src/lib/mortgage/sa302-parse.ts`) and shown as "de verificat" until
  edited/confirmed. Calculation (`src/lib/mortgage/affordability.ts`, pure)
  shows latest year / 2-year avg / 3-year avg / prudent (min of latest and
  2-year avg) × 4, 4.5, 5, 5.5, minus annualised monthly commitments, plus
  LTV and repayment estimate. Deliberately NOT in `SECTION_KEYS`: page,
  actions (reads included) and API routes all require admin. PDFs kept as
  private R2 objects (`users/{userId}/mortgage/{id}.pdf`, 5-min signed
  URLs), optional per upload. Models: `MortgageIncomeRecord`,
  `MortgageSettings`.

- **Solana** (`/solana`) — self-custody automated DCA bot. Buys a
  configured USD amount of SOL every `intervalHours` (via Jupiter Swap
  API) from a dedicated wallet, then immediately places a Jupiter Trigger
  (limit) order to sell a configured USD slice at `+takeProfitPercent` —
  Jupiter's own keeper network fills that order later, no price polling
  from this app. `/api/cron/solana-dca` runs hourly and no-ops until each
  user's interval is actually due. Requires `SOLANA_PRIVATE_KEY` (base58
  secret key of the dedicated bot wallet — never the main wallet) as a
  Vercel env var; optional `SOLANA_RPC_URL` (defaults to the public
  mainnet-beta RPC) and `JUPITER_API_KEY` (raises Jupiter's rate limit,
  not required at this volume). The wallet must be pre-funded with USDC
  (for buys) and a small amount of SOL (for network fees) — the bot does
  not move fiat. The cron runs once/day (`0 9 * * *`) because Vercel's
  Hobby plan rejects any cron scheduled more than once/day — an hourly
  schedule was tried first and made deploys fail outright (see commit
  history). Practical effect: keep `intervalHours` at 24 (or a multiple)
  unless/until upgrading to Pro, since shorter intervals aren't actually
  checked more often than once a day on Hobby.

  The same cron also runs a monthly auto-sweep, off by default
  (`sweepEnabled` in `SolanaSettings`): on the 2nd of each month (UTC),
  it sends whatever SOL sits above `sweepMinBalanceSol` (floored to 2
  decimals, so the minimum is always respected) to a cold wallet.
  Requires `SOLANA_SWEEP_DESTINATION` as a Vercel env var — deliberately
  NOT stored in the database, so redirecting where funds go needs Vercel
  dashboard access rather than just a compromised web session. Every
  attempt (success or failure) is logged to `SolanaSweep` for a full
  audit trail, visible on `/solana/stats`. A "Trimite acum" button on
  `/solana` lets you test the transfer manually (bypasses the monthly
  gate, has a confirm() prompt first).

- **Base / ETH** (`/base`) — same self-custody automated DCA bot as
  Solana, 1:1, adapted for the Base L2 (chain id 8453). Buys a configured
  USD amount of WETH every `intervalHours` via 1inch's Classic Swap API
  (Aggregation Router v6), then signs a gasless 1inch Limit Order
  Protocol v4 order to sell a configured USD slice at
  `+takeProfitPercent` — a 1inch resolver fills it later, no price
  polling from this app. `/api/cron/base-dca` runs daily
  (`10 9 * * *`, offset from the Solana cron) for the same Hobby-plan
  reason. Requires `BASE_PRIVATE_KEY` (0x-prefixed key of the dedicated
  bot wallet), `ONEINCH_API_KEY` (required, unlike Jupiter's optional
  key — get one at portal.1inch.dev) as Vercel env vars; optional
  `BASE_RPC_URL` (defaults to the public `mainnet.base.org` RPC). The
  wallet needs USDC (for buys) and a small amount of native ETH (for gas
  — a separate asset from the WETH being accumulated, unlike Solana
  where SOL pays its own fees). ERC-20s need an on-chain `approve()`
  before a contract can move them; `src/lib/evm/oneinch.ts` checks
  allowance and approves once (max uint256) lazily on first use.

  Same monthly auto-sweep pattern (`sweepEnabled` in `EvmSettings`, 2nd
  of the month UTC, floored to 6 decimals), sweeping accumulated WETH —
  never the native ETH gas float — to `BASE_SWEEP_DESTINATION` (again a
  Vercel env var only, never the database). Logged to `EvmSweep`,
  visible on `/base/stats`, with the same styled-modal "Trimite acum"
  test button as Solana. One notable gap versus Solana: 1inch's
  Orderbook API doesn't expose a fill's transaction hash or exact fill
  time, so `EvmLot.sellTxHash`/`soldAt` are best-effort (order hash
  shown instead; soldAt is "first time we noticed", not the true fill
  moment).

## Recent fixes (most recent session)

- Fixed OCR total-amount extraction on fuel receipts (was picking a
  pre-authorization hold amount instead of the real total); added a
  litres × price/litre cross-check specific to fuel receipts.
- OCR now also auto-fills litres in the vehicle-link section.
- Vehicle fuel stats now include receipts with no mileage reading
  (estimated distance from average MPG), instead of excluding them.
- Added receipt → expense conversion (`convertReceiptToExpense` /
  `undoReceiptExpenseConversion` in `actions/receipts.ts`), for cash
  purchases that never appear in a bank statement.
- Fixed that conversion throwing an uncaught error on a second attempt
  (double-click) — now idempotent, and returns a plain serializable
  object instead of a raw Prisma row with `Decimal` fields.
- Added a date-range + description search filter to the Bank
  Transactions view (`BankClient.tsx`), on top of the existing
  matched/possible/unmatched status filter.

## Known limitations / not yet done

- "Analyze with AI" on receipts is still a stub — needs an
  Anthropic/OpenAI API key to be wired up.
- Orca Whirlpools (Solana liquidity positions) was scoped early on but
  never implemented.
- No automated test suite; validation is eslint + manual review +
  reading Vercel's actual build/runtime logs (local `prisma
  generate`/`next build` type-checking is blocked in some sandboxed dev
  environments by a 403 fetching Prisma engine binaries — Vercel's build
  is the authoritative check in that case).

## Where to look for more detail

- `git log --oneline` — commit messages are written to be self-explanatory
  changelogs (context, root cause, what changed).
- `/tasks` in the running app — granular phase-by-phase status.
- `prisma/schema.prisma` — full data model.
