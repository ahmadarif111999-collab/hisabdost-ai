"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { useWorkspace } from "./AppShell";
import { Card, Button } from "./Card";
import { api, getBusinessId } from "@/lib/api";

type Summary = {
  businessId: string;
  referenceNo: string;
  currency: string;
  sale: boolean;
  party: string;
  paid: boolean;
  day: string;
  total: string;
  outstanding: string;
  available: string;
  history: {
    date: string;
    reference: string;
    journal: string;
    description: string;
    amount: string;
  }[];
};
type Preview = Summary & {
  preview: string;
  kind: string;
  reason: string;
  amount: string;
  credit: string;
  applied: string;
  lines: {
    account: string;
    centre: string;
    description: string | null;
    debit: string;
    credit: string;
  }[];
};
type Receipt = {
  note: string;
  journal: string;
  businessId: string;
  amount: string;
  applied: string;
  credit: string;
};
const field =
  "block w-full rounded-md border border-slate-300 bg-white p-2 text-sm";
function Journal({ id }: { id: string }) {
  return (
    <Link
      className="underline text-emerald-800"
      href={"/journals/reference/" + encodeURIComponent(id)}
    >
      {id}
    </Link>
  );
}
export function CommercialNotes({
  reference,
  sale = false,
}: {
  reference: string;
  sale?: boolean;
}) {
  const { businessId, firmAccess } = useWorkspace();
  const [summary, setSummary] = useState<Summary>(),
    [preview, setPreview] = useState<Preview>(),
    [receipt, setReceipt] = useState<Receipt>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [kind, setKind] = useState("return"),
    [amount, setAmount] = useState(""),
    [reason, setReason] = useState(""),
    [accept, setAccept] = useState(false);
  const lock = useRef(false),
    operation = useRef("");
  if (!firmAccess) return null;
  const url =
    "/commercial-notes/businesses/" +
    encodeURIComponent(businessId) +
    "/" +
    encodeURIComponent(reference);
  const title = sale
    ? "Sales return or credit note"
    : "Purchase return or debit note";
  function clear() {
    setPreview(undefined);
    setAccept(false);
    setError("");
  }
  async function run(action: "load" | "preview" | "post") {
    if (lock.current || getBusinessId() !== businessId) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const body = { kind, amount, reason };
      if (action === "post" && preview) {
        const r = await api<Receipt>(url, {
          method: "POST",
          body: JSON.stringify({
            ...body,
            acceptCredit: accept,
            preview: preview.preview,
            operationId: operation.current,
          }),
        });
        if (r.businessId !== businessId || getBusinessId() !== businessId)
          return;
        setReceipt(r);
        setSummary(undefined);
        clear();
        setReason("");
        setKind("return");
      } else if (action === "preview") {
        const r = await api<Preview>(url + "/preview", {
          method: "POST",
          body: JSON.stringify(body),
        });
        if (
          r.businessId !== businessId ||
          r.referenceNo !== reference ||
          getBusinessId() !== businessId
        )
          return;
        operation.current = crypto.randomUUID();
        setPreview(r);
        setSummary(r);
        setAccept(false);
      } else {
        const r = await api<Summary>(url);
        if (
          r.businessId !== businessId ||
          r.referenceNo !== reference ||
          getBusinessId() !== businessId
        )
          return;
        setSummary(r);
        setAmount(r.available);
        clear();
        setReceipt(undefined);
      }
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Unable to check this document. Refresh before trying again.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <section id="returns" className="mt-4 print:hidden">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">{title}</h2>
          <button
            type="button"
            className="text-sm text-emerald-800 underline"
            disabled={busy}
            onClick={() => run("load")}
          >
            {summary ? "Refresh history" : "Review returns and notes"}
          </button>
        </div>
        {receipt && (
          <div role="status" className="mt-3 rounded bg-emerald-50 p-3 text-sm">
            Posted {receipt.note} · <Journal id={receipt.journal} /> · Applied{" "}
            {receipt.applied} · Unapplied {receipt.credit}
          </div>
        )}
        {summary && (
          <div className="mt-4 space-y-4 text-sm">
            <dl className="grid gap-3 rounded-lg bg-slate-50 p-4 md:grid-cols-3">
              {[
                ["Original value", summary.total],
                ["Still payable", summary.outstanding],
                ["Available for return", summary.available],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt className="text-slate-500">{k}</dt>
                  <dd className="font-semibold tabular-nums">
                    {summary.currency} {v}
                  </dd>
                </div>
              ))}
            </dl>
            {summary.history.map((h) => (
              <article key={h.reference} className="break-words border-b pb-2">
                <strong>{h.reference}</strong> · {h.date} · {h.amount} ·{" "}
                <Journal id={h.journal} />
                <p>{h.description}</p>
              </article>
            ))}
            {summary.available === "0.00" ? (
              <p>The entire document value has been credited.</p>
            ) : (
              <fieldset disabled={busy} className="min-w-0 space-y-3">
                <div className="grid gap-3 md:grid-cols-2">
                  <label>
                    Adjustment
                    <select
                      className={field}
                      value={kind}
                      onChange={(e) => {
                        clear();
                        setKind(e.target.value);
                        if (e.target.value === "reversal")
                          setAmount(summary.total);
                      }}
                    >
                      <option value="return">
                        {sale ? "Sales return" : "Purchase return"}
                      </option>
                      <option value="allowance">
                        {sale ? "Credit note" : "Debit note"} for an allowance
                      </option>
                      <option value="reversal">
                        Reverse the entire document
                      </option>
                    </select>
                  </label>
                  <label>
                    Amount including tax
                    <input
                      className={field}
                      readOnly={kind === "reversal"}
                      inputMode="decimal"
                      value={amount}
                      onChange={(e) => {
                        clear();
                        setAmount(e.target.value);
                      }}
                    />
                  </label>
                </div>
                <label className="block">
                  Reason for adjustment
                  <input
                    className={field}
                    maxLength={500}
                    value={reason}
                    onChange={(e) => {
                      clear();
                      setReason(e.target.value);
                    }}
                  />
                </label>
                <p className="text-slate-600">
                  Partial amounts are spread proportionally over the remaining
                  posted lines, including tax. Check each account and cost
                  centre before posting. Payments are preserved. No money is
                  transferred.
                </p>
                {!preview ? (
                  <Button
                    type="button"
                    disabled={!amount || !reason.trim()}
                    onClick={() => run("preview")}
                  >
                    Preview journal
                  </Button>
                ) : (
                  <div className="space-y-3 rounded-md border p-3">
                    <h3 className="font-semibold">
                      {sale ? "Credit note" : "Debit note"} · {summary.party} ·{" "}
                      {preview.day}
                    </h3>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left">
                        <thead>
                          <tr>
                            <th>Account and cost centre</th>
                            <th className="text-right">Debit</th>
                            <th className="text-right">Credit</th>
                          </tr>
                        </thead>
                        <tbody>
                          {preview.lines.map((l, i) => (
                            <tr className="border-t" key={i}>
                              <td className="py-2">
                                {l.account} {l.centre && " · " + l.centre}
                                <p className="text-xs text-slate-500">
                                  {l.description}
                                </p>
                              </td>
                              <td className="pl-3 text-right tabular-nums">
                                {l.debit}
                              </td>
                              <td className="pl-3 text-right tabular-nums">
                                {l.credit}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p>
                      Applied to {reference} · {preview.applied}. Unapplied
                      balance · {preview.credit}.
                    </p>
                    {preview.credit !== "0.00" && (
                      <label className="block rounded bg-amber-50 p-3">
                        <input
                          type="checkbox"
                          checked={accept}
                          onChange={(e) => setAccept(e.target.checked)}
                        />{" "}
                        Leave {summary.currency} {preview.credit} on this
                        party’s account for later settlement.
                      </label>
                    )}
                    <Button
                      type="button"
                      disabled={!accept && preview.credit !== "0.00"}
                      onClick={() => run("post")}
                    >
                      Confirm and post {sale ? "credit" : "debit"} note
                    </Button>
                  </div>
                )}
              </fieldset>
            )}
          </div>
        )}
        {busy && <p role="status">Checking document…</p>}
        {error && (
          <p role="alert" className="mt-2 text-sm text-red-700">
            {error}
          </p>
        )}
      </Card>
    </section>
  );
}
