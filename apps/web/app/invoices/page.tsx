'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useWorkspace } from '@/components/AppShell';
import { ClientRequired } from '@/components/ClientRequired';
import { Button, Card, Input } from '@/components/Card';
import { api } from '@/lib/api';

type Invoice = { id:string; invoiceNumber:string; invoiceDate:string; dueDate:string|null; totalAmount:string; customer?:{name:string}|null };
const date=(value?:string|null)=>value?new Date(value).toISOString().slice(0,10):'Not set';
const money=(n:string)=>Number(n).toLocaleString('en-PK',{minimumFractionDigits:2,maximumFractionDigits:2});
const linkClass='rounded-md border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-50';
export default function InvoicesPage(){const {businessId}=useWorkspace();return <ClientRequired><Register key={businessId} businessId={businessId}/></ClientRequired>}
function Register({businessId}:{businessId:string}){
  const {selectedBusiness}=useWorkspace();
  const [rows,setRows]=useState<Invoice[]>([]),[query,setQuery]=useState(''),[error,setError]=useState(''),[loading,setLoading]=useState(true),[reload,setReload]=useState(0),[canPost,setCanPost]=useState(false);
  useEffect(()=>{let live=true;setLoading(true);setError('');setRows([]);setCanPost(false);
    Promise.all([api<Invoice[]>(`/invoices/businesses/${encodeURIComponent(businessId)}`),api<{canPost:boolean}>(`/accounting/businesses/${encodeURIComponent(businessId)}/journal-options`)]).then(([data,options])=>{if(live){setRows(data);setCanPost(options.canPost)}}).catch(e=>{if(live)setError(e instanceof Error?e.message:'Unable to load sales invoices.');}).finally(()=>{if(live)setLoading(false)});return()=>{live=false};},[businessId,reload]);
  const filtered=rows.filter(r=>`${r.invoiceNumber} ${r.customer?.name||''}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="space-y-4"><Card><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">Sales / Commercial documents</p><h1 className="mt-1 text-2xl font-bold">Sales invoices</h1><p className="mt-1 text-sm text-slate-600">{selectedBusiness?.name} · Customer invoices and posted accounting documents</p></div><div className="flex flex-wrap gap-2">{canPost&&<Link className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white" href="/invoices/new">+ New sales invoice</Link>}<Link className={linkClass} href="/customers/subledger">Receivables &amp; settlements</Link><Button onClick={()=>setReload(n=>n+1)} disabled={loading}>Refresh</Button></div></div></Card>
    {error&&<Card className="border-red-200 text-red-800">{error}</Card>}
    <Card><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold">Invoice register</h2><div className="w-full max-w-sm"><Input type="search" aria-label="Search invoices" placeholder="Search INV reference or customer" value={query} onChange={e=>setQuery(e.target.value)}/></div></div><div className="mt-4 overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm"><thead className="bg-slate-100"><tr>{['Invoice','Customer','Invoice date','Due date','Total','Action'].map(x=><th key={x} className="p-3">{x}</th>)}</tr></thead><tbody>{filtered.map(r=><tr key={r.id} className="border-b"><td className="p-3 font-semibold text-emerald-700">{r.invoiceNumber}</td><td className="p-3">{r.customer?.name||'Unassigned customer'}</td><td className="p-3">{date(r.invoiceDate)}</td><td className="p-3">{date(r.dueDate)}</td><td className="p-3 tabular-nums">{money(r.totalAmount)}</td><td className="p-3"><Link className="font-medium text-emerald-700 underline" href={`/invoices/reference/${encodeURIComponent(r.invoiceNumber)}?company=${encodeURIComponent(businessId)}`}>View invoice</Link></td></tr>)}</tbody></table>{loading?<p className="p-4 text-sm text-slate-500">Loading invoices…</p>:!filtered.length&&<p className="p-4 text-sm text-slate-500">No matching invoices.</p>}</div><p className="mt-3 text-xs text-slate-500">Use the receivables subledger to review outstanding amounts and allocate receipts. Invoice record status is not proof of email delivery or settlement.</p></Card></div>
}
