"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams,useSearchParams } from "next/navigation";
import { useWorkspace } from "@/components/AppShell";
import { ClientRequired } from "@/components/ClientRequired";
import { Card, Button } from "@/components/Card";
import { api, downloadBase64File, getBusinessId } from "@/lib/api";
const names: Record<string, string> = {
  receivables: "Receivable ageing",
  payables: "Payable ageing",
  ledger: "Account ledger",
  centres: "Cost centres",
  statements: "Comparative statements",
  workpapers: "Monthly working papers",
};
type Cell = string | number;
type Table = {
  title: string;
  columns: string[];
  rows: Cell[][];
  total?: Cell[];
  note?: string;
};
type Result = {
  businessId: string;
  maturityKey?: string;
  direct: boolean;
  firm: boolean;
  options: { id: string; label: string }[];
  report: {
    company: string;
    currency: string;
    period: string;
    tables: Table[];
  };
};
type Filters = {
  kind: string;
  from: string;
  to: string;
  filter: string;
  basis: string;
};
type RequestRow = {
  id: string;
  reference: string;
  format: string;
  requestedBy?: { name: string };
  status: string;
  filtersJson: Filters & { label: string };
};
type FileResult = {
  filename: string;
  reference: string;
  mimeType: string;
  contentBase64: string;
};
const field =
  "mt-1 block w-full rounded-md border border-slate-300 bg-white p-2";
const link = "font-medium text-emerald-800 underline";
const number = new Intl.NumberFormat("en-PK", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
export default function Page() {
  const { businessId } = useWorkspace(),
    { view } = useParams<{ view: string }>();
  return (
    <ClientRequired>
      {Object.hasOwn(names, view) ? (
        <Workspace key={businessId + view} company={businessId} kind={view} />
      ) : (
        <Link prefetch={false} href="/reports">Report builder</Link>
      )}
    </ClientRequired>
  );
}
function Workspace({ company, kind }: { company: string; kind: string }) {
  const { selectedBusiness, userId } = useWorkspace();
  const today = new Date(Date.now() + 18000000).toISOString().slice(0, 10);
  const month = String(selectedBusiness?.fiscalYearStartMonth || 7).padStart(
      2,
      "0",
    ),
    day = String(selectedBusiness?.fiscalYearStartDay || 1).padStart(2, "0");
  const start =
    String(
      Number(today.slice(0, 4)) - (today.slice(5) < month + "-" + day ? 1 : 0),
    ) +
    "-" +
    month +
    "-" +
    day;
  const selectedMonth=useSearchParams().get("month")||"";
  const end=kind==="workpapers"&&/^\d{4}-(0[1-9]|1[0-2])$/.test(selectedMonth)&&selectedMonth<today.slice(0,7)&&selectedMonth>='1901-02'?new Date(Date.UTC(Number(selectedMonth.slice(0,4)),Number(selectedMonth.slice(5)),0)).toISOString().slice(0,10):today;
  const [input, setInput] = useState<Filters>({
      kind,
      from: kind==="workpapers"?end.slice(0,7)+"-01":start,
      to: end,
      filter: "",
      basis: kind==="workpapers"?"management":"ifrs",
    }),
    [applied, setApplied] = useState<Filters>(),
    [data, setData] = useState<Result>(),
    [requests, setRequests] = useState<RequestRow[]>([]);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [format, setFormat] = useState("xlsx");
  const lock = useRef(false);
  const [schedule,setSchedule] = useState<string>();
  const [portions,setPortions] = useState<string[]>();
  const scheduleRows = data?.report.tables.find(t => t.title === "Maturity by account")?.rows;
  const base = "/analysis/businesses/" + company,
    aged = ["receivables", "payables"].includes(kind);
  const title = aged ? "Party" : kind === "centres" ? "Cost centre" : "Account";
  const storageKey = JSON.stringify(['hisabdost:report-view',userId,company,kind]);
  function saveView(){
    try{sessionStorage.setItem(storageKey, JSON.stringify(input));setNotice('Filters saved for this tab and company.')}catch{setError('Unable to save filters in this browser.')}
  }
  function loadView(){
    try{
      const saved = JSON.parse(sessionStorage.getItem(storageKey)||'null');
      if(!saved||saved.kind!==kind||typeof saved.filter!=='string'||(saved.filter&&!data?.options.some(o=>o.id===saved.filter))||!['management','ifrs'].includes(saved.basis)||![saved.from,saved.to].every(d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)))throw Error();
      setInput({kind,from:saved.from,to:saved.to,filter:saved.filter,basis:saved.basis});
      setError('');setNotice('Saved filters restored. Run the report to refresh values.');
    }catch{setError('No matching saved view in this tab.')}
  }
  const dirty = JSON.stringify(input) !== JSON.stringify(applied);
  async function run(
    action: "view" | "request" | "export" | "approved" | "rejected",
    row?: RequestRow,
    maturity?: string,
  ) {
    if (lock.current || getBusinessId() !== company) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    const post = (body: object) => ({
      method: "POST",
      body: JSON.stringify(body),
    });
    try {
      if (action === "view") {
        const r = await api<Result>(base + "/view", post({...input,maturity}));
        if (getBusinessId() !== company || r.businessId !== company) return;
        setSchedule(maturity);
        setPortions(undefined);
        setData(r);
        setApplied(input);
      } else if (action === "request" || action === "export") {
        const r = await api<FileResult>(
          base + "/" + action,
          post(
            row
              ? { ...row.filtersJson, format: row.format, approval: row.id }
              : { ...applied, format, maturity:schedule },
          ),
        );
        if (getBusinessId() !== company) return;
        if (action === "export")
          downloadBase64File(r.filename, r.mimeType, r.contentBase64);
        setNotice(
          (action === "request" ? "Requested " : "Exported ") + r.reference,
        );
      } else if (row) {
        if (
          !confirm(
            (action === "approved" ? "Approve " : "Reject ") +
              row.reference +
              " · " +
              row.format.toUpperCase() +
              " · " +
              row.filtersJson.label +
              "?",
          )
        )
          return;
        await api(
          "/accounting/businesses/" +
            company +
            "/reporting/export-requests/" +
            row.id +
            "/decision",
          post({ decision: action }),
        );
        setNotice(row.reference + " " + action);
      }
      const list = await api<RequestRow[]>(base + "/requests");
      if (getBusinessId() === company)
        setRequests(list.filter((r) => r.filtersJson.kind === kind));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Report unavailable.");
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  useEffect(() => {
    void run("view");
  }, []);
  function render(v: Cell, col: string) {
    if (typeof v === "number") return number.format(v);
    if ((col === "Journal" || col === "Reference") && /^JE-\d{4}-\d+$/.test(v))
      return (
        <Link prefetch={false} className={link} href={"/journals/reference/" + v}>
          {v}
        </Link>
      );
    if (col === "Reference" && /^(INV|PUR|EXP)-\d{4}-\d+$/.test(v))
      return (
        <Link prefetch={false}
          className={link}
          href={
            "/" +
            (v.startsWith("INV")
              ? "invoices"
              : v.startsWith("PUR")
                ? "purchases"
                : "expenses") +
            "/reference/" +
            v +
            "?company=" +
            company
          }
        >
          {v}
        </Link>
      );
    return v;
  }
  return (
    <div className="space-y-4 text-sm">
      <header>
        <p className="text-xs font-semibold uppercase tracking-widest text-emerald-800">
          Reporting · {selectedBusiness?.name}
        </p>
        <h1 className="my-2 text-2xl font-semibold">{names[kind]}</h1>
        <nav className="flex flex-wrap gap-4 print:hidden">
          {Object.keys(names).map((n) => (
            <Link prefetch={false}
              key={n}
              href={"/reports/" + n}
              className={
                n === kind
                  ? "border-b-2 border-emerald-700 font-semibold"
                  : "text-slate-600"
              }
            >
              {names[n]}
            </Link>
          ))}
        </nav>
      </header>
      <Card>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run("view");
          }}
        >
          <fieldset className="flex flex-wrap items-end gap-3" disabled={busy}>
            {!aged && kind!=="workpapers" && (
              <label>
                From
                <input
                  className={field}
                  required
                  type="date"
                  max={input.to}
                  value={input.from}
                  onChange={(e) => setInput({ ...input, from: e.target.value })}
                />
              </label>
            )}
            <label>
              {aged ? "As of" : "Through"}
              <input
                className={field}
                required
                type="date"
                max={today}
                value={input.to}
                onChange={(e) => setInput({ ...input, to: e.target.value, ...(kind==="workpapers"?{from:e.target.value.slice(0,7)+"-01"}:{}) })}
              />
            </label>
            {kind==="workpapers"? <p className="max-w-xs text-xs text-slate-600">Includes entries from the first of the selected month. A changed report needs a fresh export approval.</p> : kind === "statements" ? (
              <label>
                Presentation
                <select
                  className={field}
                  value={input.basis}
                  onChange={(e) =>
                    setInput({ ...input, basis: e.target.value })
                  }
                >
                  <option value="ifrs">IFRS review with comparative notes</option>
                  <option value="management">Management review</option>
                </select>
              </label>
            ) : (
              <label className="min-w-0 flex-1">
                {title}
                <select
                  className={field}
                  value={input.filter}
                  onChange={(e) =>
                    setInput({ ...input, filter: e.target.value })
                  }
                >
                  <option value="">All</option>
                  {data?.options.map((o) => (
                    <option value={o.id} key={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <Button type="submit">Run report</Button>
            {userId&&data&&<><button className={link} type="button" onClick={saveView} disabled={dirty}>Save view</button>
            <button className={link} type="button" onClick={loadView}>Restore view</button></>}
          </fieldset>
        </form>
      </Card>
      {error && (
        <p role="alert" className="rounded bg-red-50 p-3 text-red-800">
          {error}
        </p>
      )}
      {busy && <p role="status">Checking report…</p>}
      {notice && (
        <p role="status" className="rounded bg-emerald-50 p-3 text-emerald-800">
          {notice}
        </p>
      )}
      {dirty && data && <p>Run the report to apply these filters.</p>}
      {data && !dirty && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {data.report.company} · {data.report.period} ·{" "}
              {data.report.currency}
            </span>
            <div className="flex flex-wrap items-center gap-3 print:hidden">
              <select
                className="rounded border p-2"
                aria-label="Export format"
                value={format}
                onChange={(e) => setFormat(e.target.value)}
              >
                {["xlsx", "csv", "pdf"].map((f) => (
                  <option value={f} key={f}>
                    {f.toUpperCase()}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                disabled={busy || Boolean(portions)}
                onClick={() => run(data.direct ? "export" : "request")}
              >
                {data.direct ? "Download report" : "Request export"}
              </Button>
              <Link prefetch={false} href="/export-history" className={link}>
                Export history
              </Link>
            </div>
          </div>
          {data.report.tables.some(t => t.title === "Presentation review") && (
            <aside className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
              <strong>For accountant review</strong>
              <p className="mt-1">Compare signed balances, check the opening position and review the disclosure questions below. Other comprehensive income and maturity classifications require supporting records. Export approval does not certify IFRS compliance.</p>
            </aside>
          )}
          {data.maturityKey && scheduleRows && scheduleRows.length > 0 && (
            <section className="rounded-lg border bg-white p-4 text-sm print:hidden">
              <h2 className="font-semibold">Current and non-current balances</h2>
              <p className="my-2 text-slate-600">Use documented settlement terms for each date. Blank amounts stay unclassified. Applying a split updates this report and its downloads only. Running a new report clears the worksheet.</p>
              {!portions ? <button type="button" className={link} disabled={busy}
                onClick={() => setPortions(scheduleRows.map(r => typeof r[4] === 'number' ? String(Math.abs(r[4])) : ''))}>
                Classify balances
              </button> : (
                <form onSubmit={event => {
                  event.preventDefault();
                  void run('view',undefined,JSON.stringify([data.maturityKey,...portions]));
                }}>
                  <p className="mb-2">Enter the current portion as a positive amount, or 0 for entirely non-current. The report retains the original sign and calculates the remainder.</p>
                  <fieldset disabled={busy} className="max-h-80 overflow-auto rounded border p-2">
                    {scheduleRows.map(([date,group,account,total],i) => (
                      <label key={i} className="flex flex-wrap items-center justify-between gap-2 border-b px-2 py-2 last:border-0">
                        <span className="min-w-0 break-words"><span className="block text-xs text-slate-600">{date} · {group}</span>{account} · {number.format(Number(total))}</span>
                        <span className="text-xs font-medium">Current portion
                          <input type="number" className={field} inputMode="decimal" min="0" max={Math.abs(Number(total))} step="0.01"
                            placeholder="Unclassified" value={portions[i]} onChange={e=>{
                              const next=portions.slice();
                              next[i]=e.target.value;
                              setPortions(next);
                            }}/>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                  <div className="mt-3 flex flex-wrap gap-3">
                    <Button type="submit" disabled={busy}>Apply classifications</Button>
                    <button type="button" className={link} disabled={busy} onClick={()=>setPortions(undefined)}>Cancel</button>
                  </div>
                </form>
              )}
              {schedule && !portions && <p className="mt-2 text-emerald-800" role="status">Classifications applied to this report.</p>}
            </section>
          )}
          {data.report.tables.map((t) => (
            <section
              key={t.title}
              className="min-w-0 overflow-hidden rounded-lg border bg-white"
            >
              <h2 className="border-b p-4 font-semibold">{t.title}</h2>
              <div className="max-h-[65vh] overflow-auto">
                <table className="w-full text-left text-sm tabular-nums">
                  <thead className="sticky top-0 bg-slate-100">
                    <tr>
                      {t.columns.map((c) => (
                        <th
                          className="whitespace-nowrap px-3 py-2 font-medium"
                          key={c}
                        >
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {t.rows.map((r, i) => (
                      <tr key={i} className="border-t hover:bg-slate-50">
                        {r.map((v, j) => (
                          <td
                            className={
                              "min-w-20 max-w-sm break-words px-3 py-2 " +
                              (typeof v === "number"
                                ? "whitespace-nowrap text-right"
                                : "")
                            }
                            key={j}
                          >
                            {render(v, t.columns[j])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                  {t.total && (
                    <tfoot className="sticky bottom-0 bg-emerald-50 font-semibold">
                      <tr>
                        {t.total.map((v, i) => (
                          <td
                            key={i}
                            className={
                              "px-3 py-2 " +
                              (typeof v === "number" ? "text-right" : "")
                            }
                          >
                            {render(v, t.columns[i])}
                          </td>
                        ))}
                      </tr>
                    </tfoot>
                  )}
                </table>
                {!t.rows.length && (
                  <p className="p-4 text-slate-500">No matching entries.</p>
                )}
              </div>
              {t.note && (
                <p className="border-t p-3 text-xs text-slate-600">{t.note}</p>
              )}
            </section>
          ))}
        </>
      )}
      {requests.length > 0 && (
        <Card>
          <h2 className="font-semibold">Export approvals</h2>
          {requests.map((r) => (
            <div className="mt-3 flex flex-wrap gap-3 border-t pt-3" key={r.id}>
              <span>
                {r.reference} · {r.requestedBy?.name} · {r.format.toUpperCase()}{" "}
                · {r.filtersJson.label} · {r.filtersJson.basis} · {r.status}
              </span>
              {data?.firm && r.status === "pending" && (
                <>
                  <button
                    disabled={busy}
                    className={link}
                    onClick={() => run("approved", r)}
                  >
                    Approve
                  </button>
                  <button
                    disabled={busy}
                    className={link}
                    onClick={() => run("rejected", r)}
                  >
                    Reject
                  </button>
                </>
              )}
              {!data?.firm && r.status === "approved" && (
                <button
                  disabled={busy}
                  className={link}
                  onClick={() => run("export", r)}
                >
                  Download approved file
                </button>
              )}
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
