'use client';
import {Evidence} from '@/components/Evidence';
import {CommercialNotes} from '@/components/CommercialNotes';
import Link from 'next/link';
import { useParams,useSearchParams } from 'next/navigation';
import {useEffect,useState} from 'react';
import {useWorkspace} from '@/components/AppShell';
import {ClientRequired} from '@/components/ClientRequired';
import {Button,Card} from '@/components/Card';
import {api} from '@/lib/api';
import type {PurchaseKind} from './CommercialPurchaseEditor';
type Account={code:string;name:string};
type Details={version:number;subtotal:string;discount:string;tax:string;total:string;taxTreatment:string;paymentMode:string;paymentAccount:string;currency:string;notes?:string|null;lines:{description:string;accountName:string;costCentreName?:string|null;quantity:string;unitPrice:string;gross:string;discount:string;net:string;tax:string;total:string}[]};
type Voucher={contactSource?:'posting'|'current';referenceNo:string;kind:PurchaseKind;expenseDate:string;dueDate?:string|null;supplierReference?:string|null;amount:string;taxAmount:string;description?:string|null;status:string;details?:Details|null;vendor?:{name:string;address?:string|null;code?:string|null}|null;company:{name:string;currency:string};legacyAccount?:Account|null;legacyPayment?:Account|null;document?:{referenceNo:string;filename:string}|null;journals:{referenceNo:string;status:string}[]};
const format=(v:string|number)=>Number(v).toLocaleString('en-PK',{minimumFractionDigits:2,maximumFractionDigits:2});
export function CommercialPurchaseDetail({kind}:{kind:PurchaseKind}){
 const {businessId}=useWorkspace(),params=useParams<{referenceNo:string}>(),search=useSearchParams();
 const route=kind==='purchase'?'/purchases':'/expenses';
 return <ClientRequired>{search.get('company')!==businessId?<Card>Open a voucher from the current company's <Link href={route} className="underline">register</Link>.</Card>:<Detail key={businessId+params.referenceNo} businessId={businessId} kind={kind} reference={params.referenceNo}/>}</ClientRequired>
}
function Detail({kind,businessId,reference}:{kind:PurchaseKind;businessId:string;reference:string}){
 const [row,setRow]=useState<Voucher|null>(null),[error,setError]=useState('');
 const route=kind==='purchase'?'/purchases':'/expenses';
 useEffect(()=>{let live=true;api<Voucher>(`/accounting/businesses/${encodeURIComponent(businessId)}/commercial-purchases/${kind}/${encodeURIComponent(reference)}`).then(r=>{if(live)setRow(r)}).catch(e=>{if(live)setError(e instanceof Error?e.message:'Unable to load voucher.')});return()=>{live=false}},[kind,businessId,reference]);
 if(error)return <Card>{error} <Link href={route} className="underline">Return to register</Link></Card>;
 if(!row)return <Card>Loading voucher…</Card>;
 const d=row.details?.version===1?row.details:null,currency=d?.currency||row.company.currency;
 return <div className="mx-auto max-w-5xl space-y-4"><style>{`@media print {.hd-workspace > header,.hd-workspace > header + div,.purchase-actions,.purchase-internal{display:none!important}.hd-workspace,.hd-workspace main{background:white!important;max-width:none!important;padding:0!important;margin:0!important}.purchase-paper{box-shadow:none!important;border:0!important;padding:0!important}.purchase-paper tr{break-inside:avoid}}`}</style>
  <div className="purchase-actions flex justify-between gap-2"><Link href={route} className="text-emerald-700 underline">← Back to register</Link><Button onClick={()=>window.print()}>Print / Save as PDF</Button></div>
  <section className="purchase-paper rounded-lg border bg-white p-8 shadow-sm">
   <div className="flex flex-wrap justify-between gap-4 border-b pb-4"><div><p className="text-xs uppercase text-emerald-700">{kind==='purchase'?'Supplier invoice — accounting copy':'Expense voucher'}</p><h1 className="mt-1 text-3xl font-bold">{row.company.name}</h1><p>{row.referenceNo}</p></div><div className="text-sm text-right"><p>Date: {row.expenseDate.slice(0,10).split('-').reverse().join('/')}</p><p>Due: {row.dueDate?.slice(0,10).split('-').reverse().join('/')||'Not recorded'}</p><p>Supplier reference: {row.supplierReference||'Not recorded'}</p><p>Status: {row.status}</p></div></div>
   <div className="py-5 grid gap-4 md:grid-cols-2"><div><p className="text-xs uppercase text-slate-500">Supplier / payee</p><p className="font-semibold">{row.vendor?.name||'Not specified'}</p><p className="whitespace-pre-wrap text-sm">{row.vendor?.address}</p></div><div><p className="text-xs uppercase text-slate-500">Payment</p><p className="font-semibold">{d?d.paymentMode==='payable'?'On credit':'Paid immediately':row.legacyPayment?.name||'Not recorded'}</p><p className="text-sm">{d?.paymentAccount}</p></div></div>
   {d?<><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-slate-100"><tr>{['Description / account','Qty','Rate','Discount','Tax','Total'].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{d.lines.map((l,i)=><tr key={i} className="border-b align-top"><td className="p-2">{l.description}<p className="text-xs text-slate-500">{l.accountName}{l.costCentreName?' · '+l.costCentreName:''}</p></td><td className="p-2">{l.quantity}</td><td className="p-2">{format(l.unitPrice)}</td><td className="p-2">{format(l.discount)}</td><td className="p-2">{format(l.tax)}</td><td className="p-2">{format(l.total)}</td></tr>)}</tbody></table></div>
   <dl className="ml-auto mt-5 max-w-sm space-y-2 text-sm">{[['Subtotal',d.subtotal],['Less discounts',d.discount],['Tax',d.tax],['Total',d.total]].map(([label,value])=><div className={`flex justify-between ${label==='Total'?'border-t pt-2 font-bold text-lg':''}`} key={label}><dt>{label}</dt><dd>{currency} {format(value)}</dd></div>)}</dl><p className="mt-3 text-sm">Tax treatment: {Number(d.tax)===0?'No tax recorded':d.taxTreatment==='recoverable'?'Recoverable input tax':'Included in cost'}</p>{d.notes&&<p className="whitespace-pre-wrap text-sm mt-3">{d.notes}</p>}</>:<><p className="text-sm">{row.description||'Legacy voucher'} · {row.legacyAccount?.name||'Account not recorded'}</p><p className="mt-4 text-lg font-bold">{currency} {format(row.amount)}</p><p className="text-sm">Recorded tax: {format(row.taxAmount)}. Detailed lines were not captured for this legacy record.</p></>}
   <p className="mt-6 text-xs text-slate-500">{row.contactSource==='posting'?'Billing details captured at posting.':'Historical billing details unavailable. This copy uses current master records.'} Keep the original supplier invoice or receipt.</p>
  </section>
  <div className="purchase-internal"><Card><h2 className="font-semibold">Supporting records</h2><div className="mt-2 flex flex-wrap gap-4 text-sm">{row.journals.map(j=><Link className="underline text-emerald-700" key={j.referenceNo} href={`/journals/reference/${encodeURIComponent(j.referenceNo)}`}>{j.referenceNo} ({j.status})</Link>)}{row.document?.referenceNo&&<Link href={`/documents/reference/${encodeURIComponent(row.document.referenceNo)}`} className="underline text-emerald-700">{row.document.filename}</Link>}<Link href="/vendors/subledger" className="underline text-emerald-700">Vendor ageing and settlements</Link></div></Card>{kind==='purchase'&&<CommercialNotes reference={reference}/>}<Evidence reference={reference}/></div>
 </div>
}
