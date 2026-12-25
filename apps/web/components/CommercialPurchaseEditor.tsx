'use client';
import {LineTax,recalc,taxValid} from '@/components/LineTax';
import { CentreTools } from '@/components/CentreTools';
import {SaveCommercialOrder} from '@/components/SaveCommercialOrder';
import Link from 'next/link';
import { FormEvent, useMemo, useEffect, useRef, useState } from 'react';
import { useWorkspace } from '@/components/AppShell';
import { ClientRequired } from '@/components/ClientRequired';
import { AccountSelector } from '@/components/AccountSelector';
import { Button, Card, Input, Select } from '@/components/Card';
import { useVoucherOptions, VoucherLoadState } from '@/components/VoucherOptions';
import { getBusinessId, postAccounting } from '@/lib/api';

export type PurchaseKind = 'purchase' | 'expense';
type Account = { id:string; name:string; code:string; type:string; requiresReview:boolean; isActive:boolean; purchase:boolean; expense:boolean; payable:boolean; paid:boolean };
type Vendor = { id:string; code?:string|null; name:string; defaultAccountId?:string|null; paymentTermsDays?:number|null };
type Options = { businessId:string; currency:string; canPost:boolean; firm:boolean; taxRegistered:boolean; accounts:Account[]; vendors:Vendor[]; costCentres:{id:string;code:string;name:string}[]; documents:{id:string;originalFilename:string;createdAt:string}[] };
type Line = { key:number; description:string; accountId:string; costCentreId:string; quantity:string; unitPrice:string; discount:string; tax:string;category?:string;rate?:string};
type Payload = {kind:PurchaseKind; date:string; dueDate?:string; vendorId?:string; supplierReference?:string; paymentMode:'payable'|'paid'; paymentAccountId:string; taxTreatment:'recoverable'|'nonrecoverable';notes?:string;documentId?:string;items:{description:string;accountId:string;costCentreId?:string;quantity:number;unitPrice:number;discountAmount:number;taxAmount:number}[]};
type Result = {referenceNo:string;journalReference:string;total:string};
const blank=(key:number):Line=>({key,description:'',accountId:'',costCentreId:'',quantity:'1',unitPrice:'',discount:'',tax:''});
const today=()=>new Date(Date.now()+5*3600000).toISOString().slice(0,10);
const zero=BigInt(0);
function scaled(raw:string,places:number):bigint|null {
  if (!raw) return zero;
  if(!new RegExp(`^\\d{1,9}(\\.\\d{1,${places}})?$`).test(raw))return null;
  const [a,b='']=raw.split('.'); const n=BigInt(a+b.padEnd(places,'0'));
  return n<=BigInt('99999999999')*(places===4?BigInt(100):BigInt(1))?n:null;
}
function amounts(l:Line){
  const q=scaled(l.quantity,4),p=scaled(l.unitPrice,2),d=scaled(l.discount,2),t=scaled(l.tax,2);
  if(q===null||p===null||d===null||t===null||q<=zero)return null;
  const gross=(q*p+BigInt(5000))/BigInt(10000);
  if(d>gross||(gross===d&&t>zero))return null;
  return {gross,discount:d,tax:t,net:gross-d,total:gross-d+t};
}
const moneyFormat = new Intl.NumberFormat('en-PK', {minimumFractionDigits:2,maximumFractionDigits:2});
const format=(v:bigint)=>moneyFormat.format(Number(v)/100);
const link='inline-flex items-center self-start rounded-md border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-50';
const route=(kind:PurchaseKind)=>kind==='purchase'?'/purchases':'/expenses';

export function CommercialPurchaseEditor({kind}:{kind:PurchaseKind}){
  const {businessId}=useWorkspace();
  return <ClientRequired><Editor key={businessId+kind} kind={kind} businessId={businessId}/></ClientRequired>;
}
function Editor({kind,businessId}:{kind:PurchaseKind;businessId:string}){
  const {selectedBusiness}=useWorkspace();
  const [error,setError]=useState('');
  const {options: opts, message, retry} = useVoucherOptions<Options>(businessId, false);
  const [vendor,setVendor]=useState(''),[reference,setReference]=useState(''),[date,setDate]=useState(today),[due,setDue]=useState(''),[mode,setMode]=useState<'payable'|'paid'>(kind==='purchase'?'payable':'paid'),[payment,setPayment]=useState(''),[taxTreatment,setTaxTreatment]=useState<'recoverable'|'nonrecoverable'>('nonrecoverable'),[notes,setNotes]=useState(''),[document,setDocument]=useState(''),[lines,setLines]=useState<Line[]>([blank(1)]),[busy,setBusy]=useState(false),[pending,setPending]=useState<Payload|null>(null),[posted,setPosted]=useState<Result|null>(null);
  const next=useRef(2),inFlight=useRef(false),postedOnce=useRef(false),mounted=useRef(true);
  const endpoint=`/accounting/businesses/${encodeURIComponent(businessId)}/commercial-purchases`;
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
  const accounts = useMemo(() => opts?.accounts ?? [], [opts]);
  const cost = useMemo(() => accounts.filter(a => a[kind]), [accounts, kind]);
  const payments = useMemo(() => accounts.filter(a => a[mode]), [accounts, mode]);
  const vendorsOptions = useMemo(() => opts?.canPost ? opts.vendors.map(v=><option value={v.id} key={v.id}>{v.code? v.code+' — ':''}{v.name}</option>) : null, [opts]);
  const costCentresOptions = useMemo(() => opts?.canPost ? opts.costCentres.map(c=><option key={c.id} value={c.id}>{c.code} — {c.name}</option>) : null, [opts]);
  const documentsOptions = useMemo(() => opts?.canPost ? opts.documents.map(d=><option key={d.id} value={d.id}>{d.originalFilename} · {d.createdAt.slice(0,10)}</option>) : null, [opts]);
  const [defaultCentre,setDefaultCentre]=useState('');
  const [saving,setSaving]=useState(false);
  const locked=saving||busy||!!pending||!!posted||!opts?.canPost;
  const figures=lines.map(amounts),sum=(field:'gross'|'discount'|'tax'|'net'|'total')=>figures.reduce((v,r)=>v+(r?.[field]??zero),zero);
  const vendorRequired=kind==='purchase'||mode==='payable'||!!reference.trim();
  const complete=!!opts?.canPost&&!!date&&(!due||mode==='payable'&&due>=date)&&(!vendorRequired||opts.vendors.some(v=>v.id===vendor))&&payments.some(a=>a.id===payment)&&figures.every(Boolean)&&sum('total')>zero&&sum('gross')<=BigInt('99999999999999')&&sum('total')<=BigInt('99999999999999')&&lines.every(l=>l.description.trim()&&cost.some(a=>a.id===l.accountId))&&(!sum('tax')||opts.firm&&(taxTreatment!=='recoverable'||opts.taxRegistered));
  const valid=lines.every(taxValid)&&complete&&(kind!=='purchase'||!!reference.trim());
  function chooseVendor(id:string){setVendor(id);if(mode==='payable'){const v=opts?.vendors.find(x=>x.id===id);setPayment(payments.some(a=>a.id===v?.defaultAccountId)?v!.defaultAccountId!:payments.find(a=>a.code==='2000')?.id||'')}}
  function chooseMode(value:'payable'|'paid'){setMode(value);setDue('');const v=opts?.vendors.find(x=>x.id===vendor);const choices=accounts.filter(a=>a[value]);setPayment(value==='payable'?(choices.some(a=>a.id===v?.defaultAccountId)?v!.defaultAccountId!:choices.find(a=>a.code==='2000')?.id||''):'')}
  function update(key:number,patch:Partial<Line>){setLines(old=>old.map(l=>l.key===key?recalc({...l,...patch},amounts({...l,...patch,tax:'0'})?.net):l))}
  async function submit(e:FormEvent){
    e.preventDefault();if(inFlight.current||postedOnce.current||posted||!opts?.canPost||getBusinessId()!==businessId||(!pending&&!valid))return;
    if(!pending&&!window.confirm(`Post ${kind==='purchase'?'supplier invoice':'expense voucher'} for ${selectedBusiness?.name||'this company'}: ${opts.currency} ${format(sum('total'))}? This creates an accounting journal.`))return;
    const payload:Payload=pending||{kind,date,dueDate:due||undefined,vendorId:vendor||undefined,supplierReference:reference.trim()||undefined,paymentMode:mode,paymentAccountId:payment,taxTreatment,notes:notes.trim()||undefined,documentId:document||undefined,items:lines.map(l=>({description:l.description.trim(),accountId:l.accountId,costCentreId:l.costCentreId||undefined,quantity:Number(l.quantity),unitPrice:Number(l.unitPrice),discountAmount:Number(l.discount||0),taxAmount:Number(l.tax||0),taxCategory:l.category||undefined,taxRate:l.category?Number(l.rate||0):undefined}))};
    inFlight.current=true;setBusy(true);setPending(payload);setError('');
    try{const result=await postAccounting<Result>(endpoint,payload);postedOnce.current=true;if(mounted.current){setPosted(result);setPending(null)}}
    catch(e){if(mounted.current)setError((e instanceof Error?e.message:'Posting failed.')+' Review the register before changing details; retry unchanged to reuse the operation ID.')}
    finally{inFlight.current=false;if(mounted.current)setBusy(false)}
  }
  const paper=kind==='purchase'?'Supplier invoice':'Expense voucher';
  return <div className="space-y-4">
    <Card><div className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-bold">New {paper.toLowerCase()}</h1><p className="mt-1 text-sm text-slate-600">{selectedBusiness?.name} · {kind==='purchase'?'Supplier billing':'Operating expenses'}</p></div><Link className={link} href={route(kind)}>Back to register</Link></div></Card>
    {error&&<div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-red-800">{error}</div>}
    {!opts && <VoucherLoadState title={paper.toLowerCase()} message={message} retry={retry}/>}
    {opts&&!opts.canPost&&<Card>Authorized accounting access is required to post vouchers.</Card>}
    {posted&&<Card className="border-emerald-200"><p className="font-semibold text-emerald-800">{posted.referenceNo} posted successfully.</p><div className="mt-3 flex flex-wrap gap-2"><Link className={link} href={`${route(kind)}/reference/${encodeURIComponent(posted.referenceNo)}?company=${encodeURIComponent(businessId)}`}>View / print voucher</Link><Link className={link} href={`/journals/reference/${encodeURIComponent(posted.journalReference)}`}>View journal</Link><Link className={link} href={route(kind)}>Return to register</Link><Button onClick={()=>{postedOnce.current=false;setPosted(null);setMode(kind==='purchase'?'payable':'paid');setVendor('');setReference('');setPayment('');setDue('');setNotes('');setDocument('');setTaxTreatment('nonrecoverable');setDate(today());setDefaultCentre('');setLines([blank(next.current++)]);retry()}}>Create another voucher</Button></div></Card>}
    {opts?.canPost&&<form onSubmit={submit} className="space-y-4">
      <Card><div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <label className="text-sm font-medium">Vendor<Select value={vendor} disabled={locked} required={vendorRequired} onChange={e=>chooseVendor(e.target.value)}><option value="">{vendorRequired?'Select vendor':'No vendor'}</option>{vendorsOptions}</Select><Link href="/vendors" className="text-xs text-emerald-700 underline">Manage vendors</Link></label>
        <label className="text-sm font-medium">Supplier invoice / receipt number<Input value={reference} disabled={locked} required={kind==='purchase'} maxLength={200} onChange={e=>setReference(e.target.value)}/></label>
        <label className="text-sm font-medium">Voucher date<Input type="date" required disabled={locked} value={date} onChange={e=>setDate(e.target.value)}/></label>
        <label className="text-sm font-medium">Payment mode<Select disabled={locked} value={mode} onChange={e=>chooseMode(e.target.value as 'payable'|'paid')}><option value="payable">On credit / payable</option><option value="paid">Paid immediately</option></Select></label>
        <AccountSelector accounts={payments} label={mode==='payable'?'Payable control account':'Cash, bank or wallet account'} emptyLabel="Select account" disabled={locked} value={payment} onChange={setPayment}/>
        {mode==='payable'&&<label className="text-sm font-medium">Due date<Input type="date" min={date} disabled={locked} value={due} onChange={e=>setDue(e.target.value)}/>{opts.vendors.find(v=>v.id===vendor)?.paymentTermsDays!=null&&<button type="button" disabled={locked||!date} className="text-xs text-emerald-700 underline" onClick={()=>{const n=opts.vendors.find(v=>v.id===vendor)?.paymentTermsDays,d=new Date(date);if(n!=null&&Number.isFinite(d.getTime()))setDue(new Date(d.getTime()+n*86400000).toISOString().slice(0,10))}}>Use vendor payment terms</button>}</label>}
        <label className="text-sm font-medium">Supporting document<Select value={document} disabled={locked} onChange={e=>setDocument(e.target.value)}><option value="">None attached</option>{documentsOptions}</Select><Link href="/documents" className="text-xs text-emerald-700 underline">Upload supporting documents</Link></label>
        <label className="text-sm font-medium">Tax treatment<Select value={taxTreatment} disabled={locked||!opts.firm} onChange={e=>setTaxTreatment(e.target.value as 'recoverable'|'nonrecoverable')}><option value="nonrecoverable">Non-recoverable — include in cost</option><option value="recoverable" disabled={!opts.taxRegistered}>Recoverable — Input Sales Tax</option></Select><span className="text-xs text-slate-500">Tax amounts require firm review.</span></label>
      </div></Card>
      <Card><div className="flex items-center justify-between"><h2 className="font-semibold">Voucher lines</h2><Button type="button" disabled={locked||lines.length>=100} onClick={()=>setLines(old=>[...old,{...blank(next.current++),costCentreId:defaultCentre}])}>+ Add line</Button></div>
        <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[1250px] text-left text-sm"><thead className="bg-slate-100"><tr>{['Description','Debit account','Cost centre','Quantity','Unit price','Discount','Tax','Total',''].map((h,i)=><th className="p-2" key={i}>{h}</th>)}</tr></thead><tbody>{lines.map((l,i)=><tr className="border-b align-top" key={l.key}>
          <td className="min-w-[180px] p-2"><Input required value={l.description} maxLength={500} disabled={locked} onChange={e=>update(l.key,{description:e.target.value})} aria-label={`Description ${i+1}`}/></td>
          <td className="min-w-[210px] p-2"><AccountSelector accounts={cost} value={l.accountId} disabled={locked} emptyLabel="Select debit account" onChange={id=>update(l.key,{accountId:id})}/></td>
          <td className="min-w-[160px] p-2"><Select value={l.costCentreId} disabled={locked} onChange={e=>update(l.key,{costCentreId:e.target.value})}><option value="">Not assigned</option>{costCentresOptions}</Select></td>
          {(['quantity','unitPrice','discount','tax'] as const).map(k=><td key={k} className="min-w-[105px] p-2">{k==='tax'&&opts.firm&&<LineTax index={i+1} line={l} locked={locked} change={patch=>update(l.key,patch)}/>}<Input inputMode="decimal" aria-label={`${k} ${i+1}`} value={l[k]} disabled={locked||(k==='tax'&&(!opts.firm||!!l.category))} onChange={e=>update(l.key,{[k]:e.target.value})}/></td>)}
          <td className="p-2 tabular-nums">{figures[i]?format(figures[i]!.total):'Invalid'}</td><td className="p-2"><button type="button" disabled={locked||lines.length===1} className="text-red-700 disabled:opacity-40" onClick={()=>setLines(old=>old.filter(x=>x.key!==l.key))}>Remove</button></td>
        </tr>)}</tbody></table></div><CentreTools key={lines[0].key} rows={lines} set={setLines} options={opts.costCentres} locked={locked} allocate={()=>next.current++} defaultId={defaultCentre} chooseDefault={setDefaultCentre} max={100}/>
        <p className="mt-3 text-xs text-slate-500">For purchase orders and drafts, use payable mode and leave the attachment for the posted voucher. The supplier number can be entered at conversion. Amounts entered are before tax. Use explicit discounts and tax amounts; this is not an automated statutory tax calculation.</p>
      </Card>
      <Card><div className="grid gap-6 md:grid-cols-2"><div><label className="text-sm font-medium">Notes<textarea maxLength={1000} className="mt-1 w-full rounded border p-3" rows={3} value={notes} disabled={locked} onChange={e=>setNotes(e.target.value)}/></label><h3 className="mt-3 font-semibold">Accounting preview</h3><p className="text-sm">Debit cost accounts: {format(taxTreatment==='recoverable'?sum('net'):sum('total'))}</p>{taxTreatment==='recoverable'&&<p className="text-sm">Debit input sales tax: {format(sum('tax'))}</p>}<p className="text-sm">Credit {mode==='payable'?'vendor payable':'treasury'}: {format(sum('total'))}</p></div><dl className="space-y-2 text-sm tabular-nums">{([['Subtotal','gross'],['Less discounts','discount'],['Tax','tax'],['Gross payable / paid','total']] as const).map(([label,key])=><div key={key} className={`flex justify-between ${key==='total'?'border-t pt-3 text-lg font-bold':''}`}><dt>{label}</dt><dd>{opts.currency} {format(sum(key))}</dd></div>)}</dl></div><div className="mt-5 flex flex-wrap justify-end gap-3">{kind==='purchase'&&mode==='payable'&&!document&&<SaveCommercialOrder sales={false} partyId={vendor} controlId={payment} valid={complete} supplierReference={reference} taxTreatment={taxTreatment} businessId={businessId} date={date} due={due} notes={notes} lines={lines} disabled={locked} block={value=>{inFlight.current=value;setSaving(value)}}/>}{pending&&!busy&&<button type="button" className={link} onClick={()=>{if(window.confirm('Only unlock after checking that this voucher did not post. Continue?'))setPending(null)}}>Unlock for correction</button>}<Button disabled={saving||busy||!!posted||(!pending&&!valid)}>{busy?'Posting…':pending?'Retry unchanged voucher':'Post '+paper.toLowerCase()}</Button></div></Card>
    </form>}
  </div>
}
