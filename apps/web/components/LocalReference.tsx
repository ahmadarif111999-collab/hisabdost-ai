"use client";
import { useState } from "react";
import {
  calculate,
  numberTools,
  lookup,
  scan,
  type Language,
} from "@/lib/local-accounting";

const titles = {
  invoice: "Invoice balance",
  margin: "Net margin",
  balance: "Journal check",
  cash: "Closing cash",
};
export function LocalReference({ language = "en" }: { language?: Language }) {
  const [query, change] = useState("");
  const [mode, setMode] = useState<Language | "auto">("auto");
  const [tool, select] = useState<keyof typeof titles>("invoice");
  const [values, set] = useState<string[]>([]),
    [result, show] = useState("");
  const matches = lookup(query);
  const lang =
    mode === "auto" ? (query ? scan(query).language : language) : mode;
  const field =
    "rounded-lg border border-slate-300 bg-white p-2 text-sm text-slate-900 w-full";
  return (
    <details className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
      <summary className="cursor-pointer font-semibold text-emerald-900">
        Accounting library &amp; calculators
      </summary>
      <p className="mt-2 text-xs text-slate-600">
        Search on this device in English, اردو or Roman Urdu. The checks below
        stay separate from the ledger.
      </p>
      <div className="mt-4 grid items-start gap-5 lg:grid-cols-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex-1 min-w-40">
              Search topics
              <input
                type="search"
                dir="auto"
                maxLength={240}
                value={query}
                placeholder="Try wasooli, rent or بجلی"
                className={field}
                onChange={(e) => change(e.target.value)}
              />
            </label>
            <label>
              Read in
              <select
                value={mode}
                className={field}
                onChange={(e) => setMode(e.target.value as typeof mode)}
              >
                <option value="auto">Auto</option>
                <option value="en">English</option>
                <option value="ur">اردو</option>
                <option value="roman">Roman Urdu</option>
              </select>
            </label>
          </div>
          <div className="my-3 flex flex-wrap gap-2">
            {[
              "Invoice register",
              "Supplier payment",
              "WHT",
              "Journal",
              "Inventory",
            ].map((t) => (
              <button
                type="button"
                className="rounded-full border px-3 py-1 text-xs text-emerald-900"
                key={t}
                onClick={() => change(t)}
              >
                {t}
              </button>
            ))}
          </div>
          <div
            className="max-h-80 overflow-y-auto"
            aria-label="Reference matches"
          >
            {!matches.length && (
              <p>No topic found. Try “depreciation”, “munafa” or “وصولی”.</p>
            )}
            {matches.map((c, i) => (
              <details
                className="border-t py-2"
                key={c.id + query}
                open={!!query && i === 0}
              >
                <summary className="cursor-pointer font-medium">
                  {c.title}
                </summary>
                <p
                  dir="auto"
                  lang={
                    lang === "ur" ? "ur" : lang === "roman" ? "ur-Latn" : "en"
                  }
                  className="my-2 leading-7"
                >
                  {c[lang]}
                </p>
                {c.href ? (
                  <a
                    className="text-xs text-emerald-900 underline"
                    href={c.href}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    {c.source} · online source
                  </a>
                ) : (
                  <small className="text-slate-500">{c.source}</small>
                )}
              </details>
            ))}
          </div>
        </div>
        <div className="rounded-lg bg-slate-50 p-4">
          <label className="font-semibold">
            Check figures
            <select
              className={field + " mt-1"}
              value={tool}
              onChange={(e) => {
                select(e.target.value as typeof tool);
                set([]);
                show("");
              }}
            >
              {(Object.keys(titles) as Array<keyof typeof titles>).map((k) => (
                <option key={k} value={k}>
                  {titles[k]}
                </option>
              ))}
            </select>
          </label>
          {numberTools[tool].map((label, i) => (
            <label className="mt-3 block" key={label}>
              {label}
              <input
                type="text"
                maxLength={24}
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                className={field + " mt-1"}
                value={values[i] ?? ""}
                onChange={(e) => {
                  const a = values.slice();
                  a[i] = e.target.value;
                  set(a);
                  show("");
                }}
              />
            </label>
          ))}
          <button
            type="button"
            className="mt-4 rounded-lg bg-emerald-800 px-4 py-2 font-semibold text-white"
            onClick={() => {
              try {
                show(
                  calculate(
                    tool,
                    numberTools[tool].map((_, i) => values[i] ?? ""),
                  ),
                );
              } catch (e) {
                show(e instanceof Error ? e.message : "Check the amounts.");
              }
            }}
          >
            Calculate
          </button>
          <p className="mt-2 font-semibold" aria-live="polite">
            {result}
          </p>
        </div>
      </div>
    </details>
  );
}
