# Accuracy improvements · ACC-1 through ACC-8

In HisabDost, choose **Financial Intelligence**, select the reporting month, then ask a question. The example button fills the form without running it. A question about how a report works opens general guidance. A supported question about the selected company still goes through the authorized report service. A calculation with supplied labels shows a local result. It does not inspect a ledger or change an invoice.

In a mixed-language conversation, choose **Roman Urdu** or **اردو** for words shared across scripts. A short follow-up such as “bank” can complete a single missing payment method. The result suggests a voucher type. Confirm the party, document, payment source and outstanding balance before entering anything.

| Example | Expected behavior |
| --- | --- |
| Debit 500 credit 455 | Check the difference and stop posting an unbalanced entry. |
| خالص فروخت ۲۰۰۰۰ خالص منافع ۴۰۰۰ | Calculate the margin from supplied figures. |
| Customer ne purana bill clear kar dia | Ask for cash or bank. |
| Explain an opening balance | Show a general reference. |
| Why did profit change? | Review the selected company's permitted financial data. |

## Separate FRIDAY launcher

Use the existing Python launcher. Keep Friday.py, guide-rules.json, accounting-library.json and transaction-dictionary.json together, or run the source checkout under tools/friday. The standalone assistant has no ERP connection. Keep private records out of free-text questions.

- `/lang roman` sets the reply language. `/lang auto` resumes detection.
- `/guide cost centre` looks up reference text. `/calc invoice 10000 3500 0` checks supplied figures.
- `/brief` selects important sentences from the following text verbatim. Check omitted context.
- `/phrases` lists the supported status phrases. `/translate ur Payment pending | INV-42` preserves the reference.
- `/draft reminder INV-42 800` produces a draft only. It cannot send a message.
- `/clear` clears the short conversation. `/quit` closes the assistant.

## Evaluation record

| Batch | Delivery |
| --- | --- |
| ACC-1 and ACC-2 | Separate score groups, a local scorer and a before-change sample on the real interfaces. |
| ACC-3 and ACC-4 | Urdu and Roman Urdu terms, intent checks and scoped one-turn payment clarification. |
| ACC-5 and ACC-6 | Labeled decimal arithmetic, safe refusals, six additional workflow references, controlled writing tools and restricted lesson checks. |
| ACC-7 and ACC-8 | Reviewed generic corrections in the shared rules, local routing comparisons, language overrides and regression checks in Python and TypeScript. |

The synthetic comparison of 15 development topics found 10 matches with rules alone, 11 with 4B fallback and 12 with 9B fallback. These are exploratory results on a small set. Fixed rules and reviewed cards take priority. Generic explanations can use a local model. Raw phrases and company data are never automatically saved as training examples.

The release candidate passed the specified assertions in each of 24 groups of 100 generated tasks, through the authenticated browser and standalone launcher. The final inputs used different wording and values from both earlier runs. The same task structures and reference vocabulary recur, so these results are not an independent estimate of real-world accuracy. Automatic language detection missed 12 language-neutral prompts in a separate 400-case Roman Urdu replay. Select the language where the wording gives no signal. Free-form answers require independent fluent review. No model weights were trained or replaced.

[Scoring protocol](../tools/accuracy/README.md)
