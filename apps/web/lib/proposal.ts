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
const normalize = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[۰-۹٠-٩]/g, (c) => String(c.charCodeAt(0) % 16))
    .replace(/٫/g, ".")
    .replace(/٬/g, ",")
    .replace(/\s+/g, " ")
    .trim();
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
  const text = normalize(message),
    source = words(text);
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
  const amounts = [
    ...amountText.matchAll(
      /(?<![\p{L}\p{N}.,+-])(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?(?![\p{L}\p{N}]|[.,]\d)/gu,
    ),
  ];
  if (
    amounts.length !== 1 ||
    /\d{1,2},\d{1,2}(?!\d)|\d\.\d{3}|[−+-]\s*\d/.test(amountText) ||
    has("lakh", "lac", "crore", "thousand", "ہزار", "لاکھ", "hazar")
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
    ["electricity", has("bijli", "electricity", "بجلی")],
    ["fuel", has("fuel", "petrol", "diesel", "پیٹرول", "پٹرول", "ڈیزل")],
    ["internet", has("internet", "broadband", "انٹرنیٹ")],
    [
      "rent",
      has("rent", "kiraya", "kiraya diya", "کرایہ", "کرایہ دیا", "kiraya ada"),
    ],
    [
      "sale",
      has("sale", "sales", "bikri", "farokht", "فروخت", "بیچا", "آمدنی"),
    ],
    [
      "purchase",
      has("purchase", "stock", "maal", "kharida", "خرید", "خریدا", "مال"),
    ],
    [
      "receive",
      has(
        "received",
        "receipt",
        "wasool",
        "mila",
        "وصول",
        "ملے",
        "payment cash di",
      ),
    ],
    [
      "pay",
      has(
        "pay supplier",
        "supplier ko",
        "vendor ko",
        "ادائیگی",
        "paid supplier",
      ) ||
        ((vendors.length || has("supplier", "vendor", "سپلائر")) &&
          has("paid", "pay", "dia", "diya", "ادا", "دیا")),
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
  const methods = [
    has("bank", "بینک") ? "1010" : "",
    has("cash", "nakad", "naqd", "نقد", "کیش") ? "1000" : "",
    has("wallet", "jazzcash", "easypaisa", "والٹ") ? "1020" : "",
    has("credit", "udhaar", "udhar", "payable", "ادھار") ? "credit" : "",
  ].filter(Boolean);
  if (
    methods.length !== 1 ||
    (methods[0] === "credit" && ["receive", "pay"].includes(intent))
  )
    throw Error("Specify one payment method, such as cash or bank.");
  const tender = methods[0],
    credit = tender === "credit";
  if (["fuel", "internet"].includes(intent) && credit)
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
