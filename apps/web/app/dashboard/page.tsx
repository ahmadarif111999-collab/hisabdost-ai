'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { AppShell, useWorkspace } from '@/components/AppShell';
import { ClientRequired } from '@/components/ClientRequired';
import { Button, Card, Input } from '@/components/Card';
import { api } from '@/lib/api';

type Preferences = { version: number; metrics: string[]; accountCodes: string[] };
type Account = { id: string; code: string; name: string; type: string; balance: number };
type Month = { month: string; income: number; expenses: number; profit: number };
type Dashboard = {
  businessId: string; companyName: string; currency: string; canCustomize: boolean;
  preferences: Preferences; accounts: Account[]; series: Month[];
  workflow: { invoices: number; approvals: number; reportRequests: number };
  period: { from: string; to: string; calendarWarning: boolean };
  metrics: { sales: number; purchases: number; expenses: number; profit: number; cashBank: number; receivables: number; payables: number; missingDocuments: number };
};
const metricLabels: Record<string, string> = { sales: 'Income', purchases: 'Purchases', expenses: 'Expenses', profit: 'Net profit', cashBank: 'Cash, bank & wallet', receivables: 'Receivables', payables: 'Payables', missingDocuments: 'Missing documents', approvals: 'AI approvals', reportRequests: 'Report requests' };
const financialKeys = ['cashBank','receivables','payables','sales','purchases','expenses','profit'] as const;
function format(value: number, currency: string) { return `${currency} ${value.toLocaleString('en-PK', { maximumFractionDigits: 2 })}`; }
function toggle(items: string[], value: string) { return items.includes(value) ? items.filter(x => x !== value) : [...items, value]; }

export default function DashboardPage() {
  const { businessId } = useWorkspace();
  return <AppShell><ClientRequired><DashboardWorkspace key={businessId} businessId={businessId} /></ClientRequired></AppShell>;
}

function DashboardWorkspace({ businessId }: { businessId: string }) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<Preferences | null>(null);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const {selectedBusiness} = useWorkspace();
  const [duration,setDuration] = useState<number | null>(null);
  const request = useRef<AbortController | null>(null);
  const requestVersion = useRef(0);
  const inFlight = useRef(false);
  const mounted = useRef(true);

  async function load() {
    const version = ++requestVersion.current;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const mark = performance.getEntriesByName('hd-open-client','mark').at(-1);
    const now = performance.now();
    const started = mark && now-mark.startTime < 15000 ? mark.startTime : now;
    performance.clearMarks('hd-open-client');
    setDuration(null);
    setLoading(true); setError(''); setData(null);
    try {
      const response = await api<Dashboard>(`/accounting/businesses/${businessId}/workspace-dashboard`, {signal:controller.signal});
      if (version !== requestVersion.current) return;
      if (response.businessId !== businessId) throw new Error('Dashboard client mismatch. Refresh the workspace.');
      if (!Array.isArray(response.series) || !response.metrics || !response.period || !response.workflow || !Array.isArray(response.accounts) || !Array.isArray(response.preferences?.metrics) || !Array.isArray(response.preferences?.accountCodes))
        throw new Error('Incomplete dashboard response. Try again.');
      setData(response);
      setDuration(Math.round(performance.now()-started));
    } catch (err) { if (version === requestVersion.current) setError(err instanceof Error ? err.message : 'Could not load dashboard'); }
    finally { if (version === requestVersion.current) setLoading(false); }
  }
  useEffect(() => { mounted.current = true; void load(); return () => { mounted.current = false; requestVersion.current++; request.current?.abort(); }; }, [businessId]);

  async function save() {
    if (!draft || !data?.canCustomize || inFlight.current) return;
    inFlight.current = true; setSaving(true); setMessage(''); setError('');
    try {
      const preferences = await api<Preferences>(`/businesses/${businessId}/dashboard-preferences`, { method: 'PATCH', body: JSON.stringify({ metrics: draft.metrics, accountCodes: draft.accountCodes }) });
      if (!mounted.current) return;
      setData(current => current ? { ...current, preferences } : current); setDraft(null); setMessage('Dashboard preferences saved.');
    } catch (err) { if (mounted.current) setError(err instanceof Error ? err.message : 'Could not save preferences'); }
    finally { inFlight.current = false; if (mounted.current) setSaving(false); }
  }
  const shown = (key: string) => data?.preferences.metrics.includes(key);
  const watched = data ? data.accounts.filter(a => data.preferences.accountCodes.includes(a.code)) : [];
  const actionCards = data ? [
    { key: 'missingDocuments', label: 'Missing documents', value: data.metrics.missingDocuments, href: '/documents?missing=true' },
    { key: 'approvals', label: 'Pending AI approvals', value: data.workflow.approvals, href: '/approvals?status=pending&scope=client' },
    { key: 'reportRequests', label: 'Pending report requests', value: data.workflow.reportRequests, href: '/report-requests?status=pending&scope=client' },
    { key: 'invoices', label: 'Client-issued pending invoices', value: data.workflow.invoices, href: '/invoices?status=pending' },
  ].filter(a => a.key === 'invoices' || shown(a.key)) : [];
  const accountHref = (code: string) => { const a = data?.accounts.find(a=>a.code===code); return a && data ? `/ledgers?account=${encodeURIComponent(a.id)}&from=${data.period.from}&to=${data.period.to}` : '/ledgers'; };
  const links: Record<string, string> = { cashBank:'/cash-bank', receivables:accountHref('1100'), payables:accountHref('2000'), sales:'/financial-statements', purchases:'/purchases', expenses:'/expenses', profit:'/financial-statements' };
  return <div className="mx-auto max-w-7xl space-y-5 px-4 py-6">
    <div className="hd-page-heading flex flex-wrap items-center justify-between gap-4">
      <div><p className="text-xs font-semibold uppercase tracking-widest text-emerald-700">Client financial workspace</p><h1 className="mt-1 text-2xl font-bold text-slate-900">{data?.companyName || selectedBusiness?.name || 'Client dashboard'}</h1><p className="mt-1 text-sm text-slate-500">{data ? `Configured fiscal year to date · ${data.period.from} – ${data.period.to} (Pakistan accounting dates)` : 'Financial performance and account monitoring'}{duration !== null && <span className="whitespace-nowrap" title="Time to receive and validate this dashboard"> · Loaded in {duration} ms</span>}</p></div>
      <div className="flex flex-wrap gap-2"><button type="button" className="rounded-md border px-3 py-2 text-sm font-medium" onClick={() => { setDraft(null); setMessage(''); void load(); }} disabled={loading || saving}>{error && !data ? 'Retry' : 'Refresh'}</button>{data?.canCustomize && <Button type="button" disabled={saving} onClick={() => { setSearch(''); setDraft({ ...data.preferences, metrics: [...data.preferences.metrics], accountCodes: [...data.preferences.accountCodes] }); }}>Customize dashboard</Button>}</div>
    </div>
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p>}
    {message && <Card className="border-emerald-200 bg-emerald-50 text-sm text-emerald-800">{message}</Card>}
    {loading && <Card><p role="status">Loading financial workspace…</p></Card>}
    {data && !loading && <>
      {data.period.calendarWarning && <Card className="border-amber-200 bg-amber-50 text-sm text-amber-900">Overlapping accounting periods detected. Figures use the configured fiscal calendar and posted entry dates; review the calendar before relying on period reports. <Link href="/periods" className="font-semibold underline">Review accounting periods</Link></Card>}
      {draft && <Card><div className="flex items-center justify-between gap-2"><h2 className="text-lg font-semibold">Dashboard preferences</h2><button type="button" disabled={saving} onClick={() => setDraft(null)} className="text-sm text-slate-600">Cancel</button></div>
        <p className="mt-1 text-sm text-slate-500">Saved for this company. Only authorized firm users can edit the shared configuration.</p>
        <fieldset className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3" disabled={saving}><legend className="mb-2 text-sm font-semibold">Financial indicators and actions</legend>{Object.entries(metricLabels).map(([key,label]) => <label key={key} className="flex gap-2 rounded border p-2 text-sm"><input type="checkbox" checked={draft.metrics.includes(key)} onChange={() => setDraft(d => d ? { ...d, metrics: toggle(d.metrics,key) } : d)} />{label}</label>)}</fieldset>
        <h3 className="mb-2 mt-4 text-sm font-semibold">Important accounts</h3><Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search account name or code" aria-label="Search accounts" />
        <div className="mt-2 max-h-56 overflow-auto rounded border p-2">{data.accounts.filter(a => `${a.code} ${a.name}`.toLowerCase().includes(search.toLowerCase())).map(a => <label key={a.id} className="flex gap-2 border-b border-slate-100 p-2 text-sm"><input type="checkbox" disabled={saving} checked={draft.accountCodes.includes(a.code)} onChange={() => setDraft(d => d ? { ...d, accountCodes: toggle(d.accountCodes,a.code) } : d)} />{a.code} · {a.name}</label>)}</div>
        <div className="mt-4 flex justify-end"><Button type="button" disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save configuration'}</Button></div>
      </Card>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{financialKeys.filter(shown).map(key => <Link key={key} href={links[key]} className="group rounded-lg border border-slate-200 bg-white p-4 shadow-sm hover:border-emerald-400"><div className="flex justify-between gap-2 text-xs font-medium uppercase tracking-wide text-slate-500"><span>{metricLabels[key]}</span><span aria-hidden="true">↗</span></div><p className={`mt-3 text-2xl font-bold tabular-nums ${data.metrics[key] < 0 ? 'text-red-700' : 'text-slate-900'}`}>{format(data.metrics[key],data.currency)}</p><p className="mt-2 text-xs text-slate-500">{key === 'cashBank' || key === 'receivables' || key === 'payables' ? 'Default control accounts · as of today' : 'Fiscal year to date'}</p></Link>)}</div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        {(shown('sales') || shown('expenses') || shown('profit')) && <Card className="xl:col-span-3"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Financial performance</h2><span className="text-xs text-slate-500">Fiscal year to date · {data.currency}</span></div><Performance series={data.series} currency={data.currency} keys={([['income','sales'],['expenses','expenses'],['profit','profit']] as const).filter(([,metric])=>shown(metric)).map(([key])=>key)} /><Link className="text-sm font-semibold text-emerald-700" href="/financial-statements">Open financial statements →</Link></Card>}
        <Card className={(shown('sales') || shown('expenses') || shown('profit')) ? 'xl:col-span-2' : 'xl:col-span-5'}><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Accounts to monitor</h2><Link href="/accounts" className="text-sm text-emerald-700">Chart of accounts →</Link></div><p className="mt-1 text-xs text-slate-500">Posted ledger balances as of today; debit/credit shown explicitly.</p><div className="mt-3 max-h-80 overflow-auto">{watched.map(a => { const debit = ['ASSET','EXPENSE'].includes(a.type) ? a.balance >= 0 : a.balance < 0; return <Link key={a.id} href={`/ledgers?account=${encodeURIComponent(a.id)}&from=${data.period.from}&to=${data.period.to}`} className="flex items-center justify-between gap-3 border-b border-slate-100 py-3 hover:bg-slate-50"><span><span className="block text-sm font-medium">{a.name}</span><span className="text-xs text-slate-500">{a.code} · {a.type}</span></span><span className="text-right text-sm font-semibold tabular-nums">{format(Math.abs(a.balance),data.currency)}{a.balance !== 0 ? debit ? ' Dr' : ' Cr' : ''} <span className="text-emerald-700">›</span></span></Link>; })}{!watched.length && <p className="py-5 text-sm text-slate-500">No accounts selected for monitoring.</p>}</div></Card>
      </div>
      <Card><h2 className="text-lg font-semibold">Action centre</h2><div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{actionCards.map(a => <Link key={a.key} href={a.href} className="rounded-lg border border-slate-200 p-3 hover:border-emerald-400"><p className="text-sm text-slate-600">{a.label}</p><p className="mt-2 text-xl font-bold">{a.value ?? 'Unavailable'}</p><p className="mt-2 text-xs font-medium text-emerald-700">Open register →</p></Link>)}</div></Card>
      <div className="flex flex-wrap gap-2">{[['Record transaction','/transactions'],['Upload document','/documents'],['Ask AI','/chat'],['Report builder','/reports']].map(([label,href])=><Link key={href} href={href} className="rounded-md border bg-white px-4 py-2 text-sm font-medium hover:border-emerald-400">{label}</Link>)}</div>
    </>}
  </div>;
}

function Performance({ series, currency, keys }: { series: Month[]; currency: string; keys: Array<'income'|'expenses'|'profit'> }) {
  const colors = { income: '#087c65', expenses: '#94a3b8', profit: '#263e50' };
  const low = Math.min(0, ...series.flatMap(m => keys.map(k => m[k])));
  const high = Math.max(0, ...series.flatMap(m => keys.map(k => m[k])));
  const span = high - low || 1;
  const width = Math.max(360, series.length * 55 + 48), height = 176;
  const y = (value: number) => 12 + (high - value) / span * 132;
  const zero = y(0);
  return <div className="my-4"><div className="flex flex-wrap gap-4 text-xs">{keys.map(key => <span key={key} className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: colors[key] }} />{key === 'income' ? 'Income' : key === 'expenses' ? 'Expenses' : 'Profit'}</span>)}</div>
    <div className="overflow-x-auto focus-visible:outline-emerald-700" role="region" aria-label="Monthly performance" tabIndex={0}><svg viewBox={`0 0 ${width} ${height}`} className="mt-3 w-full" style={{ minWidth: width }} role="img" aria-label="Monthly income, expense and profit chart"><line x1="8" x2={width-8} y1={zero} y2={zero} stroke="#cbd5e1" />{series.map((m,i)=><g key={m.month}>{keys.map((k,j)=><rect key={k} x={24+i*55+j*12} y={Math.min(y(m[k]),zero)} width="10" height={Math.abs(y(m[k])-zero)} fill={colors[k]} rx="1"><title>{m.month} {k}: {format(m[k],currency)}</title></rect>)}<text x={36+i*55} y="164" fontSize="10" textAnchor="middle" fill="#64748b">{m.month.slice(2)}</text></g>)}</svg></div>
    <details className="mt-2 text-xs text-slate-600"><summary className="cursor-pointer">View monthly values</summary><div className="mt-2 overflow-x-auto"><table className="w-full text-right"><thead><tr><th className="text-left">Month</th>{keys.map(k=><th key={k}>{k}</th>)}</tr></thead><tbody>{series.map(m=><tr key={m.month} className="border-t"><td className="py-1 text-left">{m.month}</td>{keys.map(k=><td key={k}>{format(m[k],currency)}</td>)}</tr>)}</tbody></table></div></details></div>;
}
