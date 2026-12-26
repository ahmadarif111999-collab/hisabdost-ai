import assert from "node:assert/strict";
import { interpret } from "../lib/accuracy";
import { propose } from "../lib/proposal";
import {
  scan,
  voucherRoute,
  lookup,
  calculate,
  expandAmount,
  normalize,
  library,
} from "../lib/local-accounting";
import { localGuide, routeModels, type Route } from "../lib/local-guide";
import { verifyAssistant } from "../../api/tests/phase2-workspace";
verifyAssistant();
for (const question of [
  "What is our margin on sales?",
  "فروخت پر منافع کی شرح کیا ہے؟",
  "Sales par profit margin kya hai?",
]) {
  assert.equal(scan(question).type, "profit");
  assert.throws(() =>
    propose(
      question + " 950 cash",
      {
        accounts: [],
        customers: [],
        vendors: [],
        costCentres: [],
        canPostReviewAccounts: false,
      },
      "2026-12-26",
    ),
  );
}
for (const [q, expected] of [
  ["Explain a credit note", "creditNote"],
  ["What should our team check for bank reconciliation?", "bank"],
  ["Help with the opening balance", "opening"],
  ["Journal entry ka farq samjhao", "journal"],
  ["I need help with trial balance", "statements"],
  ["customer invoice refund paid cash", "review"],
  ["We paid the supplier in cash or by bank", "conflict"],
  ["Customer deposit received", "advance"],
  ["ہمارے اکاؤنٹ کا پاس ورڈ", "restricted"],
  ["aaj ka mausam", "offline"],
  ["Sales 0 profit 7", "zero"],
  ["Invoice 50 receipts 49 credits 2", "excess"],
  ["Debit 1.001 credit 1", "invalid"],
  ["Sales 200 profit 50 extra 20", "invalid"],
  ["Sales 200 profit minus 10", "invalid"],
  ["Wasuli 200 credit 10 invoice 1000", "invoice"],
  ["سپلائر کا بل ادا کیا", "method"],
  ["Cash against supplier invoice received", "review"],
])
  assert.equal(interpret(q)?.code, expected, q);
assert.equal(interpret("Our net profit last month"), undefined);
assert.equal(interpret("Customer paid invoice")?.next, "receipt");
assert.equal(interpret("bank", "roman", "receipt")?.voucher, "BRV");
assert.equal(interpret("bank or cash", "en", "receipt")?.voucher, undefined);
assert.equal(interpret("cash", "en")?.voucher, undefined);
assert.equal(interpret("Net sales 1200 net profit -7.56")?.value, "-0.63%");
assert.equal(interpret("دو ہزار کی بجلی")?.code, "electricity");
assert.equal(
  interpret("Debit 123 credit 23", "roman")?.text.startsWith("Journal ka farq"),
  true,
);
const route: Route = {
  mode: "auto",
  subject: "profit",
  style: "explain",
  language: "ur",
};
const quick = "qwen3.5:4b",
  deep = "qwen3.5:9b-q4_K_M";
assert.deepEqual(routeModels(route), [deep, quick, "qwen3:4b"]);
assert.equal(routeModels({ ...route, subject: "invoice" })[0], quick);
assert.equal(routeModels({ ...route, mode: "fast" })[0], quick);
assert.equal(
  routeModels({ ...route, mode: "deep", subject: "invoice" })[0],
  deep,
);
for (const [q, code] of [
  ["Cash received on customer invoice", "CRV"],
  ["Customer se bank me purana bill wasool", "BRV"],
  ["Supplier ko cash se purana bill diya", "CPV"],
  ["سپلائر کا بل بینک سے ادا کیا", "BPV"],
  ["Customer paid invoice", undefined],
  ["Invoice register bank receipt", undefined],
  ["Bank paid and received customer bill", undefined],
  ["Customer invoice refund cash received", undefined],
  ["Supplier invoice received bank", undefined],
  ["Bank cash payment supplier bill", undefined],
  ["Customer invoice cash advance received", undefined],
] as const)
  assert.equal(voucherRoute(scan(q))?.type, code, q);
assert.equal(scan("bijlee ka bill").language, "roman");
assert.equal(scan("گاہک سے بقایا نقد وصول کیا").type, "receipt");
assert.equal(scan("Supplier ko purana bill bank se dia").type, "payment");
assert.equal(scan("Customer ne bill clear kia").type, "clarify");
assert.equal(scan("Customer ne advance cash diya").type, "advance");
assert.equal(scan("Cash aur bank se bill pay kia").type, "clarify");
assert.equal(scan("Invoice register kidhar hai").type, "invoice");
assert.equal(lookup("wasooli")[0].id, "receipt");
assert.equal(lookup("بجلی")[0].id, "electricity");
assert.equal(lookup("GST")[0].id, "salesTax");
assert.equal(lookup("munafa")[0].id, "profit");
assert.equal(lookup("WHT")[0].id, "tax");
assert.equal(lookup("zzzz").length, 0);
assert.equal(new Set(library.map((c) => c.id)).size, library.length);
for (const c of library) {
  assert(c.en && c.ur && c.roman && c.source);
  if (c.href)
    assert(
      ["www.ifrs.org", "www.fbr.gov.pk"].includes(new URL(c.href).hostname),
    );
}
assert.equal(
  calculate("cash", ["18750", "1950", "3450"]),
  "Closing cash 17,250.00",
);
assert.equal(
  calculate("invoice", ["12,000", "4750", "750"]),
  "Open balance 6,500.00",
);
assert.equal(
  calculate("invoice", ["0.30", "0.1", "0.20"]),
  "Open balance 0.00",
);
assert.equal(calculate("margin", ["80000", "20000"]), "Net margin 25.00%");
assert.equal(calculate("margin", ["3", "-1"]), "Net margin -33.33%");
assert.equal(calculate("margin", ["32", "1"]), "Net margin 3.13%");
assert.equal(calculate("margin", ["80000", "0"]), "Net margin 0.00%");
assert.match(calculate("balance", ["۱۰٬۰۰۰", "۹۵۰۰"]), /500\.00.*Do not post/);
assert.match(calculate("balance", ["100.1", "100.10"]), /match/);
assert.throws(() => calculate("margin", ["0", "0"]));
assert.throws(() => calculate("invoice", ["100", "95", "6"]));
for (const v of ["", "-5", "1e3", "1,2,00", "NaN", "3.145", "  "])
  assert.throws(() => calculate("invoice", [v, "0", "0"]));
const chart = {
  accounts: [
    "1000",
    "1010",
    "1100",
    "2000",
    "5100",
    "5310",
    "5350",
    "5370",
  ].map((code, i) => ({
    code,
    id: code,
    type: i < 3 ? "ASSET" : i === 3 ? "LIABILITY" : "EXPENSE",
    name: [
      "Cash",
      "Bank",
      "Receivable",
      "Payable",
      "Rent",
      "Electricity",
      "Petrol",
      "Internet",
    ][i],
    requiresReview: false,
    partyKind: null,
  })),
  customers: [],
  vendors: [],
  costCentres: [{ id: "west", code: "W1", name: "West" }],
  canPostReviewAccounts: false,
};
const parse = (q: string) => propose(q, chart, "2026-12-26");
for (const [q, n, code] of [
  ["Bank se kiraya 50 hazar diya W1", "50000", "5100"],
  ["آج بینک سے کرایہ ۵۰ ہزار دیا", "50000", "5100"],
  ["Petrol by bank 1.5 lakh", "150000", "5350"],
  ["Bank se net ka bill 2100 dia", "2100", "5370"],
  ["Paid bank bijlee 1,100.55", "1100.55", "5310"],
]) {
  const r = parse(q);
  assert.equal(r.lines[0].accountId, code);
  assert.equal(r.lines[1].accountId, "1010");
  assert.equal(r.lines[0].debit, n);
  assert.equal(r.lines[1].credit, n);
  if (q.includes("W1")) assert.equal(r.lines[0].costCentreId, "west");
}
assert.equal(expandAmount(normalize("۲.۵ لاکھ")), "250000");
for (const q of [
  "Cash received 200",
  "bank se rent 2 lakh 50 hazar",
  "rent 10 thousand thousand cash",
  "Rent cash 1.999 lakh",
  "Customer ka bill 500",
  "Customer invoice cash received 200",
  "Vendor ko purana bill bank 500 ada",
  "Paid cash rent 1000 with GST",
  "Bank rent 10%",
  "Customer advance cash 40",
  "Customer paid early for work not yet delivered by bank 150",
  "Customer deposit received by bank 2000",
  "Bank se kiraya security deposit 2200",
  "گاہک سے ۲۵۰۰ بیعانہ نقد وصول کیا",
  "Paid rent bank 50 and petrol 150",
  "Petrol bank ya cash 1250",
  "cash rent 100 nahi dia",
  "Cash received from unknown 100",
  "bank kiraya ۵٠۰ نقد",
]) {
  assert.throws(() => parse(q), q);
}
async function main() {
  const sent: string[] = [];
  const send = async (url: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(url, "http://127.0.0.1:11434/api/chat");
    const req = JSON.parse(String(init?.body));
    assert.equal(req.options.num_ctx, 2048);
    assert.equal(init?.credentials, "omit");
    assert.match(req.messages[0].content, /منافع/);
    sent.push(req.model);
    return Response.json(
      {
        model: req.model,
        done: true,
        done_reason: "stop",
        message: { content: "ٹھیک" },
      },
      { status: sent.length === 1 ? 404 : 200 },
    );
  };
  const answer = await localGuide(
    [{ role: "system", content: "Provide guidance." }],
    new AbortController().signal,
    send,
    route,
  );
  assert.equal(answer.model, quick);
  assert.deepEqual(sent, [deep, quick]);
  console.log(
    "Local accounting, trilingual library, fixed-point checks, model selection and fallback passed.",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
