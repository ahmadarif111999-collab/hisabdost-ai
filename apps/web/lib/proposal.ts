import rules from "./guide-rules.json";
import { normalize, expandAmount, scan } from "./local-accounting";
// Suggestions are untrusted input. The journal endpoint is the only writer.
type Choice = { id: string; name: string; code: string | null };
type Chart = {
  accounts: (Choice & {
    type: string;
    requiresReview: boolean;
    partyKind: "customer" | "vendor" | null;
  })[];
  customers: Choice[];
  vendors: Choice[];
  costCentres: Choice[];
  canPostReviewAccounts: boolean;
};
type Hint = {
  type: string;
  amount?: number;
  requiresAccountantReview?: boolean;
};
const words = (s: string) =>
  " " +
  normalize(s)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim() +
  " ";
export function propose(
  message: string,
  chart: Chart,
  today: string,
  hint?: Hint,
) {
  const raw = normalize(message);
  const text = expandAmount(raw),
    source = words(raw);
  const facts = scan(raw);
  if (
    facts.has("profit") ||
    /[?؟]|\b(explain|calculate|how much|what is|kitna|bataye|batao)\b|کتنا|بتائیں|سمجھائیں/iu.test(
      raw,
    )
  )
    throw Error(
      "Use Financial Intelligence for questions. Describe one confirmed transaction for a draft.",
    );
  if (facts.has("advance") || facts.possibleDeposit)
    throw Error(
      "Review the advance separately. Do not treat it as a sale or invoice settlement.",
    );
  if (
    [...rules.risk.split("|"), ...rules.negative.split("|")].some((t) =>
      source.includes(words(t)),
    ) ||
    facts.has("tax") ||
    facts.has("exception") ||
    /[%٪()−]|\b(?:less|plus|except|minus|instead|partial|partly|reversed|unless|accrued|unpaid|outstanding rent|payable rent)\b|بقایا کرایہ|منسوخ|جزوی|غیر ادا/iu.test(
      text,
    )
  )
    throw Error(
      "Use the original document or accountant review for tax, adjustments or exceptions.",
    );
  if (facts.settlement && (facts.bill || facts.has("outstanding"))) {
    if (facts.methods.length !== 1 || facts.methods[0] === "credit")
      throw Error("Confirm one payment method before matching the invoice.");
    throw Error(
      "Match the open invoice with a receipt or payment voucher. Do not record the same sale or purchase twice.",
    );
  }
  const has = (...terms: string[]) =>
    terms.some((t) => source.includes(words(t)));
  const matches = (items: Choice[]) =>
    items.filter(
      (c) =>
        has(c.name) ||
        (!!c.code && c.code.length > 1 && !/^\d+$/.test(c.code) && has(c.code)),
    );
  const centres = matches(chart.costCentres);
  const customers = matches(chart.customers),
    vendors = matches(chart.vendors);
  const warn: string[] = [];
  if (raw !== text)
    warn.push(
      "Expanded amount units. Confirm the full value against the document.",
    );
  if (centres.length > 1)
    warn.push("Several cost centres match. Select the centre manually.");
  const dates = text.match(/\b\d{4}-\d{2}-\d{2}\b/g) || [];
  const yesterday = has("yesterday", "kal", "کل"),
    current = has("today", "aaj", "آج");
  const date =
    dates[0] ||
    (yesterday
      ? new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10)
      : today);
  if (
    dates.length + Number(current) + Number(yesterday) > 1 ||
    has("tomorrow", "parson", "پرسوں") ||
    date > today ||
    /\d[/.]\d{1,2}[/.]\d/.test(text) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    throw Error("Give one accounting date in YYYY-MM-DD format.");
  if (yesterday) warn.push("Using yesterday. Confirm the accounting date.");
  if (
    has(
      "not",
      "cancel",
      "never",
      "don't",
      "نہیں",
      "نہ",
      "nahi",
      "nahin",
      "mat",
      "reverse",
      "without",
      "discount",
      "adjustment",
      "percentage",
    ) ||
    text.includes("%")
  )
    throw Error(
      "Use manual entry for exceptions, adjustments or cancellations.",
    );
  const amountText = text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ");
  if (facts.bill && !facts.expense.length)
    throw Error(
      "Use the original invoice or supplier bill to review this item.",
    );
  const amounts = [
    ...amountText.matchAll(
      /(?<![\p{L}\p{N}.,+-])(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?(?![\p{L}\p{N}]|[.,]\d)/gu,
    ),
  ];
  if (
    amounts.length !== 1 ||
    (amountText.match(/(?<![\p{L}\p{N}])\d+(?:[.,]\d+)*/gu) || []).length !==
      1 ||
    /\b(hundred|sau|hazaar|karor|crores?|million|billion|lacs?|lakhs?|thousands?|rs\.\d+|[0-9]+[km])\b|سو |کروڑ|ہزار|لاکھ|[\d]\s*[.,]\s+[\d]/iu.test(
      amountText,
    ) ||
    /\d{1,2},\d{1,2}(?!\d)|\d\.\d{3}|[−+-]\s*\d/.test(amountText) ||
    /\b(lakh|lac|hazar|hazaar|crore|thousand|five|ten|hundred|fifty|half|sau|paise|pachaas|pachas)\b|ہزار|لاکھ|کروڑ|پچاس/iu.test(
      amountText,
    )
  )
    throw Error(
      "Enter one positive amount in digits, for example 2,500.00. Draft separate entries for multiple amounts.",
    );
  const amount = amounts[0][0].replaceAll(",", "");
  if (!Number(amount) || Number(amount) > 99999999999.99)
    throw Error("Enter a positive amount in range.");
  if (
    has(
      "tax",
      "gst",
      "withholding",
      "ٹیکس",
      "vat",
      "invoice",
      "انوائس",
      "refund",
      "return",
      "reversal",
      "reverse",
      "credit note",
      "debit note",
    ) ||
    hint?.requiresAccountantReview
  )
    throw Error(
      "Use the original invoice, bill or review workflow for this request.",
    );
  const intents = [
    ["electricity", facts.has("electricity")],
    ["fuel", facts.has("fuel")],
    ["internet", facts.has("internet")],
    ["rent", facts.has("rent")],
    ["sale", facts.has("sale")],
    ["purchase", facts.has("purchase")],
    [
      "receive",
      facts.has("receipt") ||
        (facts.has("customer") && has("paid", "ادا", "diya", "dia")),
    ],
    [
      "pay",
      (vendors.length > 0 || facts.has("supplier")) && facts.has("payment"),
    ],
  ] as const;
  const choices = intents.filter((i) => i[1]);
  const candidate =
    hint && hint.amount === Number(amount)
      ? (
          {
            create_sale: "sale",
            create_purchase: "purchase",
            receive_payment: "receive",
            pay_supplier: "pay",
          } as Record<string, string>
        )[hint.type]
      : undefined;
  const intent = choices[0]?.[0] || candidate;
  if (choices.length > 1 || !intent)
    throw Error(
      "Describe one sale, purchase, rent payment, supplier payment or customer receipt.",
    );
  const methods = facts.methods.map(
    (m) =>
      ({ cash: "1000", bank: "1010", wallet: "1020", credit: "credit" })[m],
  );
  if (
    methods.length !== 1 ||
    (methods[0] === "credit" && ["receive", "pay"].includes(intent))
  )
    throw Error("Specify one payment method, such as cash or bank.");
  if (intent === "receive" && !customers.length && !facts.has("customer"))
    throw Error("Confirm the source and purpose of the receipt.");
  if (
    (intent === "pay" && customers.length > 0) ||
    (intent === "receive" && vendors.length > 0)
  )
    throw Error("Confirm the counterparty before preparing the entry.");
  const tender = methods[0],
    credit = tender === "credit";
  if (["rent", "electricity", "fuel", "internet"].includes(intent) && credit)
    throw Error("Use a supplier bill for an unpaid expense.");
  const accounts = chart.accounts.filter(
    (a) => !a.requiresReview || chart.canPostReviewAccounts,
  );
  const [debit, cr] =
    intent === "receive"
      ? [tender, "1100"]
      : intent === "pay"
        ? ["2000", tender]
        : intent === "sale"
          ? [credit ? "1100" : tender, "4000"]
          : [
              intent === "electricity"
                ? "5310"
                : intent === "rent"
                  ? "5100"
                  : "1200",
              credit ? "2000" : tender,
            ];
  const lines = [debit, cr].map((code, index) => {
    const utilities = accounts.filter(
      (a) => a.type === "EXPENSE" && /electric|bijli|power|بجلی/i.test(a.name),
    );
    const category =
      intent === "fuel"
        ? /\bfuel\b|petrol|diesel|پیٹرول|پٹرول|ڈیزل/i
        : intent === "internet"
          ? /internet|broadband|انٹرنیٹ/i
          : null;
    const possible = category
      ? accounts.filter((a) => a.type === "EXPENSE" && category.test(a.name))
      : [];
    const account =
      index === 0 && category
        ? possible.length === 1
          ? possible[0]
          : undefined
        : code === "5310"
          ? utilities.length === 1
            ? utilities[0]
            : undefined
          : accounts.find(
              (a) =>
                a.code === code &&
                a.type ===
                  (code === "4000"
                    ? "INCOME"
                    : code === "5100" || code === "5310"
                      ? "EXPENSE"
                      : code === "2000"
                        ? "LIABILITY"
                        : "ASSET"),
            );
    if (!account)
      warn.push("Choose an authorized account for line " + (index + 1) + ".");
    const kind: "customer" | "vendor" | "" = account?.partyKind || "";
    const options = kind === "customer" ? customers : vendors;
    if (kind && options.length !== 1)
      warn.push("Choose the " + kind + " manually. No unique match was found.");
    return {
      key: index + 1,
      accountId: account?.id || "",
      description: "",
      partyType: kind as "customer" | "vendor" | "",
      partyId: kind && options.length === 1 ? options[0].id : "",
      costCentreId: centres.length === 1 ? centres[0].id : "",
      debit: index === 0 ? amount : "",
      credit: index === 1 ? amount : "",
    };
  });
  return {
    date,
    narration:
      intent === "electricity" ? "Electricity bill payment" : message.trim(),
    lines,
    warn,
    intent,
  };
}
