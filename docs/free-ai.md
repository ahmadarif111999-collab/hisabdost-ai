# HisabDost AI guide and release register

This release extends [Financial Intelligence](financial-intelligence.md). The original FI-1 to FI-6 and Phase II identifiers stay unchanged. No schema change or data migration is required.

## Getting started

Choose a company, then open **Reports → Financial Intelligence**. A firm partner can expand **Company AI settings**, select one option and confirm. Refresh an already open session after changing providers. Each company starts with **Built-in guidance**. Existing report limits continue to apply.

1. **Built-in guidance** runs the local accounting analysis without any model request.
2. **Cloudflare Free** becomes selectable once the production API has a dedicated Workers Free connection. Users can click **Explain this**, **Suggest next steps** or **Give an example** after a review. Keep the account on Workers Free with no billing method. Never upgrade it for this integration.
3. **Ollama on this device** sends a generic instruction to the browser user's computer only. Each device needs its own running local model. There is no cloud failover. Select built-in guidance to disable requests for the company.

Choose a month, type a question and press **Review**. Try “Compare my expenses for the last three months”, “Munafa kyun kam hua?”, “منافع کیوں بدلا؟”, “Invoice register kahan hai?” or “How do I record depreciation?”. Ask “last month” to move the same review back a month. Questions use a set of supported accounting topics. Use the selector to specify dates. The assistant cannot execute instructions in free text.

## AI-1 through AI-6

| ID | Delivered scope | How to verify |
| --- | --- | --- |
| AI-1 | Partner-controlled provider per company, approved topics, bounded requests and fallback | Deny client changes, switch company, check stale requests, model errors and shared quota. |
| AI-2 | English and Urdu questions, Roman Urdu guidance, contextual follow-ups and links | Test question privacy, model explanations, examples, next steps and a previous-month follow-up on desktop and mobile. |
| AI-3 | Three-month summaries, income and expense drivers, profit margin, cash projections, receivables and payables | Reconcile the results to posted books. Review balances over 60 days and inspect unknown due dates separately. |
| AI-4 | Guided debit and credit examples, journal previews, account and cost centre matching, petrol and internet expenses | Confirm both a unique and a missing account. Preview leaves the ledger unchanged. Retain separate submission and approval. |
| AI-5 | Large journal screening, duplicate groups, evidence gaps and draft checks | Compare a known large entry with the median and inspect each flagged reference. |
| AI-6 | Provider tests in CI, authenticated browser runs, permission, financial and simultaneous usage checks | Compare simulated and live provider checks separately in the test register. |

## Reading the figures

- Cash includes asset accounts identified by the standard cash codes or cash, bank and wallet names. Verify the displayed list. The scenario adds one more month at the same net movement to the closing balance. No projection is shown for an incomplete month or if no cash account is identified. Review exceptional items and future commitments separately.
- Open balances exclude unallocated advances. The over-60-day list combines the 61–90 and older buckets, using the subledger's due date or estimated terms. Review differences before relying on a collection schedule.
- The large-entry check needs at least five posted manual journals and a positive median. It flags debit totals at least three times that median among the latest 300 journals in the period. A flag calls for investigation. It cannot establish fraud or certify a close.
- Journal suggestions use the selected company's authorized chart. Confirm the date, amounts, department and supporting documents before submitting. Invoices, stock and settlement matching stay in their respective workflows.

## Provider boundary

The browser converts questions to supported topics. The API constructs the model instruction from fixed topic, language and style values. Neither model gets raw questions, amounts, names, business IDs, invoices, uploaded documents, ledger rows or chat history. Models receive no write tools. Output is displayed as plain general guidance, separately from ERP figures. Check explanations with the source records. Responses containing digits, markup or certain unsafe terms are discarded. General text can still be wrong.

The production-only sensitive setting HD_WORKERS_FREE contains the account identifier, Workers AI scoped token and free-plan confirmation. No browser, preview or demo credentials are provisioned. Legacy generic provider selection and external ranking are disabled. Cloudflare uses GPT-OSS 20B for routine topics and 120B for complex reviews. The ERP reserves at most 80 requests per UTC day across all companies and five per user per minute, including failed attempts. The upstream free allocation can run out sooner. Usage records contain the model size, actor and scope. Settings changes record the mode. No questions or model replies are logged. A provider outage leaves ERP analysis available. See [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) and [data use](https://developers.cloudflare.com/workers-ai/platform/data-usage/).

### Local Ollama setup

On a computer approved by the company, use the local models qwen3.5:4b and qwen3.5:9b-q4_K_M. The current guide requests a 2,048-token context and disables thinking for shorter replies. Auto prefers 4B for everyday topics and 9B for analysis and examples. Fast selects 4B. Prefer 9B asks for the larger model first. Only a missing-model response permits another installed choice. Legacy qwen3:4b is accepted last for earlier installations. The answer identifies the model used. Set OLLAMA_HOST to 127.0.0.1:11434, OLLAMA_NO_CLOUD to 1 and OLLAMA_ORIGINS to the exact trusted website origin https://hisabdost-ai-web.vercel.app. Restart Ollama. Never use a wildcard origin, expose the port to the network or open a tunnel. If the browser requests local network permission, allow only the trusted site on the approved device. The browser contacts the loopback chat endpoint directly without ERP credentials or redirects. If local access is blocked or the model is missing, the built-in review remains available. See [Ollama local settings](https://docs.ollama.com/faq) and [the model](https://ollama.com/library/qwen3.5:4b).

## Local intelligence · LAI-1 to LAI-8

In Financial Intelligence, a firm partner can open **Company AI settings** and select **Ollama on this device**. That choice applies to the selected company. Each user needs a working local installation on their own computer. Model requests in this mode stay on the device. The hosted ERP still needs its normal connection for login, permissions and accounting data. There is no automatic switch from Ollama to the cloud.

| Stage | Purpose and limits |
| --- | --- |
| LAI-1 | Keep 4B and 9B in the same approved model directory. Load one at a time on a 16 GB laptop. |
| LAI-2 | Evaluate 50 synthetic requests in English, Urdu and Roman Urdu with the same prompts, expected labels, seed and format for both models. Report classification and timing separately from accounting correctness. |
| LAI-3 | Normalize local number formats, common spellings and Pakistani amount units. Verify every expanded amount against the original document. |
| LAI-4 | Review a proposal in the journal editor. For an existing bill, choose the party to review open items. The voucher shortcut selects a type only. Recheck the amount, party, date and allocation before approval. Use the calculators for invoice balance, cash movement, net margin and journal differences. |
| LAI-5 | Open **Accounting library & calculators** in Financial Intelligence or journal assistance. Search offline reference cards and choose the reading language. Verify tax guidance against the applicable date, source and jurisdiction. |
| LAI-6 | In a supported expense preview, a partner can approve a local rule for fuel, rent, internet or electricity. Choose an eligible expense account, optional cost centre and a short reminder. Avoid personal data and secrets. Applying a rule only changes the draft. Use Forget to remove it. |
| LAI-7 | Automatic selection works in the ERP guide and the separate FRIDAY text assistant. They share model files and general references. They do not share conversation state, ERP access or rules. |
| LAI-8 | Use authenticated synthetic companies to verify routing, revocation boundaries, local encryption, explicit review, fallback, exports and unchanged journals. Check public deployments separately with the isolated client demo. |

Rules are encrypted in the browser with AES-GCM. A signed-in partner must retain access to the same company. The API returns scoped key material after an access check on every read, save, apply or removal. A different membership, server secret rotation or clearing browser storage can make old rules unavailable. The selected account and cost centre are checked against company options. A local rule does not train the model or sync to colleagues. Use a trusted browser profile.

### FRIDAY on its own

Run tools/friday/Friday.py with Python 3. On Windows the packaged launcher uses an existing per-user Python 3.13 installation and the two JSON reference files beside the script. General conversation is sent to the computer's loopback Ollama service. Keep company data out of this chat. Use `/guide wasooli`, `/calc invoice 12000 4750 750`, `/lang ur`, `/mode auto`, `/clear` and `/quit`. Local reference and calculation commands work without model inference. Open-ended responses can contain mistakes. FRIDAY has no ERP connection or device-control tools.

## Release checks

The isolated browser exercise used synthetic companies and authenticated partner, manager, restricted clerk and outside-company identities. Simulated model transports exercised fallback, validation and privacy. Separate calls to the two Cloudflare models used generic accounting topics only. The 10, 20 and 50 user checks measured the local application with simulated inference. They do not predict live provider latency. An authenticated partner and a client manager also tested Qwen3.5 4B on a Windows laptop with synthetic companies. The local model returned English, Roman Urdu and Urdu guidance. Disconnecting it left the built-in review in place. The model made mistakes in separate arithmetic and journal questions. Use the ERP figures and check all guidance before acting. Verify local access on each new device.
