import rules from "./guide-rules.json";
import cards from "./accounting-library.json";
import vocabulary from "./transaction-dictionary.json";

export type Language = "en" | "ur" | "roman";
export type Term = keyof typeof vocabulary;
export const normalize = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[۰-۹٠-٩]/g, (c) => String(c.charCodeAt(0) % 16))
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[\u0640\u064b-\u065f]/g, "")
    .replace(/٫/g, ".")
    .replace(/٬/g, ",")
    .replace(/\s+/g, " ")
    .trim();
export const words = (s: string) =>
  " " +
  normalize(s)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim() +
  " ";
export function scan(s: string) {
  const text = words(s);
  const has = (k: Term) =>
    vocabulary[k].some((term) => text.includes(words(term)));
  const methods = (["bank", "cash", "credit", "wallet"] as const).filter(has);
  const language: Language = /[\u0621-\u06d3]/.test(s.replace(/[۰-۹٠-٩]/g, ""))
    ? "ur"
    : has("roman")
      ? "roman"
      : "en";
  const expense = (["rent", "electricity", "internet", "fuel"] as const).filter(
    has,
  );
  const marginQuestion =
    has("profit") && !expense.length && !has("payment") && !has("receipt");
  const activity =
    has("receipt") ||
    has("payment") ||
    has("outstanding") ||
    has("supplier") ||
    has("customer");
  const bill = has("invoice") && !expense.length;
  const settlement =
    activity &&
    (bill || has("outstanding") || has("supplier") || has("customer")) &&
    !expense.length;
  const ambiguous =
    rules.negative.split("|").some((k) => text.includes(words(k))) ||
    methods.length !== 1 ||
    methods[0] === "credit" ||
    has("exception") ||
    (has("supplier") && has("customer")) ||
    (has("receipt") && (has("payment") || has("supplier")));
  const possibleDeposit =
    /\b(deposit|deposits|prepay|retainer|security money|token money|paid early|bayana|biyana|amanat)\b|بیعانہ|امانت|ڈپازٹ/u.test(
      normalize(s),
    );
  const register =
    has("invoice") && /\b(register|list)\b|رجسٹر|فہرست/u.test(normalize(s));
  const journal = /\b(journal|jv|debit)\b|جرنل|ڈیبٹ/u.test(normalize(s));
  const type = has("tax")
    ? "tax"
    : register
      ? "invoice"
      : journal
        ? "journal"
        : has("advance")
          ? "advance"
          : has("exception") || possibleDeposit
            ? "review"
            : marginQuestion
              ? "profit"
              : settlement || bill
                ? ambiguous
                  ? "clarify"
                  : has("supplier")
                    ? "payment"
                    : has("customer") || has("receipt")
                      ? "receipt"
                      : "clarify"
                : expense.length === 1
                  ? expense[0]
                  : expense.length > 1
                    ? "review"
                    : has("sale")
                      ? "sale"
                      : has("purchase")
                        ? "purchase"
                        : has("receipt")
                          ? "receipt"
                          : has("profit")
                            ? "profit"
                            : "unknown";
  return {
    has,
    language,
    methods,
    possibleDeposit,
    expense,
    type,
    settlement: settlement && !register && !journal,
    bill,
  };
}
// Only propose a route. Users must verify the party, amount and open document.
export function voucherRoute(facts: ReturnType<typeof scan>) {
  const [method] = facts.methods;
  if (
    !facts.settlement ||
    !(facts.bill || facts.has("outstanding")) ||
    (method !== "cash" && method !== "bank")
  )
    return;
  if (facts.type === "receipt" && facts.has("receipt"))
    return {
      type: method === "bank" ? "BRV" : "CRV",
      side: "customers",
    } as const;
  if (facts.type === "payment" && facts.has("payment"))
    return {
      type: method === "bank" ? "BPV" : "CPV",
      side: "vendors",
    } as const;
}
export const library = cards;
export function lookup(query: string) {
  const text = words(query);
  if (!text.trim()) return cards;
  const { type } = scan(query);
  const ranking = cards.map((c) => {
    let weight = 0;
    for (const key of [c.id, c.title, ...c.terms]) {
      const token = words(key);
      if (text.includes(token))
        weight += token.trim().split(" ").length * 3 + (text === token ? 5 : 0);
      else if (text.trim().length >= 3 && token.includes(text.trim())) weight++;
    }
    if (c.id === type && (type !== "receipt" || !text.includes(" register ")))
      weight += 3;
    if (c.id === "invoice" && text.includes(" register ")) weight += 6;
    return { weight, c };
  });
  return ranking
    .filter((x) => x.weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .map((x) => x.c);
}
export const numberTools = {
  invoice: ["Invoice total", "Allocated receipts", "Credit notes"],
  margin: ["Net sales", "Net profit"],
  balance: ["Total debits", "Total credits"],
  cash: ["Opening cash", "Cash received", "Cash paid"],
} as const;
function minor(input: string) {
  const s = normalize(input);
  if (!/^-?(?:\d{1,12}|\d{1,3}(?:,\d{3}){1,3})(?:\.\d{1,2})?$/.test(s))
    throw Error("Enter each amount with up to two decimal places.");
  const [n, f = ""] = s.replace(/^-|,/g, "").split(".");
  return BigInt(n + f.padEnd(2, "0")) * BigInt(s.startsWith("-") ? -1 : 1);
}
function format(n: bigint) {
  const abs = (n < BigInt(0) ? -n : n).toString().padStart(3, "0");
  return (
    (n < BigInt(0) ? "-" : "") +
    abs.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ",") +
    "." +
    abs.slice(-2)
  );
}
export function calculate(tool: keyof typeof numberTools, values: string[]) {
  if (values.length !== numberTools[tool].length)
    throw Error("Fill in all amounts.");
  const [a, b, c] = values.map(minor);
  const z = BigInt(0);
  if (a < z || (b < z && tool !== "margin") || (c !== undefined && c < z))
    throw Error("Only net profit can be negative here.");
  if (tool === "balance")
    return a === b
      ? "Debits and credits match. Check the supporting records."
      : "Out of balance by " + format(a > b ? a - b : b - a) + ". Do not post.";
  if (tool === "cash") return "Closing cash " + format(a + b - c);
  if (tool === "invoice") {
    if (b + c > a)
      throw Error("Allocated amounts exceed the invoice. Check the credits.");
    return "Open balance " + format(a - b - c);
  }
  if (a === z) throw Error("Margin is undefined when sales are zero.");
  const rounded = ((b < z ? -b : b) * BigInt(10000) + a / BigInt(2)) / a;
  return "Net margin " + format(b < z ? -rounded : rounded) + "%";
}

// Convert only a complete numeric amount with a single explicit scale.
// Reject mixed units and word-only amounts rather than guessing a value.
export function expandAmount(text: string) {
  const scale =
    /(^|[^\p{N}\p{L}.,+\-])(\d{1,8}(?:\.\d{1,2})?)\s+(thousand|hazar|hazaar|lakh|lac|lakhh|crore|ہزار|لاکھ|کروڑ)(?=$|[^\p{L}\p{N}])/gu;
  return text.replace(scale, (_, start, n, unit) => {
    const multiplier = /^(thousand|hazar|hazaar|ہزار)$/.test(unit)
      ? 1000
      : /^(crore|کروڑ)$/.test(unit)
        ? 10000000
        : 100000;
    const full = (minor(n) * BigInt(multiplier)) / BigInt(100);
    return start + full.toString();
  });
}
export const expenseTypes = [
  "fuel",
  "rent",
  "internet",
  "electricity",
] as const;
