'use client';
import Link from 'next/link';
import {useEffect,useState} from 'react';
import {useWorkspace} from '@/components/AppShell';
import {Button,Card,Input,Select} from '@/components/Card';
import {readPermission} from './VoucherOptions';
import {api} from '@/lib/api';
import type {PurchaseKind} from './CommercialPurchaseEditor';
export function CommercialRegisterActions({kind}:{kind:PurchaseKind}) {
 const {businessId}=useWorkspace();
 return businessId?<Actions key={businessId+kind} businessId={businessId} kind={kind}/>:null;
}
function Actions({kind,businessId}:{kind:PurchaseKind;businessId:string}){
 const [reference,setReference]=useState(''),[canPost,setCanPost]=useState(false),[recent,setRecent]=useState<{referenceNo:string;date:string;vendor:string;amount:string}[]>([]),[error,setError]=useState('');
 const route=kind==='purchase'?'/purchases':'/expenses';
 useEffect(()=>{const request=new AbortController();const {signal}=request;api<{businessId:string;canPost:boolean}>(`/accounting/businesses/${encodeURIComponent(businessId)}/commercial-purchases/options?scope=permission` ,{signal}).then(r=>{if(!signal.aborted)setCanPost(readPermission(r,businessId))}).catch(()=>{if(!signal.aborted)setError('Could not check posting access. Reload the register to try again.')});api<{referenceNo:string;date:string;vendor:string;amount:string}[]>(`/accounting/businesses/${encodeURIComponent(businessId)}/commercial-purchases/recent/${kind}` ,{signal}).then(r=>{if(!signal.aborted)setRecent(r)}).catch(()=>{if(!signal.aborted)setError('Recent vouchers could not be loaded; enter a register reference below.')});return()=>{request.abort()}},[businessId,kind]);
 const path=`${route}/reference/${encodeURIComponent(reference.trim().toUpperCase())}?company=${encodeURIComponent(businessId)}`;
 return <Card><div className="flex flex-wrap justify-between items-center gap-3"><h2 className="font-semibold">{kind==='purchase'?'Supplier invoices':'Expense vouchers'}</h2>{canPost&&<Link href={route+'/new'} className="rounded-md bg-emerald-700 px-4 py-2 text-sm text-white">+ {kind==='purchase'?'New supplier invoice':'New expense voucher'}</Link>}</div>
 <div className="mt-3 flex flex-wrap items-end gap-2"><label className="min-w-[220px] flex-1 text-sm">Recent vouchers<Select value={recent.some(r=>r.referenceNo===reference)?reference:''} onChange={e=>setReference(e.target.value)}><option value="">Select recent voucher</option>{recent.map(r=><option key={r.referenceNo} value={r.referenceNo}>{r.referenceNo} · {r.vendor} · {r.amount}</option>)}</Select></label><label className="flex-1 min-w-[190px] text-sm">Voucher reference<Input value={reference} placeholder={kind==='purchase'?'PUR-…':'EXP-…'} onChange={e=>setReference(e.target.value)}/></label>{reference.trim()?<Link className="rounded-md border px-4 py-2.5 text-sm font-semibold" href={path}>View / print</Link>:<Button disabled>View / print</Button>}</div>{error&&<p className="mt-2 text-xs text-slate-500">{error}</p>}</Card>
}
