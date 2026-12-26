"use client";
import { useEffect, useState, useRef } from "react";
import type { Options } from "@/components/JournalEditor";
import { getBusinessId, getToken } from "@/lib/api";
import { eligible, preference, type Preference } from "@/lib/device-preference";

export function ExpenseMemory({
  options,
  category,
  account,
  centre,
  apply,
}: {
  options: Options;
  category: string;
  account: string;
  centre: string;
  apply: (value: Preference) => void;
}) {
  const empty = { accountId: account, centreId: centre, note: "" };
  const [saved, setSaved] = useState<Preference | null>(null);
  const [form, setForm] = useState(empty);
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const current = useRef(0);
  const accounts = eligible(options);
  const currentLabel = accounts.find((a) => a.id === saved?.accountId)?.name;
  const dept = options.costCentres.find((c) => c.id === saved?.centreId)?.name;
  async function act(action: "read" | "save" | "apply" | "remove") {
    const actor = getToken(),
      stamp = ++current.current;
    const valid = () =>
      current.current === stamp &&
      getBusinessId() === options.businessId &&
      getToken() === actor;
    if (!valid()) return;
    if (
      action === "save" &&
      !confirm(
        "Approve this " +
          category +
          " rule on this browser for the selected company?",
      )
    )
      return;
    if (
      action === "remove" &&
      !confirm("Forget this local rule for this company?")
    )
      return;
    setPending(true);
    setStatus("");
    try {
      const value = await preference(
        options,
        category,
        action === "remove" ? null : action === "save" ? form : undefined,
      );
      if (!valid()) return;
      setSaved(value);
      setForm(value ?? empty);
      if (action === "apply") {
        if (!value || !saved || JSON.stringify(value) !== JSON.stringify(saved))
          return setStatus("The saved rule changed. Review it again.");
        if (
          confirm(
            "Replace the unsubmitted draft with this account and cost centre? This discards edits in the journal editor.",
          )
        ) {
          apply(value);
          setStatus(
            "Applied to the preview. Check both lines before submitting.",
          );
        }
      } else
        setStatus(
          action === "save"
            ? "Approved on this device."
            : action === "remove"
              ? "Local rule removed."
              : value
                ? ""
                : "No saved rule.",
        );
    } catch {
      if (valid()) {
        setSaved(null);
        setForm(empty);
        setStatus(
          "Rule unavailable. Check access and active accounts, or forget the rule.",
        );
      }
    } finally {
      if (valid()) setPending(false);
    }
  }
  useEffect(() => {
    void act("read");
    return () => {
      ++current.current;
    };
  }, [options.businessId, category]);
  const css = "mt-1 block w-full rounded-md border bg-white p-2 text-sm";
  return (
    <details className="mt-3 rounded-lg border bg-slate-50 p-3 text-sm">
      <summary className="cursor-pointer font-semibold text-emerald-900">
        Local rule for {category}
        {saved ? " · " + currentLabel : ""}
      </summary>
      <p className="my-2 text-xs text-slate-600">
        Only you can use this approved suggestion for this company in this
        browser. Clearing site data removes it. Always check the period and
        evidence.
      </p>
      {saved && (
        <div className="mb-3 rounded-md border border-emerald-200 bg-white p-3">
          <b>{currentLabel}</b> · {dept || "Keep the draft cost centre"}
          {saved.note && (
            <p className="my-1 break-words" dir="auto">
              {saved.note}
            </p>
          )}
          <button
            type="button"
            className="mt-2 font-semibold text-emerald-800 underline"
            disabled={pending}
            onClick={() => act("apply")}
          >
            Use saved rule in preview
          </button>
        </div>
      )}
      <fieldset disabled={pending} className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-2">
          <label>
            Expense account
            <select
              className={css}
              value={form.accountId}
              onChange={(e) => setForm({ ...form, accountId: e.target.value })}
            >
              <option value="">Select an expense</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} · {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Suggested cost centre
            <select
              className={css}
              value={form.centreId}
              onChange={(e) => setForm({ ...form, centreId: e.target.value })}
            >
              <option value="">Keep draft selection</option>
              {options.costCentres.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="block">
          Company policy note (optional)
          <input
            dir="auto"
            className={css}
            maxLength={200}
            placeholder="Use a short instruction without private details"
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
          />
        </label>
        <div className="flex flex-wrap gap-4">
          <button
            type="button"
            className="rounded-lg bg-emerald-800 px-3 py-2 font-semibold text-white disabled:opacity-50"
            disabled={!form.accountId}
            onClick={() => act("save")}
          >
            Approve local rule
          </button>
          <button
            type="button"
            className="font-medium text-red-800 underline"
            onClick={() => act("remove")}
          >
            Forget rule
          </button>
        </div>
      </fieldset>
      <div aria-live="polite" className="mt-2 text-xs">
        {pending ? "Checking access…" : status}
      </div>
    </details>
  );
}
