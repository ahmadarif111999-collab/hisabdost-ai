# HisabDost AI Financial Intelligence

This release completes the six implementation tracks in the [financial intelligence roadmap](financial-intelligence.md). The live product uses local analysis. The optional ranking connection is implemented but remains disabled until approved. No changes to the Phase II requirements or their numbering.

| Track | Included | Where to open it |
| --- | --- | --- |
| FI-1 | Account movements, income, expenses and profit comparisons | Reports → Financial Intelligence |
| FI-2 | Customers and vendors compared with the ledger | Financial Intelligence → customer and vendor balances |
| FI-3 | Missing evidence, draft and duplicate checks | Financial Intelligence → month-end review |
| FI-4 | Bank statement staging, matching and evidence queue | Treasury → Bank reconciliation |
| FI-5 | Suggested bank journals, independent approval and working papers | Bank reconciliation → pending adjustments, Reports → Monthly working papers |
| FI-6 | English and Urdu follow-ups, margin analysis and recommendations | Reports → Financial Intelligence |

## FI-4 · Reconcile an approved statement

1. Open the correct company, month and bank account. This account must belong to the bank group under 1010. Check the company currency.
2. Download the CSV example. Use **Date,Reference,Amount,Balance** in that order. Enter dates as YYYY-MM-DD in chronological order, a unique short statement reference, signed movement and running balance. Use positive deposits and negative withdrawals. Do not include bank credentials, full account numbers, private names or unnecessary details.
3. Review the rows on screen. Confirm the company, account and month before staging. The app validates the signed movements and running balances, then calculates the opening amount from the first line. Compare that opening and the closing balance with the books.
4. Select a row and inspect candidate journals. A same-amount suggestion is not proof of a match. Review the date and reference. Enter a smaller amount for a partial match, then apply the remainder to another posting. Multiple statement rows may share a book line. Review ambiguous amounts, timing differences, missing postings and unmatched book lines.
5. Add a concise review note using an evidence reference. A note is required to remove a manual match. Recheck a match if its posting is reversed. A posted adjustment keeps its link while it remains valid.

One approved extract per company, bank account and calendar month. Use the current month only when the extract is ready for review. Withdraw an untouched erroneous import before replacing it. After activity starts, this release does not replace or append to that statement. It accepts up to 300 transaction rows and 42 KB of plain CSV, with no quoted fields or embedded commas. The monthly review covers up to 2,500 bank ledger lines. Entries in other months must be reviewed separately. Use a short unique reference instead of bank memos. The browser sends normalized rows only when confirmed.

### Access and storage

Partners can review bank matches. Give other eligible users **Review bank statements and match posted entries** through Users and access. They also need company report access. Journal, cash and bank, ledger, allocation and review restrictions still apply. No grant was added to an existing user. The service stores normalized statement rows, allocation amounts and notes in a separate review receipt for the company and account. The original file is not uploaded. No schema changes or external file store are required.

## FI-5 · Resolve exceptions

For a genuine unrecorded charge or income, first rule out timing differences and partial settlements. Select an expense or income account and enter an explanation. Review the date and proposed debit and credit, then submit. The server determines the amount from the remaining statement balance. This path is limited to simple company-currency adjustments. Use the relevant transaction workflow for invoices, tax, payroll, transfers and party balances.

A different authorized firm accountant opens **Pending adjustments** and checks the evidence. The server rechecks the ledger, amount, active accounts, permissions and period. Changed books require rejection and a fresh proposal. Approval posts the journal, records the decision and matches the bank line together. Rejection leaves the books unchanged. A bank journal cannot be approved through the generic AI action button.

**Monthly working papers** combine profit comparisons, account movements, party control balances, closing checks and duplicate candidates. Select a through date. The report starts on the first day of that month. The prior period ends on the comparable day or at prior month-end. Direct exporters may download Excel, CSV or PDF. Other authorized users request approval for a specific report and format. If the report changes, request fresh approval. Export history records the download. These papers do not constitute an audit sign-off.

## FI-6 · Follow up on results

Try “How did margin change?”, “Which expenses changed?”, “Which account changed most?” and “What should I check next?”. Urdu prompts include “شرح میں کیا فرق آیا؟” and “اگلا جائزہ کیا ہو؟”. Follow-ups keep the current topic within the selected month. Changing company or month clears the context. Use the supporting entries to check a recommendation against the books. A margin requires positive income. Local explanations identify accounting movements, not a proven business cause.

### Optional processor controls

The default configuration uses no external model. Questions stay in the browser. A separately approved partner may eventually ask Claude to prioritize a short list of checks. The request contains only up, down or flat movement directions for income, expenses and profit plus fixed category codes. The system accepts only one of the candidate codes. All figures, recommendations and links are generated locally. Invalid output, outages and quota exhaustion retain local guidance.

Before any external processing, obtain specific authorization for the partner, company, permitted signals, retention, provider terms and spending. Use a dedicated provider key with a provider-side spending limit. The server requires production, demo mode off, FI_PROCESSING set to directions-v1, a matching FI_APPROVED_BUSINESS and FI_APPROVED_PARTNER, FI_ANTHROPIC_KEY and FI_MONTHLY_REQUESTS from 1 to 100. It reserves a request against the company quota before calling the provider. The partner must opt in for each ranking. Do not put secrets in source control or the workbook. The integration uses claude-haiku-4-5-20251001 and a 16-token response limit. Verify model support and rates before activation. Tests used simulated responses only.

## Test evidence

Authenticated local Chrome used synthetic partners and client roles. The statement opened at 100.00 and closed at 775.00. The ledger closed at 800.00 before a reviewed 25.00 bank charge. The gap after approval was 0.00. The working papers reported 700.00 income, 185.00 expenses and 515.00 profit in all three downloaded formats. Negative tests covered invalid balances, duplicate references, stale review versions, same-person approval, closed periods, repeat posting and cross-company access. The original dummy reference setup required correction before the full rerun passed. No real company was used.
