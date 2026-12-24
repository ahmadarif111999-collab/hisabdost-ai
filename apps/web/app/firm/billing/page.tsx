"use client";
import Link from "next/link";
import { FormEvent, useEffect, useRef, useState } from "react";
import { Button, Card } from "@/components/Card";
import { CopyActions } from "@/components/CopyActions";
import { api } from "@/lib/api";

type Receipt = {
  reference: string;
  description: string;
  issued: string;
  amount: string;
};
type Fee = Receipt & {
  id: string;
  clientId: string;
  client: string;
  due: string;
  currency: string;
  paid: string;
  balance: string;
  overdue: boolean;
  receipts: Receipt[];
};
type Register = {
  firm: string;
  today: string;
  totals: { currency: string; open: string; paid: string; overdue: string }[];
  clients: { id: string; name: string; baseCurrency: string }[];
  invoices: Fee[];
};
const input =
  "mt-1 block w-full rounded-md border border-slate-300 bg-white p-2 text-sm";
const path = "/firm/billing";
function Totals({ data }: { data: Register }) {
  return (
    <div className="space-y-3">
      {data.totals.length ? (
        data.totals.map((t) => (
          <div className="grid gap-3 md:grid-cols-3" key={t.currency}>
            {[
              ["Outstanding", t.open],
              ["Overdue", t.overdue],
              ["Received", t.paid],
            ].map(([title, n]) => (
              <div
                key={title}
                className="min-w-0 rounded-lg border bg-white p-4"
              >
                <p className="text-sm text-slate-500">{title}</p>
                <p
                  className={
                    "mt-1 break-words text-xl font-semibold tabular-nums " +
                    (title === "Overdue" && n !== "0.00"
                      ? "text-amber-800"
                      : "text-emerald-900")
                  }
                >
                  {t.currency} {n}
                </p>
              </div>
            ))}
          </div>
        ))
      ) : (
        <p>No professional fees issued.</p>
      )}
    </div>
  );
}
export default function Billing() {
  const [data, setData] = useState<Register>(),
    [client, setClient] = useState(""),
    [selected, setSelected] = useState<Fee>(),
    [issued, setIssued] = useState(""),
    [due, setDue] = useState(""),
    [amount, setAmount] = useState(""),
    [description, setDescription] = useState(""),
    [filter, setFilter] = useState(""),
    [overdue, setOverdue] = useState(false);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [error, setError] = useState("");
  const attempt = useRef({ key: "", operationId: "" }),
    lock = useRef(false);
  async function load() {
    const r = await api<Register>(path);
    setData(r);
    setIssued(r.today);
    setDue(r.today);
  }
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, []);
  const clientInfo = data?.clients.find((c) => c.id === client);
  function choose(fee?: Fee) {
    setSelected(fee);
    setClient(fee?.clientId || "");
    setIssued(data?.today || "");
    setDue(data?.today || "");
    setDescription("");
    setAmount(fee?.balance || "");
    setMessage("");
    setError("");
    window.scrollTo({ top: 0 });
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    if (lock.current || !clientInfo || !description.trim()) return;
    const payload = {
      clientId: client,
      invoiceId: selected?.id,
      issued,
      due: selected ? undefined : due,
      description,
      amount,
    };
    if (
      !confirm(
        (selected
          ? "Record receipt for " + selected.reference
          : "Issue fee invoice for " + clientInfo.name) +
          " · " +
          (selected?.currency || clientInfo.baseCurrency) +
          " " +
          amount +
          "?",
      )
    )
      return;
    const key = JSON.stringify(payload);
    if (attempt.current.key !== key)
      attempt.current = { key, operationId: crypto.randomUUID() };
    lock.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const r = await api<{ reference: string }>(path, {
        method: "POST",
        body: JSON.stringify({
          ...payload,
          operationId: attempt.current.operationId,
        }),
      });
      attempt.current.key = "";
      choose();
      setMessage("Recorded " + r.reference);
      setFilter("");
      setOverdue(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to record fee.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const rows =
    data?.invoices.filter(
      (i) => (!filter || i.clientId === filter) && (!overdue || i.overdue),
    ) || [];
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <header>
        <Link className="text-sm text-emerald-800 underline" href="/firm">
          ← Firm dashboard
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">Professional fees</h1>
        <p className="text-sm text-slate-600">
          {data?.firm} · Firm records only. Recording a fee or receipt leaves
          client books unchanged.
        </p>
      </header>
      {error && (
        <p role="alert" className="rounded bg-red-50 p-3 text-red-800">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="rounded bg-emerald-50 p-3 text-emerald-800">
          {message}
        </p>
      )}
      {!data && !error && <p>Loading firm fees…</p>}
      {data && (
        <>
          <Totals data={data} />
          <Card>
            <h2 className="mb-3 font-semibold">
              {selected
                ? "Receipt for " + selected.reference
                : "Issue a service invoice"}
            </h2>
            <form onSubmit={save}>
              <fieldset
                disabled={busy}
                className="grid min-w-0 gap-3 text-sm md:grid-cols-3"
              >
                <label>
                  Client
                  <select
                    className={input}
                    value={client}
                    disabled={!!selected}
                    onChange={(e) => setClient(e.target.value)}
                    required
                  >
                    <option value="">Select a client</option>
                    {data.clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {selected ? "Receipt date" : "Invoice date"}
                  <input
                    className={input}
                    type="date"
                    min={selected?.issued}
                    max={data.today}
                    value={issued}
                    onChange={(e) => setIssued(e.target.value)}
                    required
                  />
                </label>
                {!selected && (
                  <label>
                    Due date
                    <input
                      className={input}
                      type="date"
                      min={issued}
                      value={due}
                      onChange={(e) => setDue(e.target.value)}
                      required
                    />
                  </label>
                )}
                <label>
                  Amount {selected?.currency || clientInfo?.baseCurrency}
                  <input
                    className={input}
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    required
                  />
                </label>
                <label className="md:col-span-2">
                  {selected
                    ? "Receipt method and reference"
                    : "Service description"}
                  <input
                    className={input}
                    maxLength={500}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    required
                  />
                </label>
                <div className="flex flex-wrap gap-3 md:col-span-3">
                  <Button
                    type="submit"
                    disabled={!description.trim() || !clientInfo || busy}
                  >
                    {selected ? "Record receipt" : "Issue fee invoice"}
                  </Button>
                  {selected && (
                    <button type="button" onClick={() => choose()}>
                      Cancel receipt
                    </button>
                  )}
                </div>
              </fieldset>
            </form>
          </Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-semibold">Billing history · {rows.length}</h2>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <select
                aria-label="Filter by client"
                className="max-w-full rounded border p-2"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="">All clients</option>
                {data.clients.map((c) => (
                  <option value={c.id} key={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <label>
                <input
                  type="checkbox"
                  checked={overdue}
                  onChange={(e) => setOverdue(e.target.checked)}
                />{" "}
                Overdue only
              </label>
            </div>
          </div>
          {rows.map((f) => (
            <article
              key={f.id}
              className="break-words rounded-lg border bg-white p-5 text-sm"
            >
              <div className="flex flex-wrap justify-between gap-4">
                <div>
                  <h3 className="font-semibold">
                    {f.reference} · {f.client}
                  </h3>
                  <p>{f.description}</p>
                  <p className="text-slate-500">
                    {f.issued} · Due {f.due}
                  </p>
                </div>
                <div>
                  <p>
                    {f.currency} {f.amount} · Received {f.paid}
                  </p>
                  <strong
                    className={
                      f.overdue ? "text-amber-800" : "text-emerald-800"
                    }
                  >
                    {f.balance === "0.00"
                      ? "Settled"
                      : (f.overdue ? "Overdue " : "Outstanding ") + f.balance}
                  </strong>
                </div>
                {f.balance !== "0.00" &&
                  data.clients.some((c) => c.id === f.clientId) && (
                    <button
                      className="text-emerald-800 underline"
                      disabled={busy}
                      onClick={() => choose(f)}
                    >
                      Add receipt
                    </button>
                  )}
              </div>
              <CopyActions scope="firm" reference={f.reference} />
              {f.receipts.map((r) => (
                <div key={r.reference} className="mt-3 border-t pt-3">
                  <strong>{r.reference}</strong> · {r.issued} · {r.description}{" "}
                  · {f.currency} {r.amount}
                  <CopyActions scope="firm" reference={r.reference} />
                </div>
              ))}
            </article>
          ))}
          {!rows.length && (
            <p className="text-sm text-slate-500">
              No invoices match these filters.
            </p>
          )}
        </>
      )}
    </div>
  );
}
