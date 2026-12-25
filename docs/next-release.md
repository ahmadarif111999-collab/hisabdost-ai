# HisabDost • Release record

25 December 2026 · [Open HisabDost](https://hisabdost-ai-web.vercel.app/login) · [Users & access](https://hisabdost-ai-web.vercel.app/accountant)

The original 45 Phase II requirements and 18 batches retain their identifiers. The table tracks the follow-up release. The testing report contained 41 findings. Items already fixed or not reproduced were excluded from development. The references below identify the outstanding parts that were worked on.

## What changed

| Release | Scope | Checks and limits |
| --- | --- | --- |
| [#40](https://github.com/ahmadarif111999-collab/hisabdost-ai/pull/40) | Live client testing | Five client accounts use the regular sign-in page and a separate test service. Each account has a single dummy company. |
| [#41](https://github.com/ahmadarif111999-collab/hisabdost-ai/pull/41) | F4 and guided navigation | Choose a staff designation and adjust customer, vendor and centre rights. Search by page name, abbreviation or common misspelling. A search never posts. |
| [#42](https://github.com/ahmadarif111999-collab/hisabdost-ai/pull/42) | F5–F8, A5, A10–A12 | Review the company profile, ownership form, tax details, chart, opening splits and a proposed centre hierarchy. Reminders use user-confirmed dates. |
| [#42](https://github.com/ahmadarif111999-collab/hisabdost-ai/pull/42) and [#43](https://github.com/ahmadarif111999-collab/hisabdost-ai/pull/43) | U1–U6, U9, U11–U13 | Corrected validation, review flags, sorted heads, keyboard selection, phone checks, wheel protection, exclusive debit or credit, journal fit at 1024 px, approval grouping and ledger filters. |
| [#43](https://github.com/ahmadarif111999-collab/hisabdost-ai/pull/43) | A5 and spreadsheet imports | CSV opening, Excel trial comparison and JV, BPV, BRV, CPV, CRV and CV. Authenticated tests covered a bad second voucher, rollback, review, self-approval denial and duplicate posting prevention. |
| [#43](https://github.com/ahmadarif111999-collab/hisabdost-ai/pull/43) | C3 | The Roman Urdu electricity example produced an editable proposal. A second accountant approved it once. Review an ambiguous account manually. |
| [#44](https://github.com/ahmadarif111999-collab/hisabdost-ai/pull/44) | A1, A2 | Stock count, cost of sales, gross profit and unclosed profit or loss. Checked unsold and partially sold stock, stale previews, a loss and year-end reconciliation. |
| [#44](https://github.com/ahmadarif111999-collab/hisabdost-ai/pull/44) | C1, A9 | User-selected line categories and rates, tax movements, and gross settlement with net cash and withholding. Verified tax mismatches are rejected and both payment directions balance. |
| [#44](https://github.com/ahmadarif111999-collab/hisabdost-ai/pull/44) | F2, F3 | Missing evidence has company, date and amount filters, a detail panel and resolution by selection. Confirm up to 25 items from one company. Successful items and failures are counted separately. |
| [#45](https://github.com/ahmadarif111999-collab/hisabdost-ai/pull/45) | F4, F7, A12, U10 and presentation | Company assignments, reviewer access, individual posting rights, action restrictions, review of changes, custom account review flags and Pakistan date defaults. Simplified login, dashboard and voucher copy. Mobile navigation and desktop layouts checked. |

## How to use the new controls

- **Access.** Partners open Users & access. Firm partner grants equal user administration and access to the firm's companies. For a limited assignment, select Client company and then Assigned staff or Assigned reviewer. After acceptance, choose Edit access to add companies. A new assignment takes the proposed rights. Edit or revoke each company separately. Saved changes invalidate the affected user’s existing sessions.
- **Permissions.** Start with the role, then choose additional access. Under Restrict actions, check the actions to block. Restrictions take precedence. Removing a restriction restores the role and company rules. A title alone grants nothing. A restriction on a report or register controls that route. Related figures can still appear in summaries or other allowed reports. Use separate companies for data isolation.
- **Search.** Use Ctrl + K or the search button. Try “Where is the invoice register?” or “invouce reguster”. Suggestions and cost centre recommendations use local matching. No company descriptions go to an external AI provider.
- **Setup.** Enter the nature of the business, request centre suggestions, then edit or remove proposals. Check the hierarchy, legal form, registrations and opening totals before creating the company. Foreign trade details are for reference. Accounting entries remain in PKR.
- **Imports.** From the selected books choose Accounting → Import records. Download the column example. Supply codes as text, dates in YYYY-MM-DD format and plain numbers. Select a sheet and map columns. Use one reference per voucher. The limits are 2 MB, 300 data rows and 30 vouchers. Use a values-only workbook. Formula cells and macro workbooks are rejected.
- **Review.** Validate the preview, submit it and have another partner or manager review the lines. Post the approved batch once. A trial balance compares without posting. To establish opening balances, use Opening in an empty ledger on an open period’s first day. Provide party codes on control lines. Existing openings are preserved.
- **Closing stock.** In Accounting periods, enter the counted value for 1200 and its supporting basis. Check the proposed difference against 5050 or 5020 before posting. Gross profit uses net sales heads 4000, 4100 and 4900 and cost codes 5000–5050 in steps of ten. Map custom accounts appropriately before relying on this subtotal.
- **Tax.** Confirm the relevant jurisdiction, date and rate with the accountant. Rates are entered manually on discounted lines. Withholding vouchers show the gross settled amount, tax and net bank or cash movement. The control summary includes settlements. It is not a filing calculation.

## Client access follow-up

Client users see only assigned companies. Opening a firm-only page or a saved import link sends them back to their dashboard. Import access requires a firm accountant, manager or partner.

A firm partner can open Users & access → Client company → Edit access to give a clerk sales, purchase, expense, journal and treasury posting rights. Customer and vendor maintenance are separate choices. Save the change and have the clerk sign in again. Posting rights alone do not include matching.

## Report visibility and invoice matching

A firm partner can open Users & access → Client company → Edit access → Additional access and select **Match payments and receipts to invoices** for Client staff or Assigned staff. This is optional and off by default. Save and sign in again. Restrictions on allocating balances or viewing party subledgers take precedence.

From Customers or Vendors, open the party’s statement and select Allocations. Select an outstanding invoice or bill, choose the existing receipt or payment, enter the amount and choose Allocate credit. A partial match leaves the remainder available. Matching records an audit event without posting another journal. A clerk with this permission alone cannot reverse a match, adjust an opening balance or post a new voucher. Client managers, owners and authorized firm users retain their existing settlement rights.

The report builder, statement pack, individual reports and downloads check saved company report permissions. A denial applies even to a previously approved export. Companies without a saved policy retain their existing role and action settings. View rights and direct export rights remain separate. Per-user restrictions continue to apply.

The browser regression covers the original T041 and T073 findings, staff and assigned staff matching, denied reversals, report controls, removal of access and settlement balances.

## Performance follow-up for batches 6, 12B, 15–16 and 18

The workspace now requests the signed-in identity and authorized company picker together. The dashboard reads only the chart fields it uses. Purchase and expense registers request recent vouchers and posting controls with the register, while retaining the existing separate endpoints for older clients. Complete sets of accounting references need only one lookup. Browser preflight reuse applies to CORS checks only. Reports, access decisions and balances still load from the service.

The comparison uses two synthetic partners and three client users working in parallel on protected deployments. Each round checks the selected company and returned records. A separate read-only check measures public demo navigation. Detailed timings and test limitations belong in the release PR and QA workbook. No database migration is needed.

## Sign-in and first visits for batches 6, 12B, 15–16 and 18

The login response includes the same scoped company list as a workspace refresh. The browser uses this once for the matching session. Reloads and access changes still fetch the current list. The existing password verifier and work factor are unchanged. Authentication still checks the current password hash after verification and records partner logins.

The login page prepares the two dashboard routes while the user signs in. Menu prefetching prioritizes common screens and explicit pointer or keyboard choices. Register rows no longer preload a separate route for every link.

The release comparison uses 10, 20 and 50 separate authenticated browser contexts, four synthetic partners per group and the remaining users in five separate client companies. The protected tests cover first visits and simultaneous reads. The QA workbook distinguishes laptop and network timing from API response times. All existing numbered requirements remain in place.

## Partner dashboard follow-up for batches 6, 12B, 15–16 and 18

Partners may request the first dashboard in the login response after password verification. The query requires an active partner in the selected firm and the same user revision. Only the dashboard projection is returned. The browser consumes it once in memory. Refresh, later navigation, and old API responses still use the existing dashboard endpoint. Clients and non-partner staff do not receive this first dashboard.

Client dashboard counts are read with the company, preserving the restriction on client report requests. Existing ledger, review, password and audit controls are unchanged. Successful preview sign-ins expose only elapsed server timings for diagnosis. Repeated protected tests use four partners plus 6, 16 and 46 clients in five dummy books. Check roles, the actual dashboard, journal count and four partner audit events per run. No schema change.

## Evidence and boundaries

The release suites use isolated companies and authenticated Chrome sessions. They cover representative roles and workflows. They do not exhaust every role and action combination. The live check signs into all five demo accounts, verifies their dashboards, reload and sign-out, tests all 20 cross-company denials and checks 10 firm and team denials. No live client entries, tax rates, passwords or partner memberships were changed for testing.

Testing uses dummy records. Retain private credentials outside reports. The visual cleanup does not certify regulatory compliance, production backups or readiness for real financial data. Local save measurements do not establish performance under live load.

## Financial Intelligence · FI-1 to FI-3

[Financial Intelligence roadmap](financial-intelligence.md) tracks the new work separately from Phase II. Monthly comparisons, party controls and the review checklist share an authenticated report screen. The local Chrome fixture matched prior profit of 1,100.00 and current profit of 1,300.01, identified one pair of possible duplicates, and checked both sides of the party subledger. Company switching, English and Urdu, mobile layout, restricted profiles and journal preservation passed. See the PR for hosted release evidence.
