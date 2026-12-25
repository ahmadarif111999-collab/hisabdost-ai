"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ClientRequired } from "@/components/ClientRequired";
import { useWorkspace } from "@/components/AppShell";
import { api, getBusinessId } from "@/lib/api";
import { defaultEndDate } from "@/lib/book-date";

type Head = { id: string; code: string; name: string; type: string };
type Review = {
  rows: {
    date: string;
    ref: string;
    amount: string;
    balance: string;
    remaining: string;
    status: string;
  }[];
  books: {
    id: string;
    date: string;
    ref: string;
    amount: string;
    remaining: string;
  }[];
  links: {
    index: number;
    line: string;
    amount: string;
    ref: string;
    stale: boolean;
    posted?: string;
  }[];
  pending: {
    index: number;
    offset: string;
    amount: string;
    mine: boolean;
    note: string;
    stale: boolean;
  }[];
  notes: { index: number; body: string; at: string }[];
  opening: string;
  closing: string;
  openingGap: string;
  closingGap: string;
};
type View = {
  queue: { account: string; code: string; month: string; index: number }[];
  businessId: string;
  banks: Head[];
  options: Head[];
  currency: string;
  account?: string;
  from: string;
  to: string;
  version?: string;
  canDecide: boolean;
  canPropose: boolean;
  bookOpening: string;
  bookClosing: string;
  review: Review | null;
};
const box = "min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm";
const field =
  "mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2 text-sm text-slate-900";
const btn =
  "rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50";
const sec =
  "rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-800 disabled:opacity-50";
const link = "font-semibold text-emerald-800 underline underline-offset-4";
const display = (v: string) => v.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const headName = (a: Head) => a.code + " · " + a.name;
function ref(s: string) {
  return /^JE-\d{4}-\d{6}$/.test(s) ? (
    <Link prefetch={false} className={link} href={"/journals/reference/" + s}>
      {s}
    </Link>
  ) : (
    s
  );
}
export default function BankPage() {
  const { userId, businessId, selectedBusiness } = useWorkspace();
  return (
    <ClientRequired>
      <Bank
        key={userId + ":" + businessId}
        id={businessId}
        name={selectedBusiness?.name || ""}
      />
    </ClientRequired>
  );
}
function Bank({ id, name }: { id: string; name: string }) {
  const today = defaultEndDate().slice(0, 7);
  const selectedMonth = useSearchParams().get("month") || "";
  const [month, period] = useState(
      /^\d{4}-(0[1-9]|1[0-2])$/.test(selectedMonth) &&
        selectedMonth <= today &&
        selectedMonth >= "1901-02"
        ? selectedMonth
        : today,
    ),
    [account, select] = useState(""),
    [data, show] = useState<View>();
  const [error, fail] = useState(""),
    [notice, say] = useState(""),
    [busy, wait] = useState(false);
  const [file, statement] = useState(""),
    [approved, confirmFile] = useState(false),
    [row, pick] = useState(0);
  const [line, choose] = useState(""),
    [amount, setAmount] = useState(""),
    [note, write] = useState(""),
    [offset, allocate] = useState("");
  const [filter, filterRows] = useState("all");
  const active = useRef<AbortController | null>(null);
  const readId = useRef(0);
  function clear() {
    choose("");
    setAmount("");
    write("");
    allocate("");
    fail("");
    say("");
  }
  function restart() {
    active.current?.abort();
    readId.current++;
    show(undefined);
    statement("");
    confirmFile(false);
    filterRows("all");
    pick(0);
    clear();
  }
  async function run(op: string, params: Record<string, unknown> = {}) {
    active.current?.abort();
    const ctrl = new AbortController();
    active.current = ctrl;
    fail("");
    say("");
    wait(true);
    try {
      const resp = await api<View>(
        "/intelligence/businesses/" + encodeURIComponent(id) + "/bank",
        {
          method: "POST",
          signal: ctrl.signal,
          body: JSON.stringify({
            op,
            month,
            account,
            version: data?.version,
            row,
            ...params,
          }),
        },
      );
      if (ctrl.signal.aborted || getBusinessId() !== id) return;
      if (
        resp.businessId !== id ||
        resp.from.slice(0, 7) !== month ||
        (op !== "accounts" && resp.account !== account)
      )
        throw Error("Check the company, account and month.");
      show(resp);
      clear();
      statement("");
      confirmFile(false);
      if (op === "accounts") {
        if (resp.banks.length === 1) select(resp.banks[0].id);
        return;
      }
      if (op === "stage" || op === "withdraw") pick(0);
      if (op !== "view") {
        filterRows("all");
        say(
          (
            {
              stage: "Statement staged. No entries posted.",
              match: "Match recorded. No entries posted.",
              undo: "Match removed. The posted journal is unchanged.",
              submit: "Sent for independent review. No journal posted.",
              approve: "Adjustment posted and matched.",
              reject: "Proposal rejected. No journal posted.",
              note: "Review note saved.",
              withdraw: "Unused statement withdrawn.",
            } as Record<string, string>
          )[op],
        );
      }
    } catch (e) {
      if (!ctrl.signal.aborted) {
        fail(e instanceof Error ? e.message : "Review unavailable.");
        if (op !== "stage") {
          show(undefined);
          statement("");
          confirmFile(false);
        }
      }
    } finally {
      if (!ctrl.signal.aborted) wait(false);
    }
  }
  useEffect(() => {
    if (!month || month > today || month < "1901-02") return;
    void run(account ? "view" : "accounts");
    return () => {
      active.current?.abort();
      readId.current++;
    };
  }, [id, month, account]);
  const s = data?.review,
    r = s?.rows[row],
    pending = s?.pending.find((p) => p.index === row);
  const bank = data?.banks.find((h) => h.id === account);
  const candidates = (s?.books || [])
    .filter((l) => r && Number(l.remaining) * Number(r.remaining) > 0)
    .sort(
      (a, b) =>
        Number(b.remaining === r?.remaining) -
          Number(a.remaining === r?.remaining) ||
        Math.abs(Date.parse(a.date) - Date.parse(r!.date)) -
          Math.abs(Date.parse(b.date) - Date.parse(r!.date)),
    );
  const signed = pending?.amount || r?.remaining || "0";
  const credit = Number(signed) < 0;
  const counter = data?.options.find(
    (h) => h.id === (pending?.offset || offset),
  );
  const due = s?.rows.filter((r) => r.status !== "Matched").length || 0;
  const bookDue = s?.books.filter((l) => Number(l.remaining) !== 0) || [];
  const balanced =
    !!s &&
    !due &&
    !bookDue.length &&
    !Number(s.openingGap) &&
    !Number(s.closingGap);
  const sample =
    "Date,Reference,Amount,Balance\r\n" +
    month +
    "-01,DEP-101,1000.00,1000.00\r\n" +
    month +
    "-01,FEE-102,-25.00,975.00\r\n";
  return (
    <main className="mx-auto max-w-6xl space-y-4 pb-10 text-sm text-slate-800">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium text-emerald-800">{name}</p>
          <h1 className="mt-1 text-2xl font-bold">Bank reconciliation</h1>
        </div>
        <Link className={link} prefetch={false} href="/intelligence">
          Financial Intelligence
        </Link>
      </header>
      <fieldset
        disabled={busy}
        className={box + " flex flex-wrap items-end gap-3"}
      >
        <label className="font-semibold">
          Statement month
          <input
            type="month"
            className={field}
            value={month}
            min="1901-02"
            max={today}
            onChange={(e) => {
              restart();
              period(e.target.value);
            }}
          />
        </label>
        <label className="min-w-0 grow font-semibold">
          Bank account
          <select
            className={field}
            value={account}
            onChange={(e) => {
              restart();
              select(e.target.value);
            }}
          >
            <option value="">Select a bank account</option>
            {data?.banks.map((b) => (
              <option key={b.id} value={b.id}>
                {headName(b)}
              </option>
            ))}
          </select>
        </label>
        <button
          className={sec}
          onClick={() => void run(account ? "view" : "accounts")}
        >
          Reload
        </button>
      </fieldset>
      {busy && <p role="status">Checking the selected books…</p>}
      {notice && (
        <p
          role="status"
          className="rounded-lg bg-emerald-50 p-3 text-emerald-900"
        >
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-900">
          {error}
        </p>
      )}
      {data && !data.banks.length && (
        <p>No active account belongs to the bank group.</p>
      )}
      {data && data.queue.length > 0 && (
        <section className={box}>
          <h2 className="mb-2 font-bold">
            Pending adjustments ·{" "}
            {data.queue.length === 100 ? "First 100" : data.queue.length}
          </h2>
          <div className="flex flex-wrap gap-2">
            {data.queue.map((x) => (
              <button
                className={sec}
                key={x.account + x.month + ":" + x.index}
                disabled={busy}
                onClick={() => {
                  if (x.account !== account || x.month !== month) {
                    restart();
                    select(x.account);
                    period(x.month);
                  } else {
                    clear();
                    filterRows("all");
                  }
                  pick(x.index);
                }}
              >
                {x.code} · {x.month} · Row {x.index + 1}
              </button>
            ))}
          </div>
        </section>
      )}
      {data && data.account && !s && (
        <fieldset className={box + " space-y-4"} disabled={busy}>
          <div className="flex flex-wrap justify-between gap-2">
            <h2 className="text-lg font-bold">Stage a bank statement</h2>
            <a
              className={link}
              href={"data:text/csv;charset=utf-8," + encodeURIComponent(sample)}
              download="HisabDost-bank-example.csv"
            >
              Download CSV example
            </a>
          </div>
          <p>
            Use one approved statement for {headName(bank!)} from {data.from}{" "}
            through {data.to} in {data.currency}. Opening book balance{" "}
            <strong>{display(data.bookOpening)}</strong> · Closing book balance{" "}
            <strong>{display(data.bookClosing)}</strong>
          </p>
          <p className="max-w-3xl leading-6 text-slate-600">
            Use Date, Reference, Amount and Balance in that order. Enter dates
            as YYYY-MM-DD, money in as positive and money out as negative. Use
            unique short references without names or account numbers. Include
            each running balance. Maximum 300 lines.
          </p>
          <label className="block font-semibold">
            Approved CSV
            <input
              key={month + account}
              type="file"
              accept=".csv,text/csv"
              className={field}
              onChange={async (e) => {
                const selected = e.target.files?.[0],
                  key = ++readId.current;
                statement("");
                confirmFile(false);
                fail("");
                if (!selected) return;
                if (!/\.csv$/i.test(selected.name) || selected.size > 42000) {
                  fail("Choose a CSV up to 42 KB.");
                  return;
                }
                try {
                  const csv = (await selected.text())
                    .replace(/^\uFEFF/, "")
                    .trim();
                  if (key !== readId.current) return;
                  const rows = csv.split(/\r?\n/);
                  if (
                    rows[0].toLowerCase().replace(/\s/g, "") !==
                      "date,reference,amount,balance" ||
                    rows.length < 2 ||
                    rows.length > 301 ||
                    rows.some((row) => row.split(",").length !== 4)
                  ) {
                    fail(
                      "Use the four columns in the example, with 1 to 300 transaction lines.",
                    );
                    return;
                  }
                  statement(
                    rows
                      .map((r) =>
                        r
                          .split(",")
                          .map((v) => v.trim())
                          .join(","),
                      )
                      .join("\n"),
                  );
                } catch {
                  if (key === readId.current) fail("Unable to read the CSV.");
                }
              }}
            />
          </label>
          {file && (
            <>
              <div className="max-h-52 overflow-auto rounded-lg border">
                <table className="w-full text-start tabular-nums">
                  <tbody>
                    {file.split(/\r?\n/).map((line, i) => (
                      <tr
                        key={i}
                        className={i ? "border-b" : "bg-slate-100 font-bold"}
                      >
                        {line.split(",").map((v, j) => (
                          <td key={j} className="whitespace-nowrap p-2">
                            {v}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={approved}
                  onChange={(e) => confirmFile(e.target.checked)}
                />
                I checked the company, account and month. Save these statement
                rows for review.
              </label>
              <button
                className={btn}
                disabled={!approved}
                onClick={() => void run("stage", { statement: file, approved })}
              >
                Stage statement
              </button>
            </>
          )}
        </fieldset>
      )}
      {s && data && r && (
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong
              className={balanced ? "text-emerald-800" : "text-amber-800"}
            >
              {balanced
                ? "Statement and books agree"
                : due +
                  (due === 1
                    ? " statement row to review · "
                    : " statement rows to review · ") +
                  bookDue.length +
                  " open book lines"}
            </strong>
            {!s.links.length && !s.notes.length && !s.pending.length && (
              <button
                className={sec}
                onClick={() => {
                  if (
                    confirm(
                      "Withdraw this unused statement and clear its rows?",
                    )
                  )
                    void run("withdraw");
                }}
              >
                Withdraw unused statement
              </button>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              ["Statement", s.opening, s.closing],
              ["Books", data.bookOpening, data.bookClosing],
              ["Difference", s.openingGap, s.closingGap],
            ].map(([label, start, end]) => (
              <article key={label} className={box}>
                <p className="text-xs font-semibold text-slate-600">
                  {label} · {data.currency}
                </p>
                <p className="my-1 break-words text-xl font-bold tabular-nums">
                  {display(end)}
                </p>
                <small>Opening {display(start)}</small>
              </article>
            ))}
          </div>
          <div className="grid min-w-0 gap-4 lg:grid-cols-[2fr_3fr]">
            <section className={box}>
              <h2 className="font-bold">Statement and evidence</h2>
              <select
                aria-label="Review queue"
                className={field}
                value={filter}
                onChange={(e) => filterRows(e.target.value)}
              >
                <option value="all">All rows</option>
                <option value="review">Needs review</option>
                <option value="pending">Pending approval</option>
                <option value="notes">With notes</option>
              </select>
              <div className="mt-3 max-h-96 space-y-1 overflow-auto">
                {s.rows.map((v, i) => {
                  if (
                    (filter === "review" && v.status === "Matched") ||
                    (filter === "pending" && v.status !== "Pending approval") ||
                    (filter === "notes" && !s.notes.some((n) => n.index === i))
                  )
                    return null;
                  return (
                    <button
                      className={
                        "w-full rounded-lg border p-3 text-start " +
                        (i === row
                          ? "border-emerald-600 bg-emerald-50"
                          : "border-slate-200 hover:bg-slate-50")
                      }
                      key={v.ref}
                      aria-pressed={i === row}
                      onClick={() => {
                        clear();
                        pick(i);
                      }}
                    >
                      <span className="flex flex-wrap justify-between gap-2">
                        <strong className="break-all">{v.ref}</strong>
                        <b>{display(v.amount)}</b>
                      </span>
                      <span className="mt-1 flex flex-wrap justify-between gap-1 text-xs">
                        <span>{v.date}</span>
                        <span>{v.status}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <details className="mt-4">
                <summary className="cursor-pointer font-semibold">
                  Unmatched book lines ({bookDue.length})
                </summary>
                <div className="max-h-72 overflow-auto">
                  {bookDue.map((l) => (
                    <p key={l.id} className="border-b py-2">
                      {l.date} · {ref(l.ref)} · {display(l.remaining)}
                    </p>
                  ))}
                </div>
              </details>
            </section>
            <section className={box + " space-y-4"}>
              <div className="flex flex-wrap justify-between gap-2">
                <h2 className="break-all text-lg font-bold">{r.ref}</h2>
                <strong className="text-emerald-800">
                  Open {display(r.remaining)}
                </strong>
              </div>
              <p className="text-slate-600">
                {r.date} · Amount {display(r.amount)} · Balance{" "}
                {display(r.balance)} · {r.status}
              </p>
              {s.links
                .filter((l) => l.index === row)
                .map((l) => (
                  <div
                    key={l.line}
                    className="flex flex-wrap justify-between gap-2 rounded-lg bg-slate-100 p-3"
                  >
                    <span>
                      {ref(l.ref)} · {display(l.amount)}{" "}
                      {l.stale ? " · Recheck required" : ""}
                    </span>
                    {l.posted && !l.stale ? (
                      <span>Approved adjustment</span>
                    ) : (
                      <button
                        className={link}
                        onClick={() => {
                          if (!note.trim()) {
                            fail("Enter a review note explaining the removal.");
                            return;
                          }
                          if (
                            confirm(
                              "Remove the match only? Any related journal stays posted.",
                            )
                          )
                            void run("undo", { line: l.line, note });
                        }}
                      >
                        Remove match
                      </button>
                    )}
                  </div>
                ))}
              {!pending && !!Number(r.remaining) && (
                <div className="space-y-3 rounded-lg border p-3">
                  <label className="block font-semibold">
                    Book candidate
                    <select
                      className={field}
                      value={line}
                      onChange={(e) => {
                        const l = candidates.find(
                          (x) => x.id === e.target.value,
                        );
                        choose(l?.id || "");
                        setAmount(
                          l
                            ? Math.min(
                                Math.abs(Number(l.remaining)),
                                Math.abs(Number(r.remaining)),
                              ).toFixed(2)
                            : "",
                        );
                      }}
                    >
                      <option value="">
                        Select from {candidates.length} same-direction entries
                      </option>
                      {candidates.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.date} · {l.ref} · {display(l.remaining)}{" "}
                          {l.remaining === r.remaining ? "· Same amount" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="grow font-semibold">
                      Amount to match
                      <input
                        className={field}
                        inputMode="decimal"
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                      />
                    </label>
                    <button
                      disabled={!line || !amount}
                      className={btn}
                      onClick={() => void run("match", { line, amount })}
                    >
                      Confirm match
                    </button>
                  </div>
                  <p className="text-xs text-slate-600">
                    For a split, match the first part and then review the
                    remaining amount.
                  </p>
                </div>
              )}
              {s.notes
                .filter((n) => n.index === row)
                .map((n, i) => (
                  <p
                    className="break-words border-s-2 border-emerald-600 ps-3"
                    key={i}
                  >
                    {n.body}
                    <small className="block text-slate-500">
                      {new Date(n.at).toLocaleString("en-GB", {
                        timeZone: "Asia/Karachi",
                      })}{" "}
                      PKT
                    </small>
                  </p>
                ))}
              <label className="block font-semibold">
                Review note
                <textarea
                  maxLength={300}
                  rows={2}
                  value={note}
                  onChange={(e) => write(e.target.value)}
                  className={field}
                  placeholder="Record the evidence reference or reason. Leave out personal details."
                />
              </label>
              <button
                disabled={!note.trim()}
                className={sec}
                onClick={() => void run("note", { note })}
              >
                Save note
              </button>
              {(pending || (data.canPropose && !!Number(r.remaining))) && (
                <details
                  className="rounded-lg border border-amber-200 bg-amber-50/50 p-3"
                  open={!!pending}
                >
                  <summary className="cursor-pointer font-semibold">
                    {pending ? "Pending adjustment" : "Suggest an adjustment"}
                  </summary>
                  <div className="mt-3 space-y-3">
                    {!pending ? (
                      <>
                        <p>
                          Use only for a verified bank charge or income that is
                          missing from the ledger. Check the listed candidates
                          first.
                        </p>
                        <label className="block font-semibold">
                          {credit ? "Expense account" : "Income account"}
                          <select
                            className={field}
                            value={offset}
                            onChange={(e) => allocate(e.target.value)}
                          >
                            <option value="">Select the other account</option>
                            {data.options
                              .filter(
                                (h) =>
                                  h.type === (credit ? "EXPENSE" : "INCOME"),
                              )
                              .map((h) => (
                                <option key={h.id} value={h.id}>
                                  {headName(h)}
                                </option>
                              ))}
                          </select>
                        </label>
                      </>
                    ) : (
                      <p className="break-words">{pending.note}</p>
                    )}
                    {counter && bank && (
                      <div className="space-y-1 rounded-lg bg-white p-3">
                        <b>
                          {r.date} · {data.currency}
                        </b>
                        <p>
                          Debit · {headName(credit ? counter : bank)} ·{" "}
                          {display(signed.replace("-", ""))}
                        </p>
                        <p>
                          Credit · {headName(credit ? bank : counter)} ·{" "}
                          {display(signed.replace("-", ""))}
                        </p>
                      </div>
                    )}
                    {pending ? (
                      <>
                        {pending.stale && (
                          <p className="font-semibold text-amber-900">
                            Books changed. Reject and prepare a fresh proposal.
                          </p>
                        )}
                        {pending.mine || !data.canDecide ? (
                          <p>Awaiting another authorized firm accountant.</p>
                        ) : (
                          <div className="flex flex-wrap gap-2">
                            <button
                              disabled={pending.stale || !counter}
                              className={btn}
                              onClick={() => {
                                if (
                                  confirm(
                                    "Post this balanced journal and match the bank line?",
                                  )
                                )
                                  void run("approve");
                              }}
                            >
                              Approve and post
                            </button>
                            <button
                              className={sec}
                              onClick={() => void run("reject")}
                            >
                              Reject proposal
                            </button>
                          </div>
                        )}
                      </>
                    ) : (
                      <button
                        disabled={!offset || !note.trim()}
                        className={btn}
                        onClick={() => void run("submit", { offset, note })}
                      >
                        Submit for independent review
                      </button>
                    )}
                  </div>
                </details>
              )}
            </section>
          </div>
        </fieldset>
      )}
    </main>
  );
}
