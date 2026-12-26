"use client";
import { LocalReference } from "@/components/LocalReference";
import { interpret, label, type Finding, type Side } from "@/lib/accuracy";
import { scan } from "@/lib/local-accounting";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "@/components/AppShell";
import { ClientRequired } from "@/components/ClientRequired";
import { api, getBusinessId } from "@/lib/api";
import { defaultEndDate } from "@/lib/book-date";

import {
  Provider,
  Explain,
  lessonFor,
  LessonCard,
  type Lesson,
  type ProfileState,
  type Language,
} from "./guide";
const questions = {
  trend: ["Three-month summary", "تین ماہ کا خلاصہ"],
  liquidity: ["Cash flow projection", "نقدی کا تخمینہ"],
  profit: ["Why did profit change?", "منافع کیوں بدلا؟"],
  income: ["What changed in income?", "آمدنی میں کیا فرق آیا؟"],
  expenses: ["Which expenses changed?", "کون سے اخراجات بدلے؟"],
  controls: [
    "Do customer and vendor balances agree?",
    "کیا گاہکوں اور سپلائرز کے کھاتے ملتے ہیں؟",
  ],
  close: [
    "What needs review before month-end?",
    "مہینہ بند کرنے سے پہلے کیا دیکھنا ہے؟",
  ],
} as const;
type Topic = keyof typeof questions;
type Metric = "profit" | "income" | "expenses";
type Reading = {
  current: string;
  previous: string;
  change: string;
  percent: string | null;
};
type Driver = {
  name: string;
  code: string;
  kind: "income" | "expenses";
  impact: string;
  current: string;
  previous: string;
};
type PerformanceData = Record<Metric, Reading> & { drivers: Driver[] };
type Control = {
  kind: "customer" | "vendor";
  control: string;
  assigned: string;
  unassigned: string;
  unassignedCount: number;
  gap: string;
  issues: number;
  overdue: string;
  outstanding: string;
  late: { name: string; amount: string }[];
  advances: string;
  configured: boolean;
};
type Closing = {
  median: string | null;
  unusual: { day: string; amount: string; reference: string | null }[];
  missing: number;
  drafts: number;
  checked: number;
  more: boolean;
  duplicates: { day: string; amount: string; references: (string | null)[] }[];
};
type Details = {
  from: string;
  to: string;
  more: boolean;
  lines: {
    day: string;
    ref: string | null;
    description: string;
    debit: string;
    credit: string;
  }[];
};
type FollowUp = "margin" | "priority" | "movement" | "overview";
type Advice = {
  current: string | null;
  previous: string | null;
  points: string | null;
  focus: "costs" | "income" | "activity" | "margin";
  incomeCode: string | null;
  costCode: string | null;
  source: string;
  available: boolean;
};
function AdviceCard({
  info,
  figures,
  t,
  mode,
  month,
  id,
  topic,
}: {
  info: Advice;
  figures: PerformanceData;
  t: T;
  mode: FollowUp;
  month: string;
  id: string;
  topic: Topic;
}) {
  const [inspect, show] = useState(false);
  const account = figures.drivers.find(
    (h) =>
      h.code === (info.focus === "costs" ? info.costCode : info.incomeCode),
  );
  const top = figures.drivers.find(
    (h) => (topic === "profit" || h.kind === topic) && Number(h.impact) !== 0,
  );
  const detail = mode === "movement" ? top : account;
  const steps = {
    costs: t(
      "Review the largest expense movements. Compare supplier bills, recurring charges and posting dates with the prior period.",
      "بڑے اخراجات کے بل اور اندراج کی تاریخ پچھلے دور سے ملائیں۔",
    ),
    income: t(
      "Check the income ledger against invoices, returns and the month-end cut-off.",
      "آمدنی کے کھاتے کو فروخت، واپسی اور مہینے کی آخری تاریخ سے ملائیں۔",
    ),
    activity: t(
      "Confirm the selected month and check for unposted journals before interpreting this result.",
      "مہینہ اور نامکمل جرنل دیکھیں۔",
    ),
    margin: t(
      "Check whether costs rose faster than income. Review one-off costs and credits before changing prices.",
      "اخراجات اور آمدنی کی تبدیلی کا موازنہ کریں۔ قیمت بدلنے سے پہلے غیر معمولی اخراجات اور کریڈٹ دیکھیں۔",
    ),
  };
  return (
    <article className={panel + " space-y-3"}>
      <h3 className="font-bold">
        {mode === "movement"
          ? t("Largest change", "سب سے بڑی تبدیلی")
          : mode === "margin"
            ? t("Net profit margin", "خالص منافع کی شرح")
            : t("What to check next", "اگلا جائزہ")}
      </h3>
      <p>
        {t("Net profit as a share of income", "آمدنی میں خالص منافع کا حصہ")} ·{" "}
        <bdi dir="ltr">{info.current !== null ? info.current + "%" : "—"}</bdi>{" "}
        {t("vs prior", "پہلے")}{" "}
        <bdi dir="ltr">
          {info.previous !== null ? info.previous + "%" : "—"}
        </bdi>
        {info.points !== null ? (
          <span>
            {" "}
            ·{" "}
            <bdi dir="ltr">
              {sign(info.points)}
              {info.points}
            </bdi>{" "}
            {t("percentage points", "فیصد پوائنٹس")}
          </span>
        ) : (
          <span>
            {" "}
            · {t("A positive income base is required.", "مثبت آمدنی ضروری ہے۔")}
          </span>
        )}
      </p>
      {mode === "movement" && (
        <p>
          {top ? (
            <>
              <bdi>{top.name}</bdi> · {t("Profit effect", "منافع پر اثر")}{" "}
              <bdi dir="ltr">
                {sign(top.impact)}
                {fmt(top.impact)}
              </bdi>
            </>
          ) : (
            t("No account movements.", "کوئی تبدیلی نہیں۔")
          )}
        </p>
      )}
      <p>{steps[info.focus]}</p>
      {detail && (
        <button className={link} onClick={() => show(!inspect)}>
          {inspect
            ? t("Hide entries", "اندراجات چھپائیں")
            : t("Check supporting entries", "اندراجات دیکھیں")}{" "}
          · {detail.name}
        </button>
      )}
      {inspect && detail && (
        <EntryLines
          key={detail.code}
          head={detail}
          id={id}
          month={month}
          t={t}
        />
      )}
    </article>
  );
}

type Review = {
  advice?: Advice;
  businessId: string;
  currency: string;
  topic: Topic;
  dates: {
    from: string;
    to: string;
    previousFrom: string;
    previousTo: string;
    ongoing: boolean;
  };
  performance?: PerformanceData;
  controls?: Control[];
  trend?: {
    from: string;
    to: string;
    income: string;
    expenses: string;
    profit: string;
  }[];
  liquidity?: {
    heads: string[];
    opening: string;
    net: string;
    closing: string;
    scenario: string | null;
  };
  close?: Closing;
};
type T = (en: string, ur: string) => string;
const panel =
  "rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5";
const link =
  "font-semibold text-emerald-800 underline decoration-emerald-300 underline-offset-4 hover:text-emerald-600";
const field =
  "rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-emerald-600";
const labels = {
  profit: ["Net profit", "خالص منافع"],
  income: ["Income", "آمدنی"],
  expenses: ["Expenses", "اخراجات"],
} as const;
const metrics: Metric[] = ["income", "expenses", "profit"];
const fmt = (value: string) => {
  const [whole, fraction = ""] = value.split(".");
  return (
    whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "." + fraction.padEnd(2, "0")
  );
};
const sign = (n: string) => (Number(n) > 0 ? "+" : "");
function intent(value: string): Topic | undefined {
  const s = value.trim().toLowerCase();
  if (
    /\b(post|create|pay|approve|delete|send|export|reverse|change password|transfer|other company)\b/.test(
      s,
    )
  )
    return;
  if (
    /\b(close|closing|month[- ]?end|audit|duplicate[s]?|drafts?|documents?|evidence|receipts?|checklist|journal[s]?)\b|بند|دستاویز|مہینہ|رسید|جانچ/.test(
      s,
    )
  )
    return "close";
  if (
    /\b(bank|cash|gross profit|tax|margin|forecast|budget)\b|بینک|ٹیکس/.test(s)
  )
    return;
  if (
    /\b(reconcile|reconciliation|receivables?|payables?|customer[s]?|vendor[s]?|supplier[s]?|advances?|overdue)\b|گاہک|سپلائر|وصولی|کھاتے/.test(
      s,
    )
  )
    return "controls";
  if (
    /\b(profit|net loss|loss|munafa|nuksan|nuqsan|earnings)\b|منافع|نفع|نقصان/.test(
      s,
    )
  )
    return "profit";
  if (/\b(costs?|expenses?|spending|kharch[aey]*)\b|اخراجات|خرچ/.test(s))
    return "expenses";
  if (/\b(income|revenue|aamdani|amdani)\b|آمدنی/.test(s)) return "income";
}
const path = (id: string) =>
  "/intelligence/businesses/" + encodeURIComponent(id);
function journal(ref: string | null, t: T) {
  return ref && /^JE-\d{4}-\d{6}$/.test(ref) ? (
    <Link
      prefetch={false}
      className={link}
      href={"/journals/reference/" + encodeURIComponent(ref)}
    >
      {ref}
    </Link>
  ) : (
    <span>{ref || t("No reference", "حوالہ موجود نہیں")}</span>
  );
}
export default function IntelligencePage() {
  const { businessId, selectedBusiness, userId } = useWorkspace();
  return (
    <ClientRequired>
      <ReviewPanel
        key={userId + ":" + businessId}
        id={businessId}
        name={selectedBusiness?.name || ""}
      />
    </ClientRequired>
  );
}
function ReviewPanel({ id, name }: { id: string; name: string }) {
  const [ur, urdu] = useState(false),
    [month, setMonth] = useState(defaultEndDate().slice(0, 7)),
    [question, ask] = useState("");
  const [preferred, prefer] = useState<Language>();
  const [examples, showExamples] = useState(false);
  const [finding, showFinding] = useState<Finding>();
  const pending = useRef<{ side: Side; lang: Language }>();
  const [profile, setProfile] = useState<ProfileState>(),
    [lesson, teach] = useState<Lesson>(),
    [roman, setRoman] = useState(false);
  const language: Language = ur ? "ur" : roman ? "roman" : "en";
  const [context, remember] = useState<Topic>(),
    [mode, follow] = useState<FollowUp>("overview");
  const [data, setData] = useState<Review>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const inflight = useRef<AbortController | null>(null);
  const answer = useRef<HTMLElement>(null);
  useEffect(() => {
    if (data && window.innerWidth < 640)
      answer.current?.scrollIntoView({ block: "start" });
  }, [data]);
  const t: T = (a, b) => (ur ? b : a);
  useEffect(() => () => inflight.current?.abort(), []);
  function reset(preserveMethod = false) {
    if (!preserveMethod) pending.current = undefined;
    showFinding(undefined);
    inflight.current?.abort();
    setData(undefined);
    teach(undefined);
    fail("");
    wait(false);
  }
  function askFollowUp() {
    const q = question.toLowerCase().trim();
    const prior = pending.current;
    pending.current = undefined;
    if (profile?.businessId === id && id === getBusinessId()) {
      const local = interpret(
        q,
        preferred ?? (prior && q.length < 16 ? prior.lang : undefined),
        prior?.side,
      );
      if (local) {
        reset();
        remember(undefined);
        showFinding(local);
        if (local.next)
          pending.current = { side: local.next, lang: local.lang };
        return;
      }
    }
    follow("overview");
    if (preferred) {
      urdu(preferred === "ur");
      setRoman(preferred === "roman");
    } else if (/[\u0600-\u06ff]/.test(q)) {
      urdu(true);
      setRoman(false);
    } else if (
      scan(q).language === "roman" ||
      /\b(kaise|kyun|kyu|kitna|munafa|maal|kharcha|kahan|aamdani|pichlay|munaafa|kiraya|kharchay|kya|batao|hua|hai)\b/.test(
        q,
      )
    ) {
      urdu(false);
      setRoman(true);
    }
    if (
      /\b(delete|approve|transfer|export|send|reverse|post|other company|password)\b/.test(
        q,
      )
    )
      return run();
    if (/overdue|60 days|working capital|واجب الوصول|گردشی سرمایہ/.test(q))
      return run("controls");
    if (
      /three.month|3.month|quarter|summary|trend|teen mah|تین ماہ|خلاصہ/.test(q)
    )
      return run("trend");
    if (
      /cash flow|cash forecast|cash projection|liquidity|نقدی|کیش فلو/.test(q)
    )
      return run("liquidity");
    const help = lessonFor(q);
    if (help && (profile?.businessId !== id || getBusinessId() !== id)) {
      reset();
      fail(
        t(
          "Guidance requires access to this company. Check your permissions and try again.",
          "رہنمائی کے لیے اس کمپنی تک رسائی درکار ہے۔ اپنی اجازت چیک کریں۔",
        ),
      );
      return;
    }
    if (help) {
      reset();
      remember(undefined);
      teach(help);
      return;
    }
    if (/anomal|unusual|outlier|بے قاعد|غیر معمولی/.test(q))
      return run("close");
    if (
      (scan(q).has("profit") || /\bkamai\b/.test(q)) &&
      !scan(q).has("tax") &&
      !/gross|margin|مارجن/.test(q)
    )
      return run("profit");
    if (
      /^((and )?last month|previous month|pichla mahina|پچھلا مہینہ)[?.؟ ]*$/.test(
        q,
      ) &&
      context &&
      month > "1901-02"
    ) {
      const [y, m] = month.split("-").map(Number);
      const previous = new Date(Date.UTC(y, m - 2, 1))
        .toISOString()
        .slice(0, 7);
      setMonth(previous);
      return run(context, previous);
    }
    if (
      /\b(post|delete|approve|pay|transfer|send|export|bank|gross|tax|cash|forecast|budget)\b|بینک|ٹیکس/.test(
        q,
      )
    )
      return run();
    if (/\bmargin\b|شرح/.test(q)) {
      follow("margin");
      return run("profit");
    }
    if (/what next|what should|recommend|prioriti|اگلا|تجویز/.test(q)) {
      follow("priority");
      return run(context ?? "profit");
    }
    if (
      /largest|biggest|which account|top driver|why\??$|بڑی تبدیلی|کیوں\؟?$/.test(
        q,
      )
    ) {
      follow("movement");
      return run(intent(q) || context || "profit");
    }
    follow("overview");
    return run(q ? intent(q) : "profit");
  }
  async function run(topic?: Topic, period = month) {
    reset();
    if (!topic) {
      fail(
        t(
          "Try profit, cash flow, a three-month summary, overdue balances, unusual journals or how to record depreciation. Use the month selector for a different period.",
          "منافع، آمدنی، اخراجات، کھاتوں یا ماہانہ جائزے سے متعلق نیچے دیا گیا سوال منتخب کریں۔",
        ),
      );
      return;
    }
    if (
      !period ||
      period > defaultEndDate().slice(0, 7) ||
      period < "1901-02"
    ) {
      fail(
        t("Select a month through today.", "موجودہ یا پچھلا مہینہ منتخب کریں۔"),
      );
      return;
    }
    const controller = new AbortController();
    inflight.current = controller;
    wait(true);
    try {
      const response = await api<Review>(path(id) + "/review", {
        method: "POST",
        body: JSON.stringify({
          month: period,
          topic,
        }),
        signal: controller.signal,
      });
      if (controller.signal.aborted || getBusinessId() !== id) return;
      if (
        response.businessId !== id ||
        response.topic !== topic ||
        response.dates.from.slice(0, 7) !== period
      )
        throw Error("Confirm the company and period.");
      remember(topic);
      setData(response);
    } catch (e) {
      if (!controller.signal.aborted)
        fail(e instanceof Error ? e.message : "Review unavailable.");
    } finally {
      if (!controller.signal.aborted) wait(false);
    }
  }
  return (
    <main
      className="mx-auto min-w-0 max-w-6xl space-y-5 pb-12 text-sm text-slate-800"
      dir={ur ? "rtl" : "ltr"}
      lang={ur ? "ur" : "en"}
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-wide text-emerald-800">
            {name}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">
            {t("Financial Intelligence", "مالی تجزیہ")}
          </h1>
        </div>
        <button
          type="button"
          className={field + " font-semibold"}
          onClick={() => {
            prefer(!ur ? "ur" : undefined);
            pending.current = undefined;
            showFinding(undefined);
            urdu(!ur);
            setRoman(false);
            ask("");
            fail("");
          }}
        >
          {ur ? "English" : "اردو"}
        </button>
      </header>
      <nav className="flex flex-wrap gap-3 text-sm">
        <button
          type="button"
          aria-pressed={roman}
          className={link}
          onClick={() => {
            urdu(false);
            prefer(!roman ? "roman" : undefined);
            pending.current = undefined;
            showFinding(undefined);
            setRoman(!roman);
          }}
        >
          {roman ? "English guidance" : "Roman Urdu"}
        </button>
        <Link
          prefetch={false}
          className={link}
          href={"/bank-review?month=" + encodeURIComponent(month)}
        >
          {t("Bank reconciliation", "بینک مطابقت")}
        </Link>
        <Link
          prefetch={false}
          className={link}
          href={"/reports/workpapers?month=" + encodeURIComponent(month)}
        >
          {t("Monthly working papers", "ماہانہ ورکنگ پیپرز")}
        </Link>
      </nav>
      <section className={panel}>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void askFollowUp();
          }}
        >
          <label className="flex flex-col gap-2 font-semibold">
            {t("Reporting month", "مہینہ")}
            <input
              type="month"
              dir="ltr"
              required
              min="1901-02"
              max={defaultEndDate().slice(0, 7)}
              value={month}
              onChange={(e) => {
                reset();
                remember(undefined);
                follow("overview");
                ask("");
                setMonth(e.target.value);
              }}
              className={field}
            />
          </label>
          <label className="flex min-w-0 basis-64 flex-1 flex-col gap-2 font-semibold">
            {t("Ask about this company", "اس کمپنی کے بارے میں پوچھیں")}
            <input
              className={field + " font-normal"}
              value={question}
              maxLength={240}
              dir="auto"
              onChange={(e) => {
                ask(e.target.value);
                reset(true);
              }}
              placeholder={questions.profit[ur ? 1 : 0]}
            />
          </label>
          <button
            disabled={busy}
            className="rounded-lg bg-emerald-700 px-6 py-2.5 font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
          >
            {t("Review", "جائزہ لیں")}
          </button>
        </form>
        <div className="mt-4 flex flex-wrap gap-2">
          {(Object.keys(questions) as Topic[]).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={data?.topic === k}
              className={
                "rounded-full border px-3 py-2 text-start text-xs font-medium " +
                (data?.topic === k
                  ? "border-emerald-700 bg-emerald-700 text-white"
                  : "border-emerald-200 bg-emerald-50 text-emerald-900 hover:border-emerald-600")
              }
              onClick={() => {
                ask(questions[k][ur ? 1 : 0]);
                follow("overview");
                void run(k);
              }}
            >
              {questions[k][ur ? 1 : 0]}
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-3 text-xs">
          {[
            "How do I record depreciation?",
            "Which customers are overdue?",
            "Invoice register kahan hai?",
          ].map((text) => (
            <button
              className={link}
              key={text}
              type="button"
              onClick={() => {
                reset();
                ask(text);
              }}
            >
              {text}
            </button>
          ))}
        </div>
        {profile?.businessId === id && (
          <div className="mt-3">
            <button
              type="button"
              aria-expanded={examples}
              className="text-xs font-semibold text-teal-800 underline"
              onClick={() => showExamples(!examples)}
            >
              {t(
                "Try a calculation or a workflow question",
                "حساب یا طریقہ کار کی مثالیں",
              )}
            </button>
            {examples && (
              <div className="mt-2 flex flex-wrap gap-2">
                {{
                  en: [
                    "Invoice total 12500 receipts 5000 credits 350",
                    "Net sales 80000 net profit 18000",
                    "Explain a duplicate payment",
                    "Supplier bill paid",
                  ],
                  ur: [
                    "انوائس کی رقم ۱۲۵۰۰ وصولی ۵۰۰۰ کریڈٹ ۳۵۰",
                    "خالص فروخت ۸۰۰۰۰ خالص منافع ۱۸۰۰۰",
                    "دہری ادائیگی سمجھائیں",
                    "سپلائر کا بل ادا کیا",
                  ],
                  roman: [
                    "Invoice 12500 wasooli 5000 credit 350",
                    "Sales 80000 munafa 18000",
                    "Dobara payment kya hai?",
                    "Supplier ka bill ada kiya",
                  ],
                }[language].map((value) => (
                  <button
                    type="button"
                    key={value}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-xs"
                    onClick={() => {
                      reset();
                      ask(value);
                      showExamples(false);
                    }}
                  >
                    {value}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        <Provider id={id} onChange={setProfile} />
      </section>
      {profile?.businessId === id && finding && (
        <section
          data-result={finding.code}
          lang={finding.lang === "roman" ? "ur-Latn" : finding.lang}
          aria-live="polite"
          className="rounded-xl border border-teal-200 bg-teal-50 p-4 leading-7 text-teal-950"
        >
          <p
            dir="auto"
            className={finding.value ? "text-lg font-semibold" : "text-base"}
          >
            {finding.text}
          </p>
          {finding.source && (
            <p className="mt-1 text-xs text-teal-800" dir="auto">
              {finding.source}
            </p>
          )}
          {finding.code === "invoice" && (
            <Link
              className="mt-2 inline-block font-semibold underline"
              prefetch={false}
              href="/invoices"
            >
              {label("link", finding.lang)}
            </Link>
          )}
          {finding.voucher && (
            <p className="mt-2">
              <b>{finding.voucher}</b> · {label("doc", finding.lang)}{" "}
              {profile.partner && (
                <Link
                  className="font-semibold underline"
                  prefetch={false}
                  href={"/treasury-voucher?type=" + finding.voucher}
                >
                  {finding.voucher} ↗
                </Link>
              )}
            </p>
          )}
        </section>
      )}
      {profile && <LocalReference language={language} />}
      {lesson && (
        <>
          <LessonCard topic={lesson} language={language} />
          <Explain
            key={[lesson, language, profile?.mode].join()}
            config={profile}
            subject={lesson}
            language={language}
          />
        </>
      )}
      {busy && (
        <p role="status">
          {t("Checking the books…", "کھاتوں کا جائزہ جاری ہے…")}
        </p>
      )}
      {error && (
        <div role="alert" className="rounded-xl bg-amber-50 p-4 text-amber-950">
          {error}
        </div>
      )}
      {data && (
        <section
          ref={answer}
          aria-live="polite"
          className="scroll-mt-52 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold">
              {questions[data.topic][ur ? 1 : 0]}
            </h2>
            <div dir="ltr" className="text-xs font-medium text-slate-600">
              {data.currency} ·{" "}
              {data.controls
                ? t("As of", "تک") + " " + data.dates.to
                : data.dates.from + " – " + data.dates.to}
            </div>
          </div>
          <Summary data={data} language={language} />
          <Explain
            key={[
              data.topic,
              language,
              profile?.mode,
              mode,
              month,
              question,
            ].join()}
            config={profile}
            subject={
              mode === "margin" && data.performance
                ? "margin"
                : data.topic === "controls" && /overdue|60/.test(question)
                  ? "overdue"
                  : data.topic === "controls" && /working/i.test(question)
                    ? "working"
                    : data.topic === "close" &&
                        /anomal|unusual|outlier|audit/.test(question)
                      ? "audit"
                      : data.topic
            }
            language={language}
          />
          {data.performance && data.advice && (
            <AdviceCard
              info={data.advice}
              figures={data.performance}
              t={t}
              mode={mode}
              id={id}
              month={month}
              topic={data.topic}
            />
          )}
          {data.performance && (
            <div className="flex flex-wrap gap-3">
              {(
                [
                  [
                    "margin",
                    t("How did margin change?", "شرح میں کیا فرق آیا؟"),
                  ],
                  [
                    "movement",
                    t(
                      "Which account changed most?",
                      "کون سا کھاتہ زیادہ بدلا؟",
                    ),
                  ],
                  [
                    "priority",
                    t("What should I check next?", "اگلا جائزہ کیا ہو؟"),
                  ],
                ] as const
              ).map(([choice, prompt]) => (
                <button
                  className={link}
                  key={choice}
                  onClick={() => {
                    ask(prompt);
                    follow(choice);
                    void run(choice === "margin" ? "profit" : data.topic);
                  }}
                >
                  {prompt}
                </button>
              ))}
            </div>
          )}
          {data.performance && (
            <Performance
              data={data.performance}
              topic={data.topic as Metric}
              dates={data.dates}
              id={id}
              month={month}
              t={t}
            />
          )}
          {data.controls && <Controls rows={data.controls} t={t} />}
          {data.close && <ClosingReview data={data.close} t={t} />}
        </section>
      )}
    </main>
  );
}
function Performance({
  data,
  dates,
  topic,
  id,
  month,
  t,
}: {
  data: PerformanceData;
  dates: Review["dates"];
  topic: Metric;
  id: string;
  month: string;
  t: T;
}) {
  const [selected, pick] = useState<Driver>(),
    [expanded, expand] = useState(false);
  const rows = data.drivers.filter(
    (x) => topic === "profit" || x.kind === topic,
  );
  const top = rows.find((x) => Number(x.impact) !== 0),
    change = data[topic].change;
  const caption = (k: Metric) => t(labels[k][0], labels[k][1]);
  const visible = expanded ? rows : rows.slice(0, 8);
  return (
    <>
      <p className="text-slate-600">
        {dates.ongoing
          ? t("Month to date compared with", "رواں مہینے کا موازنہ")
          : t("Compared with", "موازنہ")}{" "}
        <bdi dir="ltr">
          {dates.previousFrom} – {dates.previousTo}
        </bdi>
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        {metrics.map((k) => {
          const m = data[k],
            good =
              k === "expenses" ? Number(m.change) < 0 : Number(m.change) > 0;
          return (
            <div
              key={k}
              className={
                panel + (k === topic ? " ring-2 ring-emerald-700" : "")
              }
            >
              <h3 className="font-semibold text-slate-600">{caption(k)}</h3>
              <bdi
                dir="ltr"
                className="my-1 block break-words text-xl font-bold tabular-nums"
              >
                {fmt(m.current)}
              </bdi>
              <div className="text-xs text-slate-600">
                {t("Prior", "پہلے")} <bdi dir="ltr">{fmt(m.previous)}</bdi>
              </div>
              <bdi
                dir="ltr"
                className={
                  "mt-2 block font-semibold " +
                  (Number(m.change) === 0
                    ? "text-slate-600"
                    : good
                      ? "text-emerald-800"
                      : "text-amber-800")
                }
              >
                {sign(m.change)}
                {fmt(m.change)}{" "}
                {m.percent !== null
                  ? " (" + sign(m.percent) + m.percent + "%)"
                  : ""}
              </bdi>
            </div>
          );
        })}
      </div>
      <div className="rounded-xl bg-slate-900 p-5 leading-7 text-white">
        <p className="font-semibold">
          {!rows.length ? (
            t(
              "No posted activity for this measure in either period.",
              "دونوں ادوار میں اس مد میں کوئی اندراج نہیں۔",
            )
          ) : Number(change) === 0 ? (
            t(
              caption(topic) + " was unchanged.",
              caption(topic) + " میں کوئی تبدیلی نہیں آئی۔",
            )
          ) : (
            <>
              {caption(topic)}{" "}
              {Number(change) > 0
                ? t("increased by", "میں اضافہ ہوا")
                : t("decreased by", "میں کمی ہوئی")}{" "}
              <bdi dir="ltr">{fmt(change.replace("-", ""))}</bdi>.
            </>
          )}
        </p>
        {topic === "profit" && rows.length > 0 && (
          <p>
            {t("Income effect", "آمدنی کا اثر")}{" "}
            <bdi dir="ltr">
              {sign(data.income.change)}
              {fmt(data.income.change)}
            </bdi>
            {" · "}
            {t("Expense effect", "اخراجات کا اثر")}{" "}
            <bdi dir="ltr">
              {Number(data.expenses.change) === 0
                ? ""
                : Number(data.expenses.change) > 0
                  ? "-"
                  : "+"}
              {fmt(data.expenses.change.replace("-", ""))}
            </bdi>
          </p>
        )}
        {top && (
          <p>
            {t("Largest movement", "سب سے بڑی تبدیلی")} · <bdi>{top.name}</bdi>{" "}
            {Number(top.impact) > 0
              ? t("increased profit by", "سے منافع بڑھا")
              : t("reduced profit by", "سے منافع کم ہوا")}{" "}
            <bdi dir="ltr">{fmt(top.impact.replace("-", ""))}</bdi>.
          </p>
        )}
        {data[topic].percent === null && (
          <p className="text-xs text-slate-300">
            {t(
              "Percentage omitted because the earlier value was zero or negative.",
              "پچھلی رقم صفر یا منفی ہونے کی وجہ سے شرح نہیں دکھائی گئی۔",
            )}
          </p>
        )}
      </div>
      {rows.length > 0 && (
        <section className={panel}>
          <h3 className="mb-2 font-bold">
            {t("Account movements", "کھاتوں کی تبدیلی")}
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-start tabular-nums">
              <thead>
                <tr className="text-xs text-slate-600">
                  {[
                    t("View entries", "اندراجات"),
                    t("Prior", "پہلے"),
                    t("Current", "موجودہ"),
                    t("Profit impact", "منافع پر اثر"),
                  ].map((s, i) => (
                    <th
                      className={i ? "py-3 text-end" : "py-3 text-start"}
                      key={s}
                    >
                      {s}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map((x) => (
                  <tr key={x.code} className="border-t border-slate-100">
                    <td className="py-3 pe-3">
                      <button
                        className={link + " text-start"}
                        onClick={() => pick(x)}
                      >
                        {x.code} · {x.name}
                      </button>
                    </td>
                    {[x.previous, x.current, x.impact].map((n, i) => (
                      <td key={i} className="ps-3 text-end">
                        <bdi dir="ltr">
                          {i === 2 ? sign(n) : ""}
                          {fmt(n)}
                        </bdi>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > 8 && (
            <button
              className={link + " mt-3"}
              onClick={() => expand(!expanded)}
            >
              {expanded
                ? t("Show less", "کم دکھائیں")
                : t("View all accounts", "تمام کھاتے")}
            </button>
          )}
          {selected && (
            <EntryLines
              key={selected.code}
              id={id}
              month={month}
              head={selected}
              t={t}
            />
          )}
        </section>
      )}
      <Link
        prefetch={false}
        className={link + " inline-block"}
        href="/financial-statements"
      >
        {t("Open financial statements", "مالی گوشوارے کھولیں")}
      </Link>
    </>
  );
}
function EntryLines({
  id,
  month,
  head,
  t,
}: {
  id: string;
  month: string;
  head: Driver;
  t: T;
}) {
  const [period, setPeriod] = useState<"current" | "previous">("current"),
    [result, show] = useState<Details>(),
    [error, fail] = useState("");
  useEffect(() => {
    const ctrl = new AbortController();
    api<{ businessId: string; evidence: Details }>(path(id) + "/evidence", {
      method: "POST",
      body: JSON.stringify({ month, period, code: head.code }),
      signal: ctrl.signal,
    })
      .then((r) => {
        if (
          !ctrl.signal.aborted &&
          r.businessId === id &&
          getBusinessId() === id
        )
          show(r.evidence);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) fail(e.message);
      });
    return () => ctrl.abort();
  }, [id, month, head.code, period]);
  return (
    <div className="mt-4 rounded-lg bg-slate-50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h4 className="font-bold">{head.name}</h4>
        <select
          aria-label="Entry period"
          className={field}
          value={period}
          onChange={(e) => {
            fail("");
            show(undefined);
            setPeriod(e.target.value as typeof period);
          }}
        >
          <option value="current">{t("Current month", "موجودہ مہینہ")}</option>
          <option value="previous">{t("Previous month", "پچھلا مہینہ")}</option>
        </select>
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : !result ? (
        <p role="status">{t("Loading entries…", "اندراجات…")}</p>
      ) : (
        <>
          <p className="my-2 text-xs">
            <bdi>
              {result.from} – {result.to}
            </bdi>{" "}
            ·{" "}
            {result.more
              ? t("Latest 50 lines only", "صرف آخری ۵۰ اندراجات")
              : result.lines.length + " " + t("posted lines", "اندراجات")}
          </p>
          {result.lines.map((l, i) => (
            <div
              key={i}
              className="flex flex-wrap justify-between gap-2 border-t py-3"
            >
              <div className="min-w-0 break-words">
                {l.day} · {journal(l.ref, t)}
                <p>{l.description}</p>
              </div>
              <div>
                <bdi dir="ltr">
                  {t("Dr", "ڈیبٹ")} {fmt(l.debit)} · {t("Cr", "کریڈٹ")}{" "}
                  {fmt(l.credit)}
                </bdi>
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
function Controls({ rows, t }: { rows: Control[]; t: T }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {rows.map((x) => {
        const customer = x.kind === "customer";
        const clean =
          x.configured && !x.issues && !x.unassignedCount && !Number(x.gap);
        return (
          <article key={x.kind} className={panel}>
            <h3 className="text-lg font-bold">
              {customer ? t("Customers", "گاہک") : t("Vendors", "سپلائرز")}
            </h3>
            <p
              className={
                "mt-2 font-semibold " +
                (clean ? "text-emerald-800" : "text-amber-800")
              }
            >
              {clean
                ? t("Balances agree", "کھاتے برابر ہیں")
                : t("Review required", "جائزہ ضروری ہے")}
            </p>
            <dl className="my-4">
              {[
                [t("Control account", "کنٹرول کھاتہ"), x.control],
                [t("Assigned to parties", "پارٹیوں کے کھاتے"), x.assigned],
                [
                  t("Unassigned", "غیر مختص") + " (" + x.unassignedCount + ")",
                  x.unassigned,
                ],
                [t("Unexplained difference", "نامعلوم فرق"), x.gap],
                [t("Overdue", "واجب الادا"), x.overdue],
                [t("Unallocated advances", "غیر مختص پیشگی رقم"), x.advances],
              ].map(([label, value]) => (
                <div
                  className="flex flex-wrap justify-between gap-2 border-b py-2"
                  key={label}
                >
                  <dt>{label}</dt>
                  <dd className="font-medium tabular-nums" dir="ltr">
                    {fmt(value)}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="mb-2 font-semibold">
              {t("Over 60 days past due", "ساٹھ دن سے زیادہ بقایا")}
            </p>
            {x.late.length ? (
              x.late.map((party, i) => (
                <p
                  key={i}
                  className="mb-2 flex flex-wrap justify-between gap-2"
                >
                  <span className="break-all">{party.name}</span>
                  <bdi>{fmt(party.amount)}</bdi>
                </p>
              ))
            ) : (
              <p className="mb-2">
                {t("No identified balances", "کوئی بقایا نہیں ملا")}
              </p>
            )}
            <p className="mb-3 text-xs">
              {t(
                "Based on recorded due dates or current payment terms. Unknown due dates are excluded.",
                "مقررہ تاریخ یا موجودہ شرائط کے مطابق۔ نامعلوم تاریخ شامل نہیں۔",
              )}
            </p>
            {x.issues > 0 && (
              <p className="mb-3 text-amber-800">
                {t("Subledger exceptions", "ذیلی کھاتے کے مسائل")} · {x.issues}
              </p>
            )}
            <Link
              className={link}
              prefetch={false}
              href={customer ? "/customers/subledger" : "/vendors/subledger"}
            >
              {t("Inspect subledger", "ذیلی کھاتہ دیکھیں")}
            </Link>
          </article>
        );
      })}
    </div>
  );
}
function ClosingReview({ data, t }: { data: Closing; t: T }) {
  const checks = [
    {
      name: t(
        "Posted expenses and purchases without documents",
        "بغیر دستاویز خرچے اور خریداری",
      ),
      n: data.missing,
      path: "/documents?missing=true",
    },
    {
      name: t("Draft journals", "نامکمل جرنل"),
      n: data.drafts,
      path: "/journals",
    },
    {
      name: t("Possible duplicate groups", "ممکنہ دہرائے گئے اندراجات"),
      n: data.duplicates.length,
      path: "/journals",
    },
  ];
  return (
    <article className={panel}>
      <h3 className="mb-3 text-lg font-semibold">
        {t("Review checklist", "جائزے کی فہرست")}
      </h3>
      {checks.map((x) => (
        <div
          key={x.path + x.name}
          className="flex items-center justify-between gap-3 border-t py-3"
        >
          <Link prefetch={false} className={link} href={x.path}>
            {x.name}
          </Link>
          <strong
            className={
              "rounded-md px-3 py-1 " +
              (x.n
                ? "bg-amber-50 text-amber-900"
                : "bg-emerald-50 text-emerald-900")
            }
          >
            {x.n}
          </strong>
        </div>
      ))}
      <p className="my-3 text-slate-600">
        {t("Posted manual journals checked", "جانچے گئے دستی جرنل")} ·{" "}
        {data.checked}.{" "}
        {t(
          "Matches share a date, accounts, amounts, parties and cost centres. Confirm each one before taking action.",
          "تاریخ، کھاتے، رقم، پارٹیاں اور لاگت کے مراکز یکساں ہیں۔ کارروائی سے پہلے تصدیق کریں۔",
        )}
      </p>
      {data.more && (
        <p className="font-semibold text-amber-800">
          {t(
            "Only the latest 300 manual journals were checked. Review the remaining entries in the register.",
            "صرف تازہ ترین ۳۰۰ دستی جرنل جانچے گئے ہیں۔ بقیہ رجسٹر میں دیکھیں۔",
          )}
        </p>
      )}
      <div className="my-4 rounded-lg bg-slate-50 p-3">
        <h4 className="font-bold">
          {t("Unusually large journals", "غیر معمولی بڑی رقوم")} ·{" "}
          {data.unusual.length}
        </h4>
        <p className="my-2">
          {data.median && Number(data.median) > 0
            ? t(
                "At least three times the median debit total of checked journals",
                "جانچے گئے جرنل کی درمیانی رقم سے کم از کم تین گنا",
              ) +
              " · " +
              fmt(data.median)
            : t(
                "Requires five posted manual journals and a positive median.",
                "کم از کم پانچ پوسٹ کیے گئے جرنل اور مثبت درمیانی رقم درکار ہے۔",
              )}
        </p>
        {data.unusual.map((e, i) => (
          <div key={i} className="flex flex-wrap gap-3 border-t py-2">
            <bdi>{e.day}</bdi>
            <bdi>{fmt(e.amount)}</bdi>
            {journal(e.reference, t)}
          </div>
        ))}
      </div>
      {data.duplicates.map((g, i) => (
        <div
          key={i}
          className="mt-2 flex flex-wrap gap-3 rounded-lg bg-amber-50 p-3"
        >
          <bdi>
            {g.day} · {fmt(g.amount)}
          </bdi>
          {g.references.map((r, k) => (
            <span key={k}>{journal(r, t)}</span>
          ))}
        </div>
      ))}
      <p className="mt-5 text-xs text-slate-600">
        {t(
          "This checklist does not certify the accounts or close the period.",
          "اس فہرست سے کھاتوں کی تصدیق یا مہینے کی بندش نہیں ہوتی۔",
        )}
      </p>
    </article>
  );
}

function Summary({ data: d, language }: { data: Review; language: Language }) {
  const tr = (en: string, ur: string, roman: string) =>
    language === "roman" ? roman : language === "ur" ? ur : en;
  const flow = d.liquidity;
  if (flow)
    return (
      <section className={panel}>
        <h3 className="mb-3 font-semibold">
          {tr("Cash and bank balances", "نقدی اور بینک", "Cash aur bank")}
        </h3>
        {flow.heads.length ? (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {[
                [tr("Opening", "ابتدائی رقم", "Shuru"), flow.opening],
                [tr("Net movement", "خالص تبدیلی", "Tabdeeli"), flow.net],
                [tr("Closing", "اختتامی رقم", "Aakhir"), flow.closing],
                [
                  tr(
                    "Next month scenario",
                    "اگلے ماہ کا تخمینہ",
                    "Aglay mahine ka andaza",
                  ),
                  flow.scenario,
                ],
              ].map(([name, val]) => (
                <div key={name} className="rounded-lg bg-slate-50 p-3">
                  {name}
                  <strong dir="ltr" className="mt-1 block break-all text-lg">
                    {val ? fmt(val) : "—"}
                  </strong>
                </div>
              ))}
            </div>
            <p className="my-3">
              {d.dates.ongoing
                ? tr(
                    "Select a completed month to project cash.",
                    "مکمل مہینہ منتخب کریں۔",
                    "Pura mahina select karein.",
                  )
                : tr(
                    "Assumes the same net movement next month. Check upcoming collections, payments and one-off items separately.",
                    "یہ تخمینہ اسی تبدیلی کی بنیاد پر ہے۔ آئندہ ادائیگیاں اور وصولیاں الگ دیکھیں۔",
                    "Aglay mahine bhi yehi tabdeeli farz ki hai. Receipts aur payments alag check karein.",
                  )}
            </p>
            <p className="text-xs text-slate-600">
              {tr("Included accounts", "شامل کھاتے", "Shamil khatay")} ·{" "}
              {flow.heads.join(", ")}
            </p>
          </>
        ) : (
          tr(
            "No cash accounts identified.",
            "نقدی کا کھاتہ نہیں ملا۔",
            "Cash account nahin mila.",
          )
        )}
      </section>
    );
  if (d.trend)
    return (
      <article className={panel}>
        <div className="overflow-auto">
          <table className="w-full text-start tabular-nums">
            <thead>
              <tr>
                {[
                  tr("Period", "مدت", "Muddat"),
                  tr("Income", "آمدنی", "Aamdani"),
                  tr("Expenses", "اخراجات", "Kharchay"),
                  tr("Net profit", "منافع", "Munafa"),
                ].map((x) => (
                  <th key={x} className="p-2 text-start">
                    {x}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.trend.map((r) => (
                <tr key={r.from} className="border-t">
                  <td className="whitespace-nowrap p-2">
                    <bdi>
                      {r.from} – {r.to}
                    </bdi>
                  </td>
                  {metrics.map((k) => (
                    <td key={k} className="p-2">
                      <bdi>{fmt(r[k])}</bdi>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {d.dates.ongoing && (
          <p className="mt-2 font-semibold text-amber-900">
            {tr(
              "Current month is incomplete. Prior months are complete.",
              "موجودہ مہینہ ابھی مکمل نہیں ہوا۔",
              "Abhi mahina mukammal nahin hua.",
            )}
          </p>
        )}
      </article>
    );
  if (d.controls) {
    const [a, b] = d.controls;
    return (
      <article className={panel}>
        <h3 className="font-semibold">
          {tr(
            "Working capital review",
            "گردشی سرمایہ",
            "Working capital ka jaiza",
          )}
        </h3>
        <p className="my-2">
          {tr("Open receivables", "قابل وصول", "Wasool karna hai")} ·{" "}
          {fmt(a.outstanding)}　
          {tr("Open payables", "قابل ادائیگی", "Ada karna hai")} ·{" "}
          {fmt(b.outstanding)}
        </p>
        <p>
          {tr(
            "Follow up on ageing before scheduling supplier payments. Check advances and unmatched balances separately.",
            "سپلائرز کو ادائیگی سے پہلے واجبات کی وصولی، پیشگی رقوم اور غیر مختص رقم دیکھیں۔",
            "Supplier ko payment se pehle overdue recovery, advance aur unmatched balances check karein.",
          )}
        </p>
      </article>
    );
  }
  if (d.performance) {
    const p = d.performance;
    const driver = p.drivers.find(
      (x) =>
        Number(x.impact) !== 0 && (d.topic === "profit" || x.kind === d.topic),
    );
    return (
      <p className="rounded-xl bg-emerald-950 p-4 text-base leading-7 text-white">
        {tr("Change in profit", "منافع میں تبدیلی", "Munafay mein tabdeeli")}{" "}
        <bdi>
          {sign(p.profit.change)}
          {fmt(p.profit.change)}
        </bdi>{" "}
        · {tr("Income change", "آمدنی میں تبدیلی", "Aamdani mein farq")}{" "}
        <bdi>
          {sign(p.income.change)}
          {fmt(p.income.change)}
        </bdi>{" "}
        · {tr("Expense change", "اخراجات میں تبدیلی", "Kharchon mein farq")}{" "}
        <bdi>
          {sign(p.expenses.change)}
          {fmt(p.expenses.change)}
        </bdi>
        {driver && (
          <span className="mt-2 block border-t border-emerald-700 pt-2 text-sm">
            {tr(
              "Largest effect on profit",
              "منافع پر سب سے بڑا اثر",
              "Munafay par sab se bara asar",
            )}{" "}
            · <bdi>{driver.name}</bdi>{" "}
            <bdi dir="ltr">
              {sign(driver.impact)}
              {fmt(driver.impact)}
            </bdi>
          </span>
        )}
      </p>
    );
  }
  return d.close && language === "roman" ? (
    <p>
      Missing documents, drafts aur mumkin duplicate entries ko month-end se
      pehle check karein.
    </p>
  ) : null;
}
