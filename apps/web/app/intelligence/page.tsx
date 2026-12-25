"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "@/components/AppShell";
import { ClientRequired } from "@/components/ClientRequired";
import { api, getBusinessId } from "@/lib/api";
import { defaultEndDate } from "@/lib/book-date";

const questions = {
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
  advances: string;
  configured: boolean;
};
type Closing = {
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
  run,
  month,
  id,
  topic,
}: {
  info: Advice;
  figures: PerformanceData;
  t: T;
  mode: FollowUp;
  run: (topic: Topic, rank?: boolean) => void;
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
      {info.available && (
        <div className="border-t pt-3 text-xs">
          {info.source === "model" ? (
            t(
              "Review priority selected by Claude. Figures are from the ledger.",
              "ترجیح کلاڈ نے منتخب کی۔ اعداد کھاتے سے ہیں۔",
            )
          ) : (
            <>
              {info.source === "fallback" && (
                <p>
                  {t(
                    "Local guidance retained. External ranking unavailable.",
                    "بیرونی سروس دستیاب نہیں۔ مقامی تجزیہ برقرار ہے۔",
                  )}
                </p>
              )}
              <p>
                {t(
                  "Optional paid request. Send trend directions and review categories only. No names, amounts or question text.",
                  "اختیاری ادائیگی۔ صرف رجحان اور جائزے کی اقسام بھیجیں۔ نام، رقم یا سوال نہیں۔",
                )}
              </p>
              <button
                className={link + " mt-2"}
                onClick={() => run(topic, true)}
              >
                {t(
                  "Ask Claude to prioritize this review",
                  "کلاڈ سے جائزے کی ترجیح پوچھیں",
                )}
              </button>
            </>
          )}
        </div>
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
  function reset() {
    inflight.current?.abort();
    setData(undefined);
    fail("");
    wait(false);
  }
  function askFollowUp() {
    const q = question.toLowerCase().trim();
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
  async function run(topic?: Topic, requestRanking = false) {
    reset();
    if (!topic) {
      fail(
        t(
          "Choose a question below about profit, income, expenses, reconciliation or closing.",
          "منافع، آمدنی، اخراجات، کھاتوں یا ماہانہ جائزے سے متعلق نیچے دیا گیا سوال منتخب کریں۔",
        ),
      );
      return;
    }
    if (!month || month > defaultEndDate().slice(0, 7) || month < "1901-02") {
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
          month,
          topic,
          ...(requestRanking ? { requestRanking } : {}),
        }),
        signal: controller.signal,
      });
      if (controller.signal.aborted || getBusinessId() !== id) return;
      if (
        response.businessId !== id ||
        response.topic !== topic ||
        response.dates.from.slice(0, 7) !== month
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
            urdu(!ur);
            ask("");
            fail("");
          }}
        >
          {ur ? "English" : "اردو"}
        </button>
      </header>
      <nav className="flex flex-wrap gap-3 text-sm">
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
                reset();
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
        <p className="mt-4 text-xs text-slate-500">
          {t(
            "Local analysis · Questions stay in your browser. Figures come from the selected company.",
            "مقامی تجزیہ · سوال آپ کے براؤزر میں رہتا ہے۔ اعداد منتخب کمپنی کے ہیں۔",
          )}
        </p>
      </section>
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
          {data.performance && data.advice && (
            <AdviceCard
              info={data.advice}
              figures={data.performance}
              t={t}
              mode={mode}
              run={run}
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
