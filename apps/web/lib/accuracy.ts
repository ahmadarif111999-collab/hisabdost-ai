import rules from "./guide-rules.json";
import {
  calculate,
  expandAmount,
  library,
  normalize,
  scan,
  words,
  type Language,
} from "./local-accounting";

type Method = "cash" | "bank";
export type Side = "payment" | "receipt";
type Key = keyof typeof rules.messages;
type Op = keyof typeof rules.figures;
export type Finding = {
  code: string;
  lang: Language;
  text: string;
  source?: string;
  voucher?: string;
  next?: Side;
  value?: string;
};
const message = (k: Key, l: Language) =>
  rules.messages[k][l === "en" ? 0 : l === "ur" ? 1 : 2];
const match = (s: string, list: string) =>
  list.split("|").some((t) => s.includes(" " + t + " "));
const byLength = (s: string) =>
  s
    .split("|")
    .sort((a, b) => b.length - a.length)
    .join("|");
const patterns = Object.entries(rules.figures).map(([op, fields]) => ({
  op: op as Op,
  patterns: fields.map(
    (f) =>
      new RegExp(
        "(?:^|\\s)(?:" +
          byLength(f) +
          ")\\s+(-?[0-9][\\d,]*(?:\\.\\d+)?)(?=\\s|$)",
        "gu",
      ),
  ),
}));
const connect = new Set(rules.calcWords.split("|"));
function figures(input: string, l: Language): Finding | undefined {
  const s = expandAmount(input)
    .replace(/[،؛;:؟?]/g, " ")
    .replace(/[,.](?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!/\d/.test(s)) return;
  const warn = (code: Key) => ({ code, lang: l, text: message(code, l) });
  for (const { op, patterns: fields } of patterns) {
    const values: string[] = [];
    let left = s;
    for (const re of fields) {
      const found = [...left.matchAll(re)];
      if (found.length !== 1) break;
      values.push(found[0][1]);
      left = left.replace(re, " ");
    }
    if (values.length !== fields.length) continue;
    if (
      op === "invoice" &&
      /\bless (?:allocated receipts|receipts|credits|credit notes)\b/.test(s)
    )
      left = left.replace(/\bless\b/, " ");
    if (op === "cash") {
      if (/\bplus (?:receipts|cash received|received)\b/.test(s))
        left = left.replace(/\bplus\b/, " ");
      if (/\bminus (?:payments|cash paid|paid)\b/.test(s))
        left = left.replace(/\bminus\b/, " ");
    }
    if (
      left
        .trim()
        .split(/\s+/)
        .some((t) => t && !connect.has(t)) ||
      /\b(?:or|not|never)\b|نہیں/u.test(left)
    )
      return warn("invalid");
    try {
      const result = calculate(op, values);
      const value = result.match(/-?[\d,]+\.\d{2}%?/)?.[0];
      if (!value) return warn("same");
      return {
        code: op,
        lang: l,
        text:
          message(op, l) +
          "  " +
          value +
          (op === "balance" ? " · " + message("stop", l) : ""),
        value,
        source: message("calc", l),
      };
    } catch (e) {
      const detail = e instanceof Error ? e.message : "";
      return warn(
        detail.includes("exceed")
          ? "excess"
          : detail.includes("undefined")
            ? "zero"
            : "invalid",
      );
    }
  }
}

export function interpret(
  input: string,
  preferred?: Language,
  previous?: Side,
): Finding | undefined {
  const raw = normalize(input);
  if (!raw || raw.length > 240) return;
  const f = scan(raw),
    s = words(raw),
    has = (list: string) => match(s, list);
  const lang = preferred ?? f.language;
  const warn = (code: Key): Finding => ({
    code,
    lang,
    text: message(code, lang),
  });
  const answer = (id: string, method?: Method): Finding | undefined => {
    const card = library.find((c) => c.id === id);
    if (!card) return;
    const voucher =
      method && (id === "receipt" || id === "payment")
        ? (method === "bank" ? "B" : "C") + (id === "receipt" ? "RV" : "PV")
        : undefined;
    return { code: id, lang, text: card[lang], source: card.source, voucher };
  };
  if (has(rules.risk)) return warn("restricted");
  if (has(rules.current)) return warn("offline");
  if (has(rules.otherAction)) return warn("review");
  if (
    !/\d/.test(raw) &&
    !f.methods.length &&
    !f.has("payment") &&
    !f.has("receipt")
  ) {
    const corrected = Object.entries(rules.corrected).filter(([, terms]) =>
      has(terms),
    );
    if (corrected.length === 1) return answer(corrected[0][0]);
    if (corrected.length > 1) return warn("review");
  }
  if (
    has(
      "do not|not yet|nahi|nhi|نہیں|نہ|cancelled|refunded|refund|reversal|منسوخ|واپس",
    )
  )
    return warn("review");
  const method =
    f.methods.length === 1 &&
    (f.methods[0] === "cash" || f.methods[0] === "bank")
      ? f.methods[0]
      : undefined;
  if (
    previous &&
    method &&
    /^(bank|cash|naqad|nakad|naqd|نقد|بینک|کیش|bank transfer|cash se|bank se)$/.test(
      s.trim(),
    )
  )
    return answer(previous, method);
  const result = figures(raw, lang);
  if (result) return result;
  if (!/\d/.test(raw) && has(rules.request))
    for (const [id, terms] of Object.entries(rules.reference))
      if (has(terms)) return answer(id);
  if (
    /\d/.test(raw) &&
    has("invoice|bill|انوائس|بل") &&
    has("credit|credit notes|credit note|credits|کریڈٹ|کریڈٹ نوٹ")
  )
    return warn("invalid");
  const customer = f.has("customer"),
    vendor = f.has("supplier"),
    received = f.has("receipt"),
    paid = f.has("payment");
  const specific = customer || vendor || f.bill || f.has("outstanding");
  const request = has(rules.request),
    sale = f.has("sale");
  if (f.has("tax"))
    return answer(has(rules.cardTerms.salesTax) ? "salesTax" : "tax");
  if ((f.bill || f.has("invoice")) && has(rules.register) && !paid && !received)
    return answer("invoice");
  if (has(rules.askBalance) && !/\d/.test(raw)) return answer("journal");
  if (
    has(rules.report) &&
    !has(rules.learn) &&
    !specific &&
    !paid &&
    !received &&
    !f.expense.length
  )
    return;
  if (f.has("profit"))
    return /\d/.test(raw)
      ? warn("invalid")
      : request
        ? answer("profit")
        : undefined;
  if (has(rules.cardTerms.bank) && !specific && !paid && !received)
    return answer("bank");
  if (f.has("advance") || f.possibleDeposit) return answer("advance");
  if (
    f.methods.length > 1 &&
    (specific || paid || received || sale || f.expense.length)
  )
    return warn("conflict");
  if (
    (customer && vendor) ||
    (received && vendor) ||
    has(rules.negative) ||
    f.has("exception") ||
    f.expense.length > 1
  )
    return warn("review");
  if (f.expense.length === 1) {
    if (received || sale || customer || f.has("credit")) return warn("review");
    return answer(
      ["fuel", "internet"].includes(f.expense[0]) ? "expenses" : f.expense[0],
    );
  }
  if (specific && (paid || received)) {
    if (
      (received && paid) ||
      has(rules.part) ||
      f.has("credit") ||
      f.has("wallet")
    )
      return warn("review");
    const side =
      vendor && paid
        ? "payment"
        : received ||
            (customer &&
              paid &&
              has(
                "customer paid|buyer paid|client paid|customer settled|customer ne|گاہک نے|خریدار نے",
              ))
          ? "receipt"
          : undefined;
    if (!side) return warn("ambiguous");
    if (!method) return { ...warn("method"), next: side };
    return answer(side, method);
  }
  if (sale && !specific && !received && !paid) return answer("sale");
  if (request) {
    for (const [id, aliases] of Object.entries(rules.cardTerms))
      if (has(aliases)) return answer(id);
  }
  if (
    /\d/.test(raw) &&
    has("debit|credit|invoice|margin|نقد|ڈیبٹ|کریڈٹ|انوائس")
  )
    return warn("invalid");
  if (paid || received) return warn("ambiguous");
}
export const label = message;
