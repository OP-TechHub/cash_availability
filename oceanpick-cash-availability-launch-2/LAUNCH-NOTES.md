# Oceanpick Cash Availability — launch 2 (3 Dec 2026)

Everything changed since launch 1 (the full pack of 30 Nov). Only the files below changed; every other file in your repository stays as it is.

## Do these steps in this order

1. **Database first.** In Supabase, open **SQL Editor → New query**, paste all of `supabase/migration-2026-12-03.sql` and click **Run**. The last line of the script should return one row, `opening_note`.
   This must happen before step 2. The new app saves a field called `opening_note` with the settings, so until the column exists every settings save fails. That includes Period & opening balance and Finance confirming the fixed payments.
   (Re-running the full `supabase/schema.sql` does the same thing. It is safe to run again.)
2. **Replace the files.** Copy the files in this folder into your GitHub repository at the same paths, overwriting the old ones. `supabase/migration-2026-12-03.sql` is a new file. Then commit and push. Vercel redeploys on its own; if it doesn't, use **Redeploy** on the latest deployment.
3. **Reload.** Ask everyone to reload the app (Ctrl+F5, or close the tab and open it again) so they get the new version.
4. **Check** (as a Finance user):
   - Cash available shows **⬆ Upload bank status**. Upload the latest *Bank_status_<date>.xlsx*, keep *Cash book available*, click **Update the opening balance**. The Opening balance tile then shows the date and "Cash book available".
   - **⬇ Excel workbook** downloads. This was failing in launch 1; see below.
   - Supplier payments shows the Fixed payments and division rows at the top.

## Files in this folder

| File | What changed |
|---|---|
| `app.js` | Department summary, Fixed payments row and breakdown pop-up, Cash balance panel on Fixed payments, bank status upload, projection from the day after the balance date |
| `logic.js` | Bank status reader (`parseBankStatus`), projection start (`projStart`), fixed payments breakdown (`fixedBreakdown`), `opening_note` setting |
| `excel.js` | Daily Cash Balance starts the day after the balance date. Also fixes the Excel workbook error |
| `index.html` | Styles for the above |
| `supabase/migration-2026-12-03.sql` | **New.** Adds `settings.opening_note` and the updated settings guard (step 1) |
| `supabase/schema.sql` | Same changes folded in, for a fresh install |
| `scripts/build-seed-sql.js` | Leaves `opening_note` out of the seed |
| `test/rls.test.mjs` | Checks for the opening note. The Monaro check updated for the 1 Dec move to Supply chain (57 checks pass) |
| `README.md` | The new features described |

No files were removed. `store.js`, `api/`, `vendor/`, `seed/` and `supabase/seed.sql` are unchanged, and nothing changes in Vercel settings or environment variables.

## What's new for users

- **Bank status upload (Finance).** On Cash available, **⬆ Upload bank status** reads the Payment Planner's *Bank_status_<date>.xlsx* and offers four balances: cash book or bank statements, each actual or available (less funds on hold). *Cash book available* is the default because payments already made but not yet presented are taken off. For the 3 Dec file that is USD 47,006; bank available is 95,933. Saving sets the opening balance, its date, and a note of where it came from.
- **The projection starts the day after the balance date.** Receipts, fixed payments and supplier payments dated on or before that date are taken as already in the bank balance and are not counted. They are listed on Cash available, tagged *in opening balance* on Receipts and Fixed payments, and their payment dates are locked on Supplier payments. If one hasn't actually happened yet, give it a later date and it counts again.
- **Supplier payments summary.** Above the column headings there is a Fixed payments row, then one row per responsible division: suppliers, outstanding, average per month, months, share over 92 days, planned under each payment date, planned, and left. It stays on screen while you scroll. Clicking a division shows only its suppliers.
- **Fixed payments breakdown.** Clicking the Fixed payments figure opens a breakdown by category: the tile on Cash available, the Counted tile on Fixed payments, or the summary row or a date cell on Supplier payments. Click a category to see every payment in it.
- **Cash balance panel on Fixed payments.** Tiles, payment-date cards and the daily chart sit at the top of the page. When a fixed payment is rescheduled, it shows ▲ / ▼ changes and a dashed line for the balance before the change.

## Fixed

- **⬇ Excel workbook** stopped with "Excel not saved: Cannot access 'fixedOut' before initialization". It has been failing since launch 1 and works again in this version. The workbook was rechecked: 1,528 formulas, no errors, and the figures match the app.

## If you need to go back

Put back the launch 1 versions of the files and push. The new database column can stay, because the old app ignores it.
