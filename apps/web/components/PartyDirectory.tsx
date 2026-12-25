'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useWorkspace } from '@/components/AppShell';
import { ClientRequired } from '@/components/ClientRequired';
import { Button, Card, Input, Select } from '@/components/Card';
import { api } from '@/lib/api';
import { taxIdentifierErrors } from '@pakbooks/shared/tax-identifiers.cjs';

type Kind = 'customer' | 'vendor';
type Profile = { name: string; code: string | null; contactPerson: string | null; phone: string | null; email: string | null; ntn: string | null; strn: string | null; address: string | null; isSalesTaxRegistered: boolean | null; paymentTermsDays: number | null; defaultAccountId: string | null; isActive: boolean };
type Party = Profile & { id: string; updatedAt: string };
type Account = { id: string; code: string; name: string };
type Directory = { businessId: string; kind: Kind; canManage: boolean; rows: Party[]; accounts: Account[] };
type Draft = Profile & { id?: string; expectedUpdatedAt?: string };
const blank = (): Draft => ({ name: '', code: null, contactPerson: null, phone: null, email: null, ntn: null, strn: null, address: null, isSalesTaxRegistered: null, paymentTermsDays: null, defaultAccountId: null, isActive: true });
const fields = [['name','Display / legal name',200],['code','Party code (optional)',60],['contactPerson','Contact person',200],['phone','Phone',60],['email','Email',254]] as const;
function toDraft(row: Party): Draft {
  const { id, name, code, contactPerson, phone, email, ntn, strn, address, isSalesTaxRegistered, paymentTermsDays, defaultAccountId, isActive, updatedAt } = row;
  return { id, name, code, contactPerson, phone, email, ntn, strn, address, isSalesTaxRegistered, paymentTermsDays, defaultAccountId, isActive, expectedUpdatedAt: updatedAt };
}

export function PartyDirectory({ kind }: { kind: Kind }) {
  const { businessId } = useWorkspace();
  return <ClientRequired><DirectoryWorkspace key={`${businessId}:${kind}`} businessId={businessId} kind={kind} /></ClientRequired>;
}
function DirectoryWorkspace({ businessId, kind }: { businessId: string; kind: Kind }) {
  const { selectedBusiness } = useWorkspace();
  const [data,setData] = useState<Directory | null>(null);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  const [message,setMessage] = useState('');
  const [search,setSearch] = useState('');
  const [status,setStatus] = useState('all');
  const [draft,setDraft] = useState<Draft | null>(null);
  const [saving,setSaving] = useState(false);
  const [page,setPage] = useState(0);
  const version = useRef(0);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const singular = kind === 'customer' ? 'Customer' : 'Vendor';
  const endpoint = `/businesses/${encodeURIComponent(businessId)}/parties/${kind}`;
  async function load() {
    const request = ++version.current;
    setLoading(true); setError('');
    try {
      const result = await api<Directory>(endpoint);
      if (request !== version.current) return;
      if (result.businessId !== businessId || result.kind !== kind) throw new Error('Directory client mismatch. Refresh the workspace.');
      setData(result);
    } catch (e) { if (request === version.current) { setError(e instanceof Error ? e.message : 'Could not load directory.'); setData(null); } }
    finally { if (request === version.current) setLoading(false); }
  }
  useEffect(() => { mounted.current = true; void load(); return () => { mounted.current = false; version.current++; }; }, [businessId,kind]);
  function change<K extends keyof Draft>(key: K, value: Draft[K]) { setDraft(old => old ? { ...old, [key]: value } : old); }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || !data?.canManage || inFlight.current) return;
    const { id, ...payload } = draft;
    if(payload.phone?.trim() && payload.phone!==data.rows.find(r=>r.id===id)?.phone && (!/^\+?[0-9() .-]+$/.test(payload.phone.trim()) || !/^\d{7,15}$/.test(payload.phone.replace(/\D/g,'')))){setError('Phone must contain 7 to 15 digits, with optional + and separators.');return;}
    const taxError = Object.values(taxIdentifierErrors(draft, data.rows.find(row=>row.id===id)))[0];
    if (taxError) { setError(taxError); return; }
    if (!payload.isActive && (!id || data.rows.find(row=>row.id===id)?.isActive) && !window.confirm(`Deactivate this ${kind}? Historical records and settlement remain available.`)) return;
    inFlight.current = true; setSaving(true); setError(''); setMessage('');
    try {
      await api<Party>(id ? `${endpoint}/${encodeURIComponent(id)}` : endpoint, { method: id ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
      if (!mounted.current) return;
      setDraft(null); setMessage(`${singular} ${id ? 'updated' : 'created'} successfully.`); setPage(0); await load();
    } catch(e) { if (mounted.current) setError(e instanceof Error ? e.message : 'Could not save. Refresh before retrying if the outcome is uncertain.'); }
    finally { inFlight.current = false; if (mounted.current) setSaving(false); }
  }
  const rows = data?.rows ?? [];
  const active = rows.filter(row => row.isActive).length;
  const taxErrors = draft ? taxIdentifierErrors(draft, rows.find(row=>row.id===draft.id)) : {};
  const allTaxErrors = draft ? taxIdentifierErrors(draft) : {};
  const query = search.trim().toLowerCase();
  const filtered = rows.filter(row => (status === 'all' || row.isActive === (status === 'active')) && [row.name,row.code,row.contactPerson,row.phone,row.email,row.ntn,row.strn,row.address].some(v => (v ?? '').toLowerCase().includes(query)));
  const size = 25, maxPage = Math.max(0,Math.ceil(filtered.length/size)-1), currentPage = Math.min(page,maxPage);
  const pageRows = filtered.slice(currentPage*size,(currentPage+1)*size);
  const accountLabel = (id: string | null) => id ? data?.accounts.find(a=>a.id===id) : undefined;
  return <div className="space-y-4">
    <Card><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">{kind==='customer'?'Sales':'Purchasing'} / Master data</p><h1 className="mt-1 text-2xl font-bold text-slate-900">{singular} directory</h1><p className="mt-1 text-sm text-slate-500">{selectedBusiness?.name} · Manage contact, tax and accounting preferences.</p></div><div className="flex gap-2"><button type="button" disabled={loading||saving} className="rounded-md border px-3 py-2 text-sm" onClick={()=>{setDraft(null);void load();}}>Refresh</button>{data?.canManage&&<Button type="button" disabled={saving||loading||!!draft} onClick={()=>{setDraft(blank());setError('');setMessage('');}}>+ New {kind}</Button>}</div></div><div className="mt-3 flex gap-4 text-sm"><Link className="font-medium text-emerald-700 hover:underline" href={`${kind==='customer'?'/customers':'/vendors'}/subledger`}>{kind==='customer'?'Receivables':'Payables'} subledger →</Link><Link className="text-emerald-700 hover:underline" href={kind==='customer'?'/invoices':'/purchases'}>{kind==='customer'?'Invoice register':'Purchase register'} →</Link><Link className="text-slate-600 hover:underline" href={kind==='customer'?'/vendors':'/customers'}>{kind==='customer'?'Vendor directory':'Customer directory'}</Link></div></Card>
    {error&&<div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
    {message&&<div role="status" className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{message}</div>}
    {loading&&<Card><p className="text-sm text-slate-600">Loading {kind}s…</p></Card>}
    {data&&<>
      <div className="grid gap-3 sm:grid-cols-3">{([['Total',rows.length],['Active',active],['Inactive',rows.length-active]] as const).map(([label,count])=><Card key={label}><p className="text-sm text-slate-500">{label} {kind}s</p><p className="mt-2 text-2xl font-semibold tabular-nums">{count}</p></Card>)}</div>
      {draft&&<Card><div className="flex items-center justify-between"><h2 className="text-lg font-semibold">{draft.id?`${data.canManage?'Edit':'View'} ${kind}`:`New ${kind}`}</h2><button type="button" disabled={saving} className="text-sm text-slate-600" onClick={()=>setDraft(null)}>Close</button></div><form onSubmit={save} className="mt-4 space-y-4"><fieldset disabled={saving||!data.canManage} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {fields.map(([key,label,max])=><label key={key} className="block text-sm font-medium text-slate-700">{label}<Input className="mt-1" type={key==='email'?'email':'text'} required={key==='name'} maxLength={max} value={draft[key]??''} onChange={e=>change(key,e.target.value)} /></label>)}
        {(['ntn','strn'] as const).map(key=><label key={key} className="block text-sm font-medium text-slate-700">{key==='ntn'?'NTN / CNIC (optional)':'Federal STRN'}<Input className="mt-1" type="text" autoComplete="off" inputMode={key==='strn'?'numeric':'text'} aria-invalid={!!taxErrors[key]} value={draft[key]??''} onChange={e=>change(key,e.target.value||null)}/><span className="block text-xs text-slate-500">{key==='ntn'?'7-digit NTN or 13-digit CNIC; standard hyphens accepted.':'13 digits, no spaces or dashes.'}</span>{taxErrors[key]?<span role="alert" className="block text-xs text-red-700">{taxErrors[key]}</span>:allTaxErrors[key]?<span className="block text-xs text-amber-700">Existing identifier needs review. Unchanged value is preserved.</span>:null}</label>)}
        <label className="block text-sm font-medium text-slate-700">Sales tax registration<Select className="mt-1" value={draft.isSalesTaxRegistered===null?'unknown':draft.isSalesTaxRegistered?'yes':'no'} onChange={e=>change('isSalesTaxRegistered',e.target.value==='unknown'?null:e.target.value==='yes')}><option value="unknown">Not specified</option><option value="yes">Registered</option><option value="no">Not registered</option></Select>{taxErrors.isSalesTaxRegistered?<span role="alert" className="block text-xs text-red-700">{taxErrors.isSalesTaxRegistered}</span>:allTaxErrors.isSalesTaxRegistered?<span className="block text-xs text-amber-700">Existing registration status needs review.</span>:null}</label>
        <label className="block text-sm font-medium text-slate-700">Payment terms (days)<Input className="mt-1" type="number" min="0" max="365" step="1" placeholder="0 = immediate" value={draft.paymentTermsDays??''} onChange={e=>change('paymentTermsDays',e.target.value===''?null:Number(e.target.value))}/></label>
        <label className="block text-sm font-medium text-slate-700">Preferred {kind==='customer'?'receivable':'payable'} account<Select className="mt-1" value={draft.defaultAccountId??''} onChange={e=>change('defaultAccountId',e.target.value||null)}><option value="">System default / not set</option>{draft.defaultAccountId&&!accountLabel(draft.defaultAccountId)&&<option value={draft.defaultAccountId}>Previous selection unavailable — select another</option>}{data.accounts.map(a=><option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</Select></label>
        <label className="block text-sm font-medium text-slate-700">Status<Select className="mt-1" value={draft.isActive?'active':'inactive'} onChange={e=>change('isActive',e.target.value==='active')}><option value="active">Active</option><option value="inactive">Inactive</option></Select></label>
        <label className="block text-sm font-medium text-slate-700 sm:col-span-2 lg:col-span-3">Address<textarea className="mt-1 w-full rounded-md border border-slate-300 p-3" maxLength={1000} rows={2} value={draft.address??''} onChange={e=>change('address',e.target.value)}/></label>
      </fieldset><p className="text-xs text-slate-500">Account preference is stored for later voucher integration; this screen does not post opening balances or change existing accounting entries. Inactive parties are retained for historical lookup and settlement.</p>{data.canManage&&<div className="flex justify-end gap-2"><button type="button" disabled={saving} onClick={()=>setDraft(null)} className="rounded border px-4 py-2 text-sm">Cancel</button><Button type="submit" disabled={saving||loading}>{saving?'Saving…':draft.id?'Save changes':`Create ${kind}`}</Button></div>}</form></Card>}
      <Card><div className="flex flex-wrap items-center gap-2"><Input aria-label={`Search ${kind}s`} className="max-w-md" placeholder="Search name, code, phone, NTN or STRN…" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/><Select aria-label="Status filter" className="max-w-[180px]" value={status} onChange={e=>{setStatus(e.target.value);setPage(0);}}><option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></Select><span className="text-sm text-slate-500">{filtered.length} matching</span></div>{!data.canManage&&<p className="mt-3 text-sm text-slate-500">Read-only directory. Contact your firm or client manager to change records.</p>}
      <div className="mt-4 max-h-[65vh] overflow-auto rounded-md border"><table className="w-full min-w-[790px] text-left text-sm"><thead className="sticky top-0 bg-slate-100 text-xs uppercase text-slate-600"><tr>{['Name / code','Contact','NTN / STRN','Tax status','Terms','Status','Action'].map(h=><th key={h} className="px-3 py-3">{h}</th>)}</tr></thead><tbody>{pageRows.map(row=><tr key={row.id} className="border-t hover:bg-slate-50"><td className="px-3 py-3"><span className="font-medium">{row.name}</span><span className="block text-xs text-slate-500">{row.code||'No code'}</span></td><td className="px-3 py-3"><span>{row.contactPerson||row.phone||row.email||'—'}</span>{row.contactPerson&&row.phone&&<span className="block text-xs text-slate-500">{row.phone}</span>}</td><td className="px-3 py-3"><span>{row.ntn||'—'}</span>{row.strn&&<span className="block text-xs text-slate-500">{row.strn}</span>}</td><td className="px-3 py-3">{row.isSalesTaxRegistered===null?'Unknown':row.isSalesTaxRegistered?'Registered':'Not registered'}</td><td className="px-3 py-3">{row.paymentTermsDays===null?'—':row.paymentTermsDays===0?'Immediate':`${row.paymentTermsDays} days`}</td><td className="px-3 py-3"><span className={`rounded-full px-2 py-1 text-xs ${row.isActive?'bg-emerald-50 text-emerald-700':'bg-slate-100 text-slate-600'}`}>{row.isActive?'Active':'Inactive'}</span></td><td className="px-3 py-3"><button type="button" disabled={saving||loading||!!draft} onClick={()=>{setDraft(toDraft(row));setError('');setMessage('');}} className="font-medium text-emerald-700 disabled:opacity-50">{data.canManage?'Edit / view':'View'} →</button><Link className="ml-3 text-emerald-700 hover:underline" href={`${kind==='customer'?'/customers':'/vendors'}/subledger?party=${encodeURIComponent(row.id)}`}>Statement →</Link></td></tr>)}{!pageRows.length&&<tr><td colSpan={7} className="p-8 text-center text-slate-500">No matching {kind}s.</td></tr>}</tbody></table></div>
      <div className="mt-3 flex items-center justify-between text-sm text-slate-500"><span>Page {currentPage+1} of {maxPage+1}</span><div className="flex gap-2"><button className="rounded border px-3 py-1.5 disabled:opacity-40" disabled={currentPage===0} onClick={()=>setPage(currentPage-1)}>Previous</button><button className="rounded border px-3 py-1.5 disabled:opacity-40" disabled={currentPage===maxPage} onClick={()=>setPage(currentPage+1)}>Next</button></div></div></Card>
    </>}
  </div>;
}
