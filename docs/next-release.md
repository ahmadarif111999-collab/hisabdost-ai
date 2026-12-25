# HisabDost • Next release

25 December 2026 · Baseline PR #40 · [Live login](https://hisabdost-ai-web.vercel.app/login)

The original 45 Phase II requirements and 18 batches retain their identifiers. This is the follow-up plan. The testing report contained 41 findings. Only outstanding work appears below. Numbers in parentheses identify the original PDF items, including the unfinished parts of mixed findings.

## Release record

- PR #40 enabled five isolated client accounts. PR #41 added client designations, optional customer, vendor and centre rights, and local guided navigation.
- PR #42 added company profiles, suggested centre hierarchies, chart choices, opening splits, phone and amount controls, reminder planning, local accounting dates and keyboard improvements. Authenticated Chrome confirmed the five isolated live accounts and their denials after release.
- PR #43 covers CSV and XLSX, trial comparison, openings and six voucher types, plus independent review for assisted journals. Test cases include formula refusal, rollback after a bad second voucher, self-approval denial, retry and ledger counts. Each submission holds at most 30 vouchers and 300 rows. Dates are text in YYYY-MM-DD format. Only an empty ledger can receive an opening file.

- PR #44 groups closing stock, cost of sales, equity, explicit line tax categories and withholding, plus filtered evidence review. Local tests cover a loss, unsold and partially sold stock, a stale preview, rate tampering, bank receipts and payments, and year-end reconciliation. Withholding uses the gross amount for party settlement and the net amount for cash or bank. Choose rates only after confirming their applicability. Stock adjustment covers account 1200. Custom heads outside the listed statement codes are shown as other income or expenses.
- The last pass covers interface copy, mobile spacing and remaining fine-grained permission controls. Keep risk warnings, demo separation and confirmations.

## Delivery order

| Order | Work | Acceptance |
| --- | --- | --- |
| First | Shared client testing • delivered in PR #40 | Five isolated logins on the regular website. Each sees one company. All 20 other-company reads and 10 firm and team reads were denied. |
| Next | Access rights • first release shipped (F4) | Partners select a designation, see included rights, add individual permissions and review effective access. Server checks every action and company. |
| Then | Guided search • first version shipped | Type “Where is the invoice register?” or “invouce reguster” in the top bar. Open the existing invoices page with the right company. A guide query never posts. |
| Then | File imports and accounting checks (A5) | Preview CSV and XLSX openings, Excel trial balances and grouped vouchers. Confirm once, reconcile and retain a traceable import history. |
| Then | Client setup and cost centres (F5–F8) | Describe a business and review suggested centres. Only approved rows become part of the new company. |
| Alongside those releases | Outstanding accounting and usability findings listed below | Reproduce in synthetic books, verify fixes in Chrome and preserve historical entries. Ship urgent accounting corrections as soon as verified. |

## Access rights

**First release.** Preserve existing roles and add independent customer, vendor and cost-centre management for client staff. Offer suggested designations for sales, purchasing and operations. Selecting a preset shows its default checks, which the partner can change. Changing the company clears the selection. A job title typed as free text cannot grant access.

**Next releases.** Use a company assignment list for restricted firm staff and reviewers. Separate view, create, edit, deactivate, approve, post, reverse, export and administer where applicable. Show the source of each permission and a before-and-after review. Keep firm invitations and member administration with equal firm partners. Prevent self-escalation, protect the last partner, log changes and invalidate affected sessions. Keep client permissions inside their assigned company.

| Area | Controls to separate |
| --- | --- |
| Firm and companies | Client directory, assigned companies, onboarding, archive, fees, templates, user administration |
| Books and setup | Chart, customers, vendors, cost centres, opening balances, fiscal dates, close and reopen |
| Transactions | Sales, purchases, expenses, orders, returns, JV, BPV, BRV, CPV, CRV, contra and allocations |
| Review and files | AI suggestions, review queue, attachments, download, OCR, resolve missing evidence |
| Reporting and tax | Individual reports, trial balance, ledger, export request, approval, download, compliance calendar |
| Imports | Upload and preview per type, submit, approve, commit and review errors |

Test every grant and removal against a permitted operation, a disallowed adjacent operation, another company and a session issued before revocation. Company, closed-period and review restrictions still apply.

## Guide and import workflows

- **Search** extends the current command menu. Match page names, aliases, abbreviations, misspellings and plain English or Roman Urdu questions. Offer choices when ambiguous, show the menu path and provide keyboard navigation. Present only authorized destinations. Keep record lookup and journal preparation separate.
- **Openings and trial balance** use downloadable examples, sheet and column selection, account codes as text, an as-of date and explicit party splits. Reconcile debit and credit totals, subledgers and existing openings. Distinguish a comparison trial balance from an approved opening import. Never replace a posted opening automatically.
- **Vouchers** group rows by voucher ID. Begin with JV and BPV, then BRV, CPV, CRV and contra. Validate accounts, payment direction, party, fiscal period, cost centres, duplicate references and balanced totals. Reject macros and formulas. Preview errors by row, require confirmation, and prevent duplicate posting on retry. Run the normal posting rules inside a transaction. Reconcile the resulting register and ledger.
- **Client setup** adds a brief business description. Suggest a hierarchy with names, codes, reasons and parent choices. Let the user edit, deselect or discard all suggestions. Validate duplicates and parent relationships before creation. Use the existing template picker as a fallback. Send no client details to an external model without approved configuration.

## Remaining findings from the testing report

| Source | Remaining change | How to verify |
| --- | --- | --- |
| C1, A9 | Add tax rates and categories alongside existing tax amounts, a sales tax summary and withholding details on receipts and payments. | Test configured examples and reconcile tax control accounts. Confirm jurisdiction, effective dates and rates before enabling defaults. |
| C3 | Add a separate review queue for AI-originated entries and handle ambiguous utility accounts explicitly. | Run the Roman Urdu electricity example, inspect the proposed date and account, and require independent approval before posting. |
| A1, A2 | Add closing-stock adjustments, cost of sales and gross profit. Reconcile the equity total with unclosed profit or loss. | Test unsold stock, partial sales and a loss before and after closing. Avoid counting the year-end transfer twice. |
| A5, A10 | Split openings during setup. Expand account templates by entity and industry, including inventory stages, depreciation, accruals, prepayments, statutory liabilities and tax presentation. | Verify control totals and entity choices on new companies. Keep existing charts intact. |
| A11, A12, U10 | Generate configurable compliance reminders, unify Pakistan accounting-date boundaries and standardize date presentation. | Test registered and unregistered companies, local midnight, year ends and user-confirmed deadlines. |
| F2, F3 | Add company, date and amount filters, a compact missing-document queue, a detail drawer and controlled bulk resolution. | Counts agree for the same scope. A bulk operation cannot span unauthorized companies. |
| F5, F6 | Show legal structure, tax IDs and flags in setup review. Expand entity types, contacts, provincial registration, tax office and currency handling. | Round-trip the full profile. Require defined currency and exchange-rate rules before enabling foreign-currency postings. |
| F7, F8 | Make review flags explicit, add a centre parent picker and fill template gaps such as wholesale. | Check custom flags, code collisions, missing parents and circular references. |
| U1, U2, U4, U11, U12, U13 | Clear corrected setup errors, place journal errors by the action, format openings, prevent entering opposite sides together, sort custom codes, remove batch notes and regroup AI approvals. | Recheck a corrected business name, closed-period error and ordering of 3010 before 3200. |
| U5, U6, U9 | Confirm a single matching account with Enter, fit journal credits at 1024 px and validate phone numbers on the form and server. | Verify keyboard behavior, narrow layouts and valid domestic and international phone formats. |

**Verification only.** Recheck scroll-wheel changes specifically in numeric opening fields, blank date filters with older openings and slow saves under cold starts before assigning further fixes. Use synthetic records only. Keep any correction of posted history separate from software changes.

**Evidence and boundaries.** Local authenticated Chrome checks found a persistent setup error and journal overflow at 1024 px. Credits fit at 1280 and 1366 px. The original loading and customer-form visibility reports did not reproduce in the tested layout. The audit also checked date inputs, invoice links and accessible form labels. Code review identified the remaining accounting and configuration gaps. No changes to historical entries, cleanup of existing companies, external AI activation or adoption of suggested tax rates are authorized by the PDF.

**Release checks.** Use isolated authenticated accounts, compare permissions and totals, rehearse schema changes on a disposable branch, run PR and main CI, check deployed versions and retest the released paths. Keep login details out of the repository and all reports.
