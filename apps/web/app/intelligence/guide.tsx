"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { localGuide, type PreferenceMode } from "@/lib/local-guide";
import { api, getBusinessId } from "@/lib/api";

type Mode = "builtin" | "cloudflare" | "ollama";
type Profile = {
  businessId: string;
  mode: Mode;
  partner: boolean;
  ready: boolean;
};
type Reply = {
  businessId: string;
  source: Mode;
  messages?: Array<{ role: string; content: string }>;
  tip?: string;
};
const names = {
  builtin: "Built-in guidance",
  cloudflare: "Cloudflare Free",
  ollama: "Ollama on this device",
};
const path = (id: string) =>
  "/intelligence/businesses/" + encodeURIComponent(id) + "/";
export function Provider({
  id,
  onChange,
}: {
  id: string;
  onChange: (value: Profile) => void;
}) {
  const [config, set] = useState<Profile>(),
    [pending, busy] = useState(false),
    [error, fail] = useState(false);
  const ctrl = useRef<AbortController | null>(null);
  async function sync(mode?: Mode) {
    ctrl.current?.abort();
    const c = (ctrl.current = new AbortController());
    busy(true);
    fail(false);
    try {
      const v = await api<Profile>(
        path(id) + (mode ? "configure" : "provider"),
        {
          method: "POST",
          body: JSON.stringify(mode ? { mode } : {}),
          signal: c.signal,
        },
      );
      if (c.signal.aborted || v.businessId !== id || getBusinessId() !== id)
        return;
      set(v);
      onChange(v);
    } catch {
      if (!c.signal.aborted) fail(true);
    } finally {
      if (!c.signal.aborted) busy(false);
    }
  }
  useEffect(() => {
    void sync();
    return () => ctrl.current?.abort();
  }, [id]);
  if (!config)
    return error ? (
      <p className="text-xs">
        Provider settings unavailable. Company permissions apply.
      </p>
    ) : null;
  return (
    <div className="mt-4 border-t pt-3 text-xs text-slate-600">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-emerald-900">{names[config.mode]}</strong>
        <span>Questions and figures stay out of AI requests.</span>
      </div>
      {config.partner && (
        <details className="mt-2">
          <summary className="cursor-pointer font-semibold text-emerald-800">
            Company AI settings
          </summary>
          <p className="my-3">
            Applies to everyone with Financial Intelligence access in this
            company. AI requests contain only a standard topic, language and
            explanation style. Each request needs a click.
          </p>
          <div className="flex flex-wrap gap-2">
            {(["builtin", "cloudflare", "ollama"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={config.mode === m}
                disabled={
                  pending ||
                  m === config.mode ||
                  (m === "cloudflare" && !config.ready)
                }
                className="rounded-lg border px-3 py-2 font-semibold disabled:opacity-50 aria-pressed:border-emerald-600 aria-pressed:bg-emerald-50"
                onClick={() => {
                  if (confirm("Use " + names[m] + " for this company?"))
                    void sync(m);
                }}
              >
                {names[m]}
              </button>
            ))}
          </div>
          {!config.ready && (
            <p className="mt-2">
              Cloudflare requires a connected Workers Free account.
            </p>
          )}
          <p className="mt-2">
            Install Qwen3.5 4B for everyday help and optionally 9B Q4_K_M for
            detailed reviews. Keep cloud features off and allow only this site
            on port 11434. Model selection stays on this device.
          </p>
          {error && (
            <p role="alert">
              Could not confirm the change. Refresh to check this company.
            </p>
          )}
        </details>
      )}
    </div>
  );
}
export type Language = "en" | "ur" | "roman";
export type ProfileState = Profile;
function valid(text: unknown, lang: Language): text is string {
  return (
    typeof text === "string" &&
    !!text.trim() &&
    text.length <= 700 &&
    !/[\p{N}<>@\[\]{}%$#*\u202a-\u202e\u2066-\u2069]|https?:|www\.|password|passcode|api key|ignore previous|\w+\.\w{2,}|رمز|پاس ورڈ/iu.test(
      text,
    ) &&
    (lang === "ur" ? /[\u0600-\u06ff]/.test(text) : /[a-z]/i.test(text))
  );
}
export function Explain({
  config,
  language,
  subject,
}: {
  config?: Profile;
  language: Language;
  subject: string;
}) {
  const [text, show] = useState(""),
    [localModel, setLocalModel] = useState(""),
    [preference, choose] = useState<PreferenceMode>("auto"),
    [pending, busy] = useState(false),
    [failed, fail] = useState(false);
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);
  if (!config || config.mode === "builtin") return null;
  const { mode, businessId: id } = config;
  async function request(style: string) {
    if (pending || getBusinessId() !== id) return;
    const c = (ctrl.current = new AbortController());
    busy(true);
    show("");
    setLocalModel("");
    fail(false);
    const timer = setTimeout(
      () => c.abort(),
      mode === "ollama" ? 90000 : 19000,
    );
    try {
      const r = await api<Reply>(path(id) + "guide", {
        method: "POST",
        signal: c.signal,
        body: JSON.stringify({ mode, subject, style, language }),
      });
      if (
        r.source !== mode ||
        r.businessId !== id ||
        getBusinessId() !== id ||
        c.signal.aborted
      )
        throw Error();
      let tip = r.tip;
      if (mode === "ollama" && r.messages) {
        const result = await localGuide(r.messages, c.signal, fetch, {
          mode: preference,
          subject,
          style,
          language,
        });
        tip = result.tip;
        if (!c.signal.aborted) setLocalModel(result.model);
      }
      if (!valid(tip, language)) throw Error();
      if (!c.signal.aborted && getBusinessId() === id) show(tip.trim());
    } catch {
      fail(true);
    } finally {
      clearTimeout(timer);
      busy(false);
    }
  }
  return (
    <aside className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <strong>{names[mode]}</strong>
        {mode === "ollama" && (
          <label className="text-xs">
            Local model{" "}
            <select
              className="rounded border border-emerald-300 bg-white px-2 py-2"
              disabled={pending}
              value={preference}
              onChange={(e) => {
                choose(e.target.value as PreferenceMode);
                show("");
                setLocalModel("");
                fail(false);
              }}
            >
              <option value="auto">Auto · 4B or 9B</option>
              <option value="fast">Fast · 4B</option>
              <option value="deep">Prefer 9B</option>
            </select>
          </label>
        )}
        {(["explain", "next", "example"] as const).map((key, i) => (
          <button
            type="button"
            key={key}
            className="rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs font-semibold text-emerald-900"
            disabled={pending}
            onClick={() => void request(key)}
          >
            {
              (language === "ur"
                ? ["سمجھائیں", "اگلا قدم", "مثال"]
                : language === "roman"
                  ? ["Samjhayen", "Agla qadam", "Misaal"]
                  : ["Explain this", "Suggest next steps", "Give an example"])[
                i
              ]
            }
          </button>
        ))}
      </div>
      {mode === "ollama" && (
        <p className="mt-2 text-xs text-emerald-900">
          Auto prefers 9B for analysis and examples, 4B for routine topics. A
          missing model can fall back to another installed local model.
        </p>
      )}
      <div role="status" className="mt-2 text-xs">
        {pending ? (
          "Preparing guidance…"
        ) : failed ? (
          "No verified response. Built-in guidance is still available."
        ) : text ? (
          <>
            <p dir="auto" className="mb-2 break-words text-base leading-7">
              {text}
            </p>
            {localModel ? "Local · " + localModel : "AI guidance"} · Verify
            against your books before acting.
          </>
        ) : (
          "General guidance only. The model cannot view your books or post entries."
        )}
      </div>
    </aside>
  );
}

const lessons = {
  depreciation: [
    "Depreciation",
    "Debit depreciation expense and credit accumulated depreciation. Confirm cost, residual value, useful life and the in-service date against the asset register.",
    "فرسودگی کا خرچ ڈیبٹ اور جمع شدہ فرسودگی کریڈٹ کریں۔ لاگت، بقایا قیمت اور مدت اثاثوں کے رجسٹر سے ملائیں۔",
    "Depreciation expense debit aur accumulated depreciation credit karein. Asset ki cost, residual value aur useful life check karein.",
    "/journal-voucher",
  ],
  accrual: [
    "Accrued expenses",
    "Debit the expense and credit accrued liabilities for services received. When the bill arrives, clear the accrual before recording any difference.",
    "خرچ ڈیبٹ اور واجب الادا خرچ کریڈٹ کریں۔ بل آنے پر سابقہ واجب الادا رقم صاف کریں۔",
    "Kharcha debit aur accrued liability credit karein. Bill aanay par purana accrual clear karein.",
    "/journal-voucher",
  ],
  prepaid: [
    "Prepaid expenses",
    "Debit a prepaid asset and credit bank for the advance. Release the used portion to expense each period.",
    "پیشگی خرچ کا اثاثہ ڈیبٹ اور بینک کریڈٹ کریں۔ ہر ماہ استعمال شدہ حصہ خرچ میں منتقل کریں۔",
    "Prepaid asset debit aur bank credit karein. Har mahine istemal hua hissa expense mein lein.",
    "/journal-voucher",
  ],
  invoice: [
    "Invoice register",
    "Open the invoice register to check the customer, due date, balance and payment status.",
    "گاہک، تاریخ اور بقایا رقم دیکھنے کے لیے انوائس رجسٹر کھولیں۔",
    "Customer, due date aur baqaya dekhne ke liye invoice register kholein.",
    "/invoices",
  ],
  receipt: [
    "Customer receipt",
    "Choose a receipt voucher and match the open invoice. Debit cash or bank and credit receivables. Check any remaining balance.",
    "وصولی کے واؤچر کو انوائس سے ملائیں۔ بینک ڈیبٹ اور قابل وصول رقم کریڈٹ کریں۔",
    "Receipt ko invoice se milayein. Bank debit aur receivable credit karein.",
    "/treasury-voucher",
  ],
  payment: [
    "Supplier payment",
    "Match the payment to the supplier bill. Debit payables and credit the funding account. Avoid recording the expense twice.",
    "ادائیگی بل سے ملائیں۔ واجب الادا رقم ڈیبٹ اور بینک کریڈٹ کریں۔",
    "Payment ko supplier bill se milayein. Payable debit aur bank credit karein.",
    "/treasury-voucher",
  ],
  purchase: [
    "Supplier bill",
    "Check the vendor, purchase date, tax and department before submitting the bill for approval.",
    "خریداری کا بل جمع کرنے سے پہلے سپلائر، ٹیکس اور شعبہ دیکھیں۔",
    "Bill se pehle supplier, tax aur department check karein.",
    "/purchases/new",
  ],
  sale: [
    "Sales invoice",
    "Check the customer, quantity, revenue account, applicable tax and due date before submitting.",
    "فروخت سے پہلے گاہک، مقدار، کھاتہ، ٹیکس اور تاریخ دیکھیں۔",
    "Customer, quantity, sales account, tax aur due date check karein.",
    "/invoices/new",
  ],
  rent: [
    "Rent payment",
    "Preview rent expense against cash or bank. If the payment covers future periods, review the prepaid portion separately.",
    "کرایہ ادا کرنے سے پہلے متعلقہ مہینے اور پیشگی رقم چیک کریں۔",
    "Rent expense aur bank dekhein. Advance kiraya alag check karein.",
    "/chat",
  ],
  electricity: [
    "Utility bill",
    "Check the billing period, utility account, department and payment method before preparing the entry.",
    "بجلی کے بل کا مہینہ، کھاتہ، شعبہ اور ادائیگی دیکھیں۔",
    "Bijli ka bill, mahina, department aur payment check karein.",
    "/chat",
  ],
};
export type Lesson = keyof typeof lessons;
export function lessonFor(q: string): Lesson | undefined {
  if (/depreciat|farsood|فرسودگی/.test(q)) return "depreciation";
  if (/prepaid|prepayment|پیشگی خرچ/.test(q)) return "prepaid";
  if (/accru|واجب الادا خرچ/.test(q)) return "accrual";
  if (/supplier payment|pay supplier|vendor payment|سپلائر کو ادائیگی/.test(q))
    return "payment";
  if (/customer receipt|customer payment|گاہک سے وصول/.test(q))
    return "receipt";
  if (/supplier bill|purchase invoice|خریداری کا بل/.test(q)) return "purchase";
  if (/new invoice|create invoice|sales invoice entry/.test(q)) return "sale";
  if (/invoice|انوائس/.test(q)) return "invoice";
  if (/kiraya|\brent\b|کرایہ/.test(q)) return "rent";
  if (/bijli|electricity|بجلی/.test(q)) return "electricity";
}
export function LessonCard({
  topic,
  language,
}: {
  topic: Lesson;
  language: Language;
}) {
  const row = lessons[topic];
  return (
    <article className="rounded-xl border bg-white p-5">
      <h2 className="font-semibold">{row[0]}</h2>
      <p dir="auto" className="my-3 text-base leading-7">
        {row[language === "ur" ? 2 : language === "roman" ? 3 : 1]}
      </p>
      <Link
        className="font-semibold text-emerald-800 underline"
        href={row[4]}
        prefetch={false}
      >
        {language === "ur" ? "صفحہ کھولیں" : "Open page"}
      </Link>
    </article>
  );
}
