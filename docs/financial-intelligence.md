# HisabDost AI Financial Intelligence

FI-1 through FI-6 are implemented. Built-in guidance is the default. The [AI-1 through AI-6 extension](free-ai.md) adds optional free guidance. See the [release guide](financial-intelligence-guide.md) for usage, permissions, limits and test evidence. The original acceptance criteria are retained below.

This roadmap extends Phase II. It leaves the existing 45 requirements, implementation numbers and release history intact. Each release includes authenticated browser tests on dummy books, permission tests, an accounting comparison, CI, protected release and deployment checks.

## FI-1 to FI-3 · One combined release

| Work | User outcome | Evidence required |
| --- | --- | --- |
| FI-1 · Monthly financial analysis and management commentary | Ask about profit, income or expenses in English or Urdu. Compare posted movements, see changes by account and check the underlying entries. | Tie the totals to the ledger, test partial months, year boundaries, reversals, generated openings, loss and no activity. |
| FI-2 · Customer and vendor reconciliation | Compare control accounts with party balances. Distinguish unassigned entries, unexplained differences, overdue items and advances. | Use the existing subledger as of the selected date. Test both sides and company access. Never allocate or write off a balance. |
| FI-3 · Month-end and journal review | Review missing evidence, draft entries and possible duplicate manual vouchers. Open the source registers for investigation. | Test a known exception and a clean period. Flag candidates for review only. Never post, reverse, close or sign off automatically. |

These three features share a company selector, month control, audit history, guided questions and report policy. Explanations use local accounting rules. They do not require a model, API key or external accounting data transfer. No prompts, vouchers, names, amounts or model responses belong in the new activity log.

## FI-4 · Bank reconciliation and audit evidence

Compare an approved bank extract with book transactions, show timing differences, detect ambiguous and partial matches, and let a reviewer inspect each candidate. Use a private staged import with duplicate checks and explicit matching permission. Add an evidence queue with review notes. Require an isolated migration rehearsal and recovery point before persistent schema changes. Check reversed items, split matches, running balances and unauthorized files.

## FI-5 · Journal assistance and working papers

Extend the existing draft journal editor and approval queue with suggested adjustments linked to reviewed exceptions. Recalculate every amount server-side. Require authorized review before posting, recheck open periods and reject stale or duplicate approvals. Add reviewable monthly working papers through existing report export permissions and history. Test denied exports, balanced lines, replay and changes between preview and approval.

## FI-6 · Optional conversational analysis

Add a separately controlled, opt-in model for broader questions and English or Urdu commentary. Select a supported model, configure spending limits and agree on permitted fields, retention and processor terms before any external processing. Send minimum authorized aggregates only. Treat returned text as untrusted, verify figures against local results and link each claim to the selected company and period. Keep all write tools disabled. Test with mock responses and dummy books before any live activation.

## Decisions and boundaries

- Start with the finance workflows described by [Anthropic](https://github.com/anthropics/knowledge-work-plugins/tree/main/finance). Implement original logic in HisabDost. No external connectors, third-party scripts or unrestricted database access.
- Use the same posting filters, calendar and permissions as the ERP. Report limits override extra grants. No cross-company totals or firm routes for clients.
- The first release explains accounting movements. It cannot infer a commercial cause, certify a close or provide a tax opinion. Period comparisons and exceptions are review aids.
- Ship FI-1 through FI-3 together. Keep bank file handling and posting changes separately testable. Enable external processing only after specific approval.
