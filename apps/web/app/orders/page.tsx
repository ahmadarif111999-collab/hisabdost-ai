"use client";
import {Evidence} from '@/components/Evidence';

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api, getBusinessId } from "@/lib/api";
import { useWorkspace } from "@/components/AppShell";
import { ClientRequired } from "@/components/ClientRequired";
import { Button, Card, Input, Select } from "@/components/Card";

type Line = {
  description: string;
  accountId: string;
  costCentreId?: string;
  quantity: number;
  unitPrice: number;
  taxAmount?: number;
  discountAmount?: number;
};
type Order = {
  id: string;
  referenceNo: string;
  kind: string;
  state: string;
  version: number;
  mine: boolean;
  partyName: string;
  currency: string;
  amount: string;
  postedReference?: string;
  journalReference?: string;
  payload: {
    kind: string;
    partyId: string;
    controlId: string;
    date: string;
    dueDate?: string;
    taxTreatment?: string;
    supplierReference?: string;
    notes?: string;
    items: Line[];
    labels: Record<string, string>;
  };
};
type List = { businessId: string; firm: boolean; rows: Order[] };
type Event = { action: string; date: string; actor: string; reason?: string };
const label: Record<string, string> = {
  sales_order: "Sales order",
  purchase_order: "Purchase order",
  sales_draft: "Invoice draft",
  purchase_draft: "Bill draft",
};
const border =
  "rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50";
const money = (n: string | number) =>
  Number(n).toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const path = (businessId: string) =>
  "/commercial-orders/businesses/" + encodeURIComponent(businessId);
export default function Orders() {
  const { businessId } = useWorkspace();
  return (
    <ClientRequired>
      <Register key={businessId} company={businessId} />
    </ClientRequired>
  );
}
function Register({ company }: { company: string }) {
  const { selectedBusiness } = useWorkspace();
  const query = useSearchParams();
  const [selected, choose] = useState(query.get("document") || "");
  const [data, setData] = useState<List>();
  const [reload, refresh] = useState(0);
  const [error, fail] = useState("");
  const [filter, search] = useState("");
  const [status, setStatus] = useState("");
  useEffect(() => {
    const ctrl = new AbortController();
    fail("");
    setData(undefined);
    api<List>(path(company), { signal: ctrl.signal })
      .then((r) => {
        if (ctrl.signal.aborted || getBusinessId() !== company) return;
        if (r.businessId !== company || !Array.isArray(r.rows))
          throw new Error("Invalid order register.");
        setData(r);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) fail(e.message);
      });
    return () => ctrl.abort();
  }, [company, reload]);
  const rows = data?.rows.filter(
    (r) =>
      (!status || r.state === status) &&
      (r.referenceNo + " " + r.partyName + " " + label[r.kind])
        .toLowerCase()
        .includes(filter.toLowerCase()),
  );
  const current =
    rows?.find((r) => r.id === selected) || (!selected ? rows?.[0] : undefined);
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
              {selectedBusiness?.name}
            </p>
            <h1 className="mt-1 text-2xl font-bold">Orders and drafts</h1>
            <p className="mt-1 max-w-2xl text-sm text-slate-600">
              Save from an invoice form. A second accountant reviews each
              submission. Only conversion posts a journal.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {data && (
              <>
                <Link className={border} href="/invoices/new">
                  New sales order
                </Link>
                <Link className={border} href="/purchases/new">
                  New purchase order
                </Link>
              </>
            )}
            <button className={border} onClick={() => refresh((n) => n + 1)}>
              Refresh
            </button>
          </div>
        </div>
      </Card>
      {error ? (
        <Card>
          <p role="alert">{error}</p>
        </Card>
      ) : !data ? (
        <Card>Loading orders…</Card>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(280px,1fr)_minmax(0,2fr)]">
          <Card className="min-w-0">
            <div className="space-y-2">
              <Input
                aria-label="Search documents"
                placeholder="Reference or party"
                value={filter}
                onChange={(e) => {
                  search(e.target.value);
                  choose("");
                }}
              />
              <Select
                aria-label="Document status"
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  choose("");
                }}
              >
                <option value="">All statuses</option>
                {["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "POSTED"].map(
                  (s) => (
                    <option key={s}>{s}</option>
                  ),
                )}
              </Select>
              <p className="text-xs text-slate-500">{rows?.length} documents</p>
            </div>
            <div className="mt-3 max-h-[56vh] divide-y overflow-y-auto">
              {rows?.map((r) => (
                <button
                  className={
                    "block w-full rounded p-3 text-left text-sm " +
                    (r.id === current?.id
                      ? "bg-emerald-50"
                      : "hover:bg-slate-50")
                  }
                  key={r.id}
                  onClick={() => choose(r.id)}
                >
                  <span className="flex flex-wrap justify-between gap-1">
                    <b>{r.referenceNo}</b>
                    <span className="text-xs font-semibold text-emerald-800">
                      {r.state}
                    </span>
                  </span>
                  <span className="my-1 block break-words">{r.partyName}</span>
                  <span className="text-xs text-slate-600">
                    {r.payload.date} · {r.currency} {money(r.amount)}
                  </span>
                </button>
              ))}
            </div>
          </Card>
          {current ? (
            <Detail
              key={current.id + ":" + current.version}
              company={company}
              row={current}
              firm={data.firm}
              done={() => {
                choose(current.id);
                setStatus("");
                refresh((n) => n + 1);
              }}
            />
          ) : (
            <Card>Choose a document or start a new order.</Card>
          )}
        </div>
      )}
    </div>
  );
}
function Detail({
  row,
  company,
  firm,
  done,
}: {
  row: Order;
  company: string;
  firm: boolean;
  done: () => void;
}) {
  const url = path(company) + "/" + encodeURIComponent(row.id);
  const [events, setEvents] = useState<Event[]>([]);
  const [historyError, setHistoryError] = useState(false);
  const [reason, setReason] = useState(""),
    [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [edit, setEdit] = useState(false);
  const live = useRef(true),
    lock = useRef(false);
  const sale = row.kind.startsWith("sales");
  const editable = row.mine && ["DRAFT", "REJECTED"].includes(row.state);
  const d = row.payload;
  useEffect(() => {
    live.current = true;
    const ctrl = new AbortController();
    api<{ id: string; businessId: string; events: Event[] }>(url + "/history", {
      signal: ctrl.signal,
    })
      .then((r) => {
        if (!ctrl.signal.aborted && r.id === row.id && r.businessId === company)
          setEvents(r.events);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setHistoryError(true);
      });
    return () => {
      live.current = false;
      ctrl.abort();
    };
  }, [url, company, row.id]);
  async function send(action: string, form?: FormData) {
    if (lock.current || getBusinessId() !== company) return;
    if (
      action === "convert" &&
      !confirm(
        "Post " +
          row.referenceNo +
          " for " +
          row.currency +
          " " +
          money(row.amount) +
          "? This creates one financial journal.",
      )
    )
      return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const { labels, ...base } = d;
      const body = form
        ? {
            ...base,
            requestId: crypto.randomUUID(),
            date: form.get("date"),
            dueDate: form.get("due") || undefined,
            notes: form.get("notes") || undefined,
            supplierReference: form.get("supplierReference") || undefined,
            items: d.items.map((l, i) => ({
              ...l,
              description: form.get("description" + i),
              quantity: Number(form.get("quantity" + i)),
              unitPrice: Number(form.get("price" + i)),
              discountAmount: Number(form.get("discount" + i)),
              taxAmount: Number(form.get("tax" + i)),
            })),
          }
        : {
            action,
            version: row.version,
            reason: reason.trim() || undefined,
            supplierReference: ref.trim() || undefined,
          };
      const result = await api<{ businessId: string; id: string }>(
        url + (form ? "/revise/" + row.version : "/decision"),
        { method: "POST", body: JSON.stringify(body) },
      );
      if (result.businessId !== company || result.id !== row.id)
        throw new Error("Refresh to check this operation.");
      if (live.current && getBusinessId() === company) done();
    } catch (e) {
      if (live.current)
        setError(
          (e instanceof Error ? e.message : "Action failed.") +
            " Refresh to check the latest status.",
        );
    } finally {
      if (live.current) setBusy(false);
      lock.current = false;
    }
  }
  const input = (k: string, v: string | number, type = "text") => (
    <Input
      className="min-w-[110px]"
      aria-label={k}
      type={type}
      name={k}
      defaultValue={v}
      required={k !== "due" && k !== "notes" && k !== "supplierReference"}
      step={
        type === "number"
          ? k.startsWith("quantity")
            ? "0.0001"
            : "0.01"
          : undefined
      }
      min={type === "number" ? 0 : undefined}
    />
  );
  return (
    <Card className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
            {label[row.kind]} · {row.state}
          </p>
          <h2 className="mt-1 text-xl font-bold">{row.referenceNo}</h2>
          <p className="break-words">{row.partyName}</p>
        </div>
        <div className="text-right">
          <p className="text-xs text-slate-500">
            {edit ? "Last saved total" : "Total"}
          </p>
          <p className="text-xl font-bold tabular-nums">
            {row.currency} {money(row.amount)}
          </p>
        </div>
      </div>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (edit) void send("revise", new FormData(e.currentTarget));
        }}
      >
        <div className="grid gap-3 text-sm md:grid-cols-2">
          <div>
            Document date <b>{edit ? input("date", d.date, "date") : d.date}</b>
          </div>
          <div>
            Due date{" "}
            <b>
              {edit
                ? input("due", d.dueDate || "", "date")
                : d.dueDate || "Unspecified"}
            </b>
          </div>
          <div>{d.labels[d.controlId]}</div>
          {!sale && (
            <div>
              Supplier reference{" "}
              {edit
                ? input("supplierReference", d.supplierReference || "")
                : d.supplierReference || "Required on conversion"}{" "}
              · {d.taxTreatment}
            </div>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-100">
              <tr>
                {["Line and account", "Qty", "Price", "Discount", "Tax"].map(
                  (h) => (
                    <th key={h} className="p-2">
                      {h}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {d.items.map((l, i) => (
                <tr key={i} className="border-b align-top">
                  <td className="min-w-[180px] p-2">
                    {edit
                      ? input("description" + i, l.description)
                      : l.description}
                    <span className="block text-xs text-slate-500">
                      {d.labels[l.accountId]}
                      {l.costCentreId ? " · " + d.labels[l.costCentreId] : ""}
                    </span>
                  </td>
                  <td className="p-2">
                    {edit
                      ? input("quantity" + i, l.quantity, "number")
                      : l.quantity}
                  </td>
                  <td className="p-2">
                    {edit
                      ? input("price" + i, l.unitPrice, "number")
                      : money(l.unitPrice)}
                  </td>
                  <td className="p-2">
                    {edit
                      ? input("discount" + i, l.discountAmount || 0, "number")
                      : money(l.discountAmount || 0)}
                  </td>
                  <td className="p-2">
                    {edit
                      ? input("tax" + i, l.taxAmount || 0, "number")
                      : money(l.taxAmount || 0)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {edit ? (
          <>
            <label className="block text-sm">
              Notes{input("notes", d.notes || "")}
            </label>
            <Button disabled={busy}>Save revision</Button>{" "}
            <button
              className={border}
              type="button"
              onClick={() => setEdit(false)}
            >
              Cancel
            </button>
          </>
        ) : (
          <p className="whitespace-pre-wrap text-sm">{d.notes}</p>
        )}
      </form>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      {!edit && (
        <div className="flex flex-wrap items-center gap-2">
          {editable && (
            <button
              className={border}
              disabled={busy}
              onClick={() => setEdit(true)}
            >
              Edit document
            </button>
          )}
          {row.mine && row.state === "DRAFT" && (
            <Button disabled={busy} onClick={() => send("submit")}>
              Submit for review
            </Button>
          )}
          {row.state === "SUBMITTED" &&
            (firm && !row.mine ? (
              <>
                <Button disabled={busy} onClick={() => send("approve")}>
                  Approve
                </Button>
                <div className="flex min-w-0 flex-1 gap-2">
                  <Input
                    aria-label="Rejection reason"
                    placeholder="Reason for rejection"
                    value={reason}
                    maxLength={500}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <button
                    disabled={busy || !reason.trim()}
                    className={border}
                    onClick={() => send("reject")}
                  >
                    Reject
                  </button>
                </div>
              </>
            ) : (
              <p className="text-sm">Waiting for independent firm review.</p>
            ))}
          {row.state === "APPROVED" &&
            (firm ? (
              <>
                {!sale && !d.supplierReference && (
                  <Input
                    aria-label="Supplier invoice number"
                    value={ref}
                    maxLength={200}
                    placeholder="Supplier invoice number"
                    onChange={(e) => setRef(e.target.value)}
                  />
                )}
                <Button
                  disabled={
                    busy || (!sale && !d.supplierReference && !ref.trim())
                  }
                  onClick={() => send("convert")}
                >
                  {sale
                    ? "Convert to sales invoice"
                    : "Convert to supplier bill"}
                </Button>
              </>
            ) : (
              <p className="text-sm">
                Approved. A firm accountant can post this document.
              </p>
            ))}
          {row.state === "POSTED" && (
            <>
              <Link
                className={border}
                href={
                  "/" +
                  (sale ? "invoices" : "purchases") +
                  "/reference/" +
                  encodeURIComponent(row.postedReference!) +
                  "?company=" +
                  encodeURIComponent(company)
                }
              >
                Open {row.postedReference}
              </Link>
              <Link
                className={border}
                href={
                  "/journals/reference/" +
                  encodeURIComponent(row.journalReference!)
                }
              >
                Journal {row.journalReference}
              </Link>
            </>
          )}
        </div>
      )}
      <div className="border-t pt-4">
        <Evidence reference={row.referenceNo}/>
        <h3 className="mt-4 text-sm font-semibold">Document history</h3>
        {historyError && <p>History unavailable. Refresh to retry.</p>}
        {events.map((e, i) => (
          <p key={i} className="mt-2 break-words text-xs text-slate-600">
            {new Date(e.date).toLocaleString("en-GB", {
              timeZone: "Asia/Karachi",
            })}{" "}
            PKT · {e.actor} · {e.action.replace("ORDER_", "")}
            {e.reason ? " — " + e.reason : ""}
          </p>
        ))}
      </div>
    </Card>
  );
}
