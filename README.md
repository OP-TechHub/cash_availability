# Oceanpick Cash availability

A standalone web app where:

1. **Finance** picks the fixed payments first (salaries, BOC loan, EPF/ETF and other statutory payments, rent, utilities, Trinco suppliers, insurance, customs duty) and confirms them. The standing list comes from the fixed payment list workbook (*Fixed_Payments_New.xlsx*: 45 items, LKR 53.8 million a month).
2. **Commercial** keeps the expected receipts up to date.
3. **Each division** plans payments for the suppliers it is responsible for — the *Division* column of the planning workbook (Supply chain 137, Commercial 21, Finance 19, QC 2 in the 27 Nov book; on 30 Nov every Finance supplier was moved to Supply chain, so the starting data has Supply chain 156, Commercial 21, QC 2). Admins change a supplier's responsible division at any time. Supplier payments open once Finance confirms step 1.
Suppliers that are paid through a fixed payment (rent, vehicle hire, Trinco meal suppliers, CoolMan, livestock insurance…) are kept off Supplier payments and listed on their own tab, **Suppliers paid as fixed**, so nobody allocates them twice.

4. **Everyone** sees the cash available after payments (fixed payments count only when due in the next 30 days): the daily balance, the lowest point, the balance just before each receipt, and how much can still be paid on each payment date.

Admins create users, put them in departments and choose, per department and per user, which pages they see (Hidden / View / Edit) and what they can do there.

It is the *Payables by 13-week line* workbook (Flat list, Fixed Payments, Daily Cash Balance, Pre-Receipt Balances) turned into a shared app, and it downloads the same workbook with live formulas.

## Two ways it runs — same code

| | Test (now) | Live |
|---|---|---|
| Where | Claude artifact | Vercel (hosting) + Supabase (database, sign-in) |
| Sign-in | the person's claude.ai account | email + password created by an admin |
| Data | the artifact's database | Supabase Postgres, row-level security on every table |
| Who can change what | enforced in the app | enforced in the app **and** by the database |

`store.js` picks the back end: inside Claude it uses the artifact database; on Vercel it asks `/api/config` for the Supabase project.

## Files

| File | What it is |
|---|---|
| `index.html` | Page shell and styles |
| `app.js` | The screens (Preact + htm, no build step) |
| `logic.js` | Calculations and permission rules (cash balance, payment rounds, workbook import) |
| `store.js` | Storage adapters: Claude artifact / Supabase |
| `excel.js` | Excel download in the workbook layout |
| `vendor/` | Pinned libraries (Preact+htm 3.1.1, SheetJS 0.18.5, ExcelJS 4.4.0, supabase-js 2.45.4) |
| `api/config.js` | Vercel function: gives the browser the Supabase URL and public key |
| `api/admin-users.js` | Vercel function: create users, set passwords, disable, delete (uses the service key, admins only) |
| `supabase/schema.sql` | Tables, permission functions, row-level security, activity log, realtime |
| `supabase/seed.sql` | Starting data: the 27 Nov 2026 workbook (179 suppliers, 7 receipts, 3 planned payments) and the fixed payment list (45 recurring items, 89 lines for Dec 2026–Jan 2027, plus the customs duty line) |
| `seed/seed.json` | The same data for the Claude test (not deployed to Vercel); also holds the DFCC schedule from Dec 2026 (84 lines, USD, 14th) |
| `scripts/build-seed-sql.js` | Rebuilds `seed.sql` from `seed.json` |
| `scripts/check.js` | Self-check: workbook closing USD 729,000 / lowest USD 279,000 on 3 Dec; with the full fixed list USD 402,836; next 30 days from 30 Nov: fixed USD 23,273 to 30 Dec, closing USD 705,727 |
| `test/rls.test.mjs` | 37 database permission tests (runs Postgres in WebAssembly) |

## Launch on Supabase + Vercel

About 30 minutes. You need a Supabase account, a Vercel account and GitHub.

### 1. Supabase project
1. supabase.com → **New project**. Name `oceanpick-cash`, region **Southeast Asia (Singapore)**, a strong database password (keep it).
2. **SQL Editor → New query** → paste all of `supabase/schema.sql` → **Run**. Then a new query with `supabase/seed.sql` → **Run**. Both are safe to run again: if you set the database up before the fixed payment list was added, re-run `schema.sql` (it adds the recurring list's *note* column and the quarterly option) and upload the list on Fixed payments.
   Everything is created in its own schema, **`cash_availability`** (not `public`), so it can share a project with other apps.
3. **Project Settings → API → Exposed schemas**: add `cash_availability` and **Save** (otherwise the app gets "Invalid schema" errors).
4. **Authentication → Sign In / Providers**: keep **Email** on; turn **off "Allow new users to sign up"** (only admins create accounts).
5. **Authentication → URL Configuration**: Site URL = your Vercel address (step 3), and add it under Redirect URLs. Needed for "Forgot password" emails. You can come back to this after step 3.

### 2. The first admin (you)
1. **Authentication → Users → Add user → Create new user**: your email and a password, tick **Auto Confirm User**.
2. **SQL Editor**, change the email and name, run:
   ```sql
   insert into cash_availability.app_users (id, email, name, department_id, role)
   select id, email, 'Your name', 'finance', 'admin' from auth.users where email = 'you@oceanpick.lk';
   ```
   Everyone else is created from inside the app.

### 3. Code on GitHub, site on Vercel
1. Create a **private** GitHub repository (e.g. `oceanpick-cash-availability`) and push this folder to it.
2. vercel.com → **Add New → Project** → import the repository. Framework preset **Other**; leave Build Command and Output Directory empty.
3. **Environment Variables** (Supabase → Project Settings → API):
   - `SUPABASE_URL` — Project URL
   - `SUPABASE_ANON_KEY` — the `anon` / publishable key
   - `SUPABASE_SERVICE_ROLE_KEY` — the `service_role` / secret key (server only — never paste it anywhere else)
4. **Deploy**. Open the address Vercel gives you (then finish step 1.4).

### 4. First sign-in
1. Sign in with the admin email and password.
2. **Users & access → Users → + New user** for each person: name, email, department, Member or Admin, a temporary password (**Generate** → **Copy**), and send it to them. They change it under **My account**.
3. **Page access** and **13-week lines** start with the defaults below; adjust as needed.
4. To bring over what you typed during the Claude test: in the test, **Users & access → Backup → Download all data**; in the live app, **Backup → Restore from a backup** (adds or overwrites rows; nothing is deleted).

## Default access

| Page | Finance | Commercial | Supply chain | QC | Management | No department |
|---|---|---|---|---|---|---|
| Cash available | Edit | View | View | View | View | View |
| Fixed payments | Edit | View | View | View | View | Hidden |
| Expected receipts | Edit | Edit | View | View | View | Hidden |
| Supplier payments | Edit (every supplier) | Edit (own suppliers) | Edit (own suppliers) | Edit (own suppliers) | View | Hidden |
| Payables data | Edit | Hidden | Hidden | Hidden | View | Hidden |
| Activity | View | Hidden | Hidden | Hidden | View | Hidden |
| Users & access | admins only | | | | |

Actions: confirm/reopen fixed payments, plan every line, add a payee, set period/opening balance/FX, upload payables, download Excel — Finance has all of them; Commercial and Supply chain can add payees and download Excel; Management can download Excel. Any user can be customised one by one.

## Every day
- **Payables data → Upload** the system report (Payment Planner › Aged payables › Outstanding by 13-week cash flow line › Excel — *Payables_by_13-week_line_<date>.xlsx*). The app reads the Flat list, takes the as-of date and LKR rate from the report's note, checks the result against the report's own *Total for payment planning* and line totals, and lists the LC suppliers the report leaves out. Balances, ageing and average monthly purchases update; planned payments, receipts, fixed payments and responsible divisions stay. A planning workbook with Division / receipts / planned payment columns can be uploaded too; only what it actually contains can replace data.
- **Users & access → Responsible division**: every supplier's division (search, filter, change one, or select many and move them); **Import divisions from a workbook** applies a Division column (e.g. the planning workbook) without touching balances. Divisions can also be changed on Supplier payments (admins see a dropdown there).
- **Cash available → ⬆ Upload bank status** (needs *set period/opening balance*): the Payment Planner's *Bank_status_<date>.xlsx*. The app works out four balances in USD at the file's LKR rate — cash book actual, bank actual, and each less funds on hold (*available*) — and Finance picks one (**cash book available** is the default: payments already made but not yet presented are taken off). It sets the opening balance and its *as at* date and notes where it came from ("Cash book available · <file>"; a balance typed in Period & opening balance says "Entered by hand").
- **The projection starts the day after the balance date.** Receipts, fixed payments and supplier payments dated on or before it are taken as already in the bank balance and not counted: Cash available lists them, Receipts and Fixed payments tag the rows *in opening balance*, and payment dates on or before it are locked on Supplier payments. If something has not happened yet, give it a later date and it counts again. The Excel Daily Cash Balance starts on the same day.
- **Cash available → Period & opening balance**: move the window, type the opening bank balance, set LKR per USD, payment lag (days after a receipt), extra payment dates, and **how many days ahead fixed payments count** (default 30; 0 = the whole period).
- **Fixed payments count for the next 30 days only.** The cut-off is today + 30 days (or 30 days from the period start while the period is still ahead) and moves forward every day. Lines due later stay on the Fixed payments page, greyed out and marked *not counted yet*, and are left out of the daily balance, the lowest point, "available to pay" and the Excel workbook (Daily Cash Balance C3 holds the cut-off date; Fixed Payments column *Counted* = Y/N). The Cash available page shows how much is due later and not counted.
- **Fixed payments → Upload fixed payment list** reads the fixed payment list workbook (columns *Payment item, Date, Type, Amount*; *Type* is filled down; stops at *TOTALS*). The preview shows each item's due rule — "Before 10th" and "On 10th" → the 10th, "First of every month" → the 1st, "Quarterly – before 15th" → the 15th of Jan, Apr, Jul and Oct, "Within the month" → the month end, marked *set the day* — the amount in the chosen currency (LKR by default) and its USD value. It replaces the recurring list, adds one line per item per month of the period (months already added are skipped, so uploading again is safe) and removes empty placeholders it covers. Items whose name matches a supplier in the payables list are marked **in payables**, and those suppliers show a **fixed USD …** chip on Supplier payments — pay them in one place only.
- **Loan schedules** (e.g. DFCC): the same upload button on Fixed payments reads a monthly debt-service sheet (a *Month / Month start* column, capital / interest / charges columns, a *Total* column and a TOTAL row — like *Combined DFCC debt service*). It checks the months against the TOTAL row, asks for the lender, currency (USD for DFCC) and payment day (14th, the fixed DFCC date), and adds one line per month for the term loan and one for import loans, under *Loan repayments*, from the period's first month on. Lines after the period stay on file (hidden behind *Show them* on Fixed payments, not listed in Excel) and count automatically once the period reaches them; uploading a newer schedule updates the same lines and removes months that dropped out. The schedule gives only the month for import loans, so they go on the same day — change a line's date if a loan matures on another day.
- **Suppliers paid as fixed**: every supplier in the payables list linked to a recurring fixed payment (the Recurring list's *Pays AP supplier* column; set automatically when the fixed payment list is uploaded, kept on re-upload). Shows the AP balance next to the fixed payments that cover it, and anything still planned for them on Supplier payments (with **Remove**). Finance can **Unlink** (the supplier goes back to Supplier payments) or link another item. The database refuses supplier payments for linked suppliers (`app_can_plan`), except for admins and payables uploads. The Excel Flat list marks them *paid as fixed*. Visible to anyone who sees Supplier payments or Fixed payments; changes need Edit on Fixed payments.
- **Fixed payments → Recurring list → Add to the period** creates the lines for months added later (after moving the period). Quarterly items only land in Jan, Apr, Jul and Oct.
- **Sort and filter**: on Fixed payments, the Recurring list, Expected receipts and Suppliers paid as fixed, each column header opens a menu: sort (A–Z / Z–A, smallest–largest, oldest–newest), and filter (search + tick list of values for text columns, from/to for amounts and dates). A bar above the table shows what is filtered or sorted, with *Clear all*; filters stay while you move between pages.
- **Fixed payments → ⬇ Download**: the fixed payments of a chosen date range (This period, Next 30 days, This month, Next month, All dates, or any From/To; optionally lines without a date and only lines matching the table's filters) as an Excel file: every line with status (counted / due later / outside the period / no date) and the AP supplier it pays, USD by formula off the LKR rate, totals, and a summary by category and by month.
- **Cash available → Daily closing balance**: point at the chart to see a day's closing, receipts and payments; click a dot (or a date in the daily table) to open that day: opening, receipts, fixed payments, supplier payments, closing and available to pay, every line behind them (lines on that date but not counted are greyed), previous/next day, and **⬇ Excel for this day**. **⬇ Payment days (Excel)** saves one workbook with an index and a sheet per day with receipts or payments (totals and closing by formula; each day's closing matches the app).
- **Users & access → Backup → Download all data** (admins): at any time, one JSON file with every table read fresh from the database — departments, page access, 13-week lines, suppliers, receipts, fixed lines, recurring items, planned payments, settings, users and the whole activity log — plus the headline figures at that moment (closing, lowest, receipts, fixed counted, supplier payments, payables outstanding). It holds user emails and all financial data: keep it private.
- **Copy live into the Claude test**: in the test, **Backup → Restore from a backup** with a live file and *Replace the test data* ticked: rows not in the file are deleted, timestamps are kept, users come along for *View as* (they can't sign in there), optionally the latest 200 activity entries. Afterwards the app recomputes the figures for the date the backup was taken and shows ✓ when they match. In the live app a restore never deletes anything and never touches users or the activity log.
- **Supplier payments → summary at the top**: a Fixed payments row and one row per responsible division (suppliers with a balance or plan, outstanding, average month, months, share over 92 days, planned under each payment date, planned, left). It stays on screen while you scroll; click a division to show only its suppliers (click again for all).
- **Fixed payments breakdown**: click the Fixed payments figure (tile on Cash available, Counted tile on Fixed payments, or the summary row / a date cell on Supplier payments) for a pop-up by category — payments, USD, share, the largest payments; click a category to list every payment.
- **Fixed payments → Cash balance panel**: tiles, payment-date cards and the daily chart at the top of the page. Change a fixed payment's date or amount and it updates at once, with ▲/▼ changes and a dashed line for the balance when the page was opened (Reset comparison; Hide chart).
- **Excel workbook** downloads Summary, Daily Cash Balance, Fixed Payments, Expected Receipts, Flat list and Pre-Receipt Balances with formulas.

## Security notes
- The browser only ever has the public (anon) key. Every table has row-level security; the rules in `schema.sql` mirror the app's (`app_level`, `app_can`, `app_can_plan`), so a person who bypasses the screens still cannot change what their access doesn't allow.
- Fixed payments lock when Finance confirms (admins can still edit); confirmations are stamped by the database and cannot be forged.
- At least one active admin must always remain.
- The activity log is written by database triggers and by the admin function, and cannot be edited from the app.
- `seed/` and `supabase/` are excluded from the Vercel site (`.vercelignore`) so supplier data is never public. Keep the GitHub repository private.

## Developing
No build step. Serve the folder (`python3 -m http.server`) for the screens; Supabase mode needs `vercel dev` (or set `window.CA_CONFIG = {url, anonKey}` before `store.js`). After changing `seed/seed.json`, run `npm run seed-sql`.
