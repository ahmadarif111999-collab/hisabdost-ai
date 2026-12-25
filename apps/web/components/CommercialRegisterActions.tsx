'use client';
import Link from 'next/link';
import {useEffect,useState} from 'react';
import {useWorkspace} from '@/components/AppShell';
import {Button,Card,Input,Select} from '@/components/Card';
import {readPermission} from './VoucherOptions';
import {api} from '@/lib/api';
import type {PurchaseKind} from './CommercialPurchaseEditor';
export type RegisterActions = {
  businessId: string;
  canPost: boolean;
  recent: {referenceNo:string;date:string;vendor:string;amount:string}[];
};

export function CommercialRegisterActions({kind, actions}: {kind:PurchaseKind; actions?: RegisterActions | null}) {
  const {businessId}=useWorkspace();
  return businessId ? <Actions key={businessId+kind} businessId={businessId} kind={kind} actions={actions}/> : null;
}
function Actions({kind,businessId,actions}:{kind:PurchaseKind;businessId:string;actions?:RegisterActions | null}){
 const [reference,setReference]=useState('');
 const [fallback,setFallback]=useState<RegisterActions>();
 const [error,setError]=useState('');
 const route=kind==='purchase'?'/purchases':'/expenses';
 // null means the register is still loading. Only an older server needs separate reads.
 useEffect(()=>{
   if(actions !== undefined) return;
   const request=new AbortController();
   const base='/accounting/businesses/'+encodeURIComponent(businessId)+'/commercial-purchases';
   const options={signal:request.signal};
   Promise.all([
     api<{businessId:string;canPost:boolean}>(base+'/options?scope=permission',options),
     api<RegisterActions['recent']>(base+'/recent/'+kind,options),
   ]).then(([permission,recent])=>{
     if(!request.signal.aborted) setFallback({businessId,canPost:readPermission(permission,businessId),recent});
   }).catch(()=>{if(!request.signal.aborted)setError('Could not load register actions. Please reload.')});
   return ()=>request.abort();
 },[actions,businessId,kind]);
 const current=actions===undefined?fallback:actions;
 const canPost=current?.businessId===businessId && current.canPost;
 const recent=current?.businessId===businessId?current.recent:[];
 const path=`${route}/reference/${encodeURIComponent(reference.trim().toUpperCase())}?company=${encodeURIComponent(businessId)}`;
 return <Card><div className="flex flex-wrap justify-between items-center gap-3"><h2 className="font-semibold">{kind==='purchase'?'Supplier invoices':'Expense vouchers'}</h2>{canPost&&<Link href={route+'/new'} className="rounded-md bg-emerald-700 px-4 py-2 text-sm text-white">+ {kind==='purchase'?'New supplier invoice':'New expense voucher'}</Link>}</div>
 <div className="mt-3 flex flex-wrap items-end gap-2"><label className="min-w-[220px] flex-1 text-sm">Recent vouchers<Select value={recent.some(r=>r.referenceNo===reference)?reference:''} onChange={e=>setReference(e.target.value)}><option value="">Select recent voucher</option>{recent.map(r=><option key={r.referenceNo} value={r.referenceNo}>{r.referenceNo} · {r.vendor} · {r.amount}</option>)}</Select></label><label className="flex-1 min-w-[190px] text-sm">Voucher reference<Input value={reference} placeholder={kind==='purchase'?'PUR-…':'EXP-…'} onChange={e=>setReference(e.target.value)}/></label>{reference.trim()?<Link className="rounded-md border px-4 py-2.5 text-sm font-semibold" href={path}>View / print</Link>:<Button disabled>View / print</Button>}</div>{error&&<p className="mt-2 text-xs text-slate-500">{error}</p>}</Card>
}
