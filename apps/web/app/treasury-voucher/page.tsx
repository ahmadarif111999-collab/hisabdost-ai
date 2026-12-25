'use client';

import Link from 'next/link';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { useWorkspace } from '@/components/AppShell';
import { ClientRequired } from '@/components/ClientRequired';
import { AccountSelector } from '@/components/AccountSelector';
import { Button, Card, Input, Select } from '@/components/Card';
import { api, getBusinessId, postAccounting } from '@/lib/api';

type VoucherType = 'BPV'|'BRV'|'CPV'|'CRV'|'CV';
type PartyKind = 'customer'|'vendor';
type Option = {id:string;name:string;code:string|null};
type Account = {id:string;code:string;name:string;type:string;requiresReview:boolean;partyKind:PartyKind|null;treasuryKind:'cash'|'bank'|'wallet'|null};
type Options = {businessId:string;currency:string;canPost:boolean;canPostReviewAccounts:boolean;accounts:Account[];customers:Option[];vendors:Option[];costCentres:Option[]};
type Payload = {withholdingRate?:number;withholdingSection?:string;voucherType:VoucherType;date:string;narration:string;treasuryAccountId:string;counterAccountId:string;amount:number;partyId?:string;treasuryCostCentreId?:string;counterCostCentreId?:string;externalReference?:string};
type Result = {message:string;entry:{id:string;referenceNo:string;entryNo:string};payment:{paymentNo:string}|null};
const labels:Record<VoucherType,string>={BPV:'Bank payment',BRV:'Bank receipt',CPV:'Cash payment',CRV:'Cash receipt',CV:'Contra voucher'};
const today=()=>new Date(Date.now()+5*3600000).toISOString().slice(0,10);
const linkClass='rounded-md border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-50';
const currencyText=(value:number)=>new Intl.NumberFormat('en-PK',{minimumFractionDigits:2,maximumFractionDigits:2}).format(value);
function validType(raw:string|null):raw is VoucherType {return !!raw&&Object.prototype.hasOwnProperty.call(labels,raw);}

export default function TreasuryVoucherPage(){
  const {businessId}=useWorkspace();
  return <ClientRequired><TreasuryForm key={businessId} businessId={businessId}/></ClientRequired>;
}
function TreasuryForm({businessId}:{businessId:string}){
  const {selectedBusiness}=useWorkspace();
  const [type,setType]=useState<VoucherType>('BPV'),[options,setOptions]=useState<Options|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[reload,setReload]=useState(0);
  const [date,setDate]=useState(today),[narration,setNarration]=useState(''),[amount,setAmount]=useState(''),[externalRef,setExternalRef]=useState('');
  const [treasuryId,setTreasuryId]=useState(''),[counterId,setCounterId]=useState(''),[partyId,setPartyId]=useState(''),[treasuryCC,setTreasuryCC]=useState(''),[counterCC,setCounterCC]=useState('');
  const [busy,setBusy]=useState(false),[pending,setPending]=useState<Payload|null>(null),[posted,setPosted]=useState<Result|null>(null);
  const inFlight=useRef(false),mounted=useRef(true);
  const endpoint=`/accounting/businesses/${encodeURIComponent(businessId)}`;
  useEffect(()=>{mounted.current=true;const requested=new URLSearchParams(window.location.search).get('type');if(validType(requested))setType(requested);return()=>{mounted.current=false;};},[]);
  useEffect(()=>{let live=true;setLoading(true);setError('');setOptions(null);api<Options>(`${endpoint}/journal-options`).then(data=>{if(live&&data.businessId===businessId)setOptions(data);}).catch(e=>{if(live)setError(e instanceof Error?e.message:'Unable to load voucher options.');}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[endpoint,businessId,reload]);
  const transfer=type==='CV',receipt=type==='BRV'||type==='CRV';
  const accounts=(options?.accounts||[]).filter(a=>!a.requiresReview||options?.canPostReviewAccounts);
  const treasuryAccounts=accounts.filter(a=>transfer?!!a.treasuryKind:a.treasuryKind===(type.startsWith('B')?'bank':'cash'));
  const counterpartAccounts=accounts.filter(a=>a.id!==treasuryId&&(transfer?!!a.treasuryKind:!a.treasuryKind&&!(a.type==='ASSET'&&/cash|bank|wallet|easypaisa|jazzcash/i.test(a.name))&&(!a.partyKind||a.partyKind===(receipt?'customer':'vendor'))));
  const treasury=treasuryAccounts.find(a=>a.id===treasuryId),counter=counterpartAccounts.find(a=>a.id===counterId);
  const parties=counter?.partyKind==='customer'?options?.customers||[]:counter?.partyKind==='vendor'?options?.vendors||[]:[];
  const numericAmount=/^\d{1,11}(\.\d{1,2})?$/.test(amount)?Number(amount):0;
  const [rate,R]=useState(''),[section,S]=useState('');
  const cents=Math.round(numericAmount*100);
  const withheld=Number.isFinite(Number(rate))&&Number(rate)>0&&Number(rate)<100?Number((BigInt(cents)*BigInt(Math.round(Number(rate)*10000))+BigInt(500000))/BigInt(1000000))/100:0;
  const net=numericAmount-withheld;
  const valid=(!rate&&!section||!!section.trim()&&/^\d+(\.\d{1,4})?$/.test(rate)&&withheld>0&&net>0)&&!!options?.canPost&&!!treasury&&!!counter&&numericAmount>0&&!!date&&!!narration.trim()&&(!counter.partyKind||parties.some(p=>p.id===partyId));
  const locked=busy||!!pending||!!posted||!options?.canPost||loading;
  function clear(){R('');S('');setTreasuryId('');setCounterId('');setPartyId('');setTreasuryCC('');setCounterCC('');setAmount('');setNarration('');setExternalRef('');setPosted(null);setPending(null);setError('');}
  async function submit(e:FormEvent){
    e.preventDefault();if(inFlight.current||posted||!options?.canPost||getBusinessId()!==businessId||(!pending&&!valid))return;
    if(!pending&&!window.confirm(`Post ${labels[type]} for ${selectedBusiness?.name||'this company'}: ${options.currency} ${currencyText(numericAmount)} on ${date}?`))return;
    const payload:Payload=pending||{withholdingRate:rate?Number(rate):undefined,withholdingSection:section.trim()||undefined,voucherType:type,date,narration:narration.trim(),treasuryAccountId:treasuryId,counterAccountId:counterId,amount:numericAmount,partyId:counter?.partyKind?partyId:undefined,treasuryCostCentreId:treasuryCC||undefined,counterCostCentreId:counterCC||undefined,externalReference:externalRef.trim()||undefined};
    inFlight.current=true;setBusy(true);setPending(payload);setError('');
    try{const result=await postAccounting<Result>(`${endpoint}/treasury-vouchers`,payload);if(mounted.current){setPosted(result);setPending(null);}}
    catch(e){if(mounted.current)setError(`${e instanceof Error?e.message:'Posting failed.'} Check the registers before changing the voucher. Retry unchanged to reuse the posting operation.`);}
    finally{inFlight.current=false;if(mounted.current)setBusy(false);}
  }
  const ccLabel=(id:string)=>options?.costCentres.find(c=>c.id===id)?.name||'Not assigned';
  const partyLabel=parties.find(p=>p.id===partyId)?.name||'—';
  const preview=[{account:treasury,cc:treasuryCC,party:'—',debit:receipt?net:0,credit:receipt?0:net},{account:counter,cc:counterCC,party:partyLabel,debit:receipt?0:numericAmount,credit:receipt?numericAmount:0}];
  if(withheld>0)preview.push({account:options?.accounts.find(a=>a.code===(receipt?'1710':'2210')),cc:'',party:'—',debit:receipt?withheld:0,credit:receipt?0:withheld});
  return <div className="space-y-4">
    <Card><div className="flex flex-wrap justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">Treasury / Transaction centre</p><h1 className="mt-1 text-2xl font-bold text-slate-900">Treasury vouchers</h1><p className="text-sm text-slate-600">{selectedBusiness?.name} · {options?.currency||'Company currency'} · Single balanced posting</p></div><div className="flex flex-wrap gap-2"><Link className={linkClass} href="/transactions">Transaction centre</Link><Link className={linkClass} href="/cash-bank">Cash &amp; bank register</Link><Link className={linkClass} href="/journals">Journal register</Link></div></div></Card>
    {error&&<div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
    {loading&&<Card>Loading treasury accounts, parties and cost centres…</Card>}
    {!loading&&!options&&<Button onClick={()=>setReload(n=>n+1)}>Retry loading options</Button>}
    {options&&!options.canPost&&<Card>Only authorized accounting users can post treasury vouchers.</Card>}
    {posted&&<Card className="border-emerald-200"><p className="font-semibold text-emerald-800">{posted.message} · {posted.payment?.paymentNo||posted.entry.referenceNo}</p><div className="mt-3 flex flex-wrap gap-2"><Link className={linkClass} href={`/journals/reference/${encodeURIComponent(posted.entry.referenceNo||posted.entry.entryNo)}`}>View journal</Link>{posted.payment&&<Link className={linkClass} href={`/cash-bank?reference=${encodeURIComponent(posted.payment.paymentNo)}`}>View receipt/payment</Link>}{counter?.partyKind&&<Link className={linkClass} href={counter.partyKind==='customer'?'/customers/subledger':'/vendors/subledger'}>Open subledger for allocation</Link>}<Button type="button" onClick={clear}>Create another voucher</Button></div></Card>}
    {options&&<form onSubmit={submit} className="space-y-4">
      <Card><div className="flex flex-wrap gap-2">{(Object.keys(labels) as VoucherType[]).map(v=><button key={v} type="button" disabled={locked} onClick={()=>{setType(v);setTreasuryId('');setCounterId('');setPartyId('');}} className={`rounded-md border px-4 py-3 text-sm font-medium disabled:opacity-60 ${type===v?'border-emerald-700 bg-emerald-50 text-emerald-800':'border-slate-200 text-slate-700'}`}>{v} — {labels[v]}</button>)}</div><div className="mt-4 grid gap-4 md:grid-cols-3"><label className="text-sm font-medium">Accounting date<Input type="date" required value={date} disabled={locked} onChange={e=>setDate(e.target.value)}/></label><label className="text-sm font-medium">Amount ({options.currency})<Input required inputMode="decimal" value={amount} disabled={locked} onChange={e=>setAmount(e.target.value)} placeholder="0.00"/></label><label className="text-sm font-medium">External bank / cheque reference<Input maxLength={200} value={externalRef} disabled={locked} onChange={e=>setExternalRef(e.target.value)}/></label></div><label className="mt-4 block text-sm font-medium">Narration<Input required maxLength={1000} value={narration} disabled={locked} onChange={e=>setNarration(e.target.value)} placeholder="Purpose of this voucher"/></label></Card>
      <Card><div className="grid gap-5 md:grid-cols-2"><div className="space-y-3"><h2 className="font-semibold">{receipt?'Receive into':'Pay / transfer from'}</h2><AccountSelector accounts={treasuryAccounts} value={treasuryId} disabled={locked} emptyLabel="Choose treasury account" onChange={id=>{setTreasuryId(id);if(id===counterId){setCounterId('');setPartyId('');}}}/><label className="block text-sm font-medium">Cost centre<Select value={treasuryCC} disabled={locked} onChange={e=>setTreasuryCC(e.target.value)}><option value="">Not assigned</option>{options.costCentres.map(c=><option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}</Select></label></div><div className="space-y-3"><h2 className="font-semibold">{transfer?'Transfer to':receipt?'Receipt against':'Payment against'}</h2><AccountSelector accounts={counterpartAccounts} value={counterId} disabled={locked} emptyLabel="Choose counterpart account" onChange={id=>{setCounterId(id);setPartyId('');}}/>{counter?.partyKind&&<label className="block text-sm font-medium">{counter.partyKind==='customer'?'Customer':'Supplier'}<Select required value={partyId} disabled={locked} onChange={e=>setPartyId(e.target.value)}><option value="">Choose party</option>{parties.map(p=><option key={p.id} value={p.id}>{p.code?`${p.code} — `:''}{p.name}</option>)}</Select></label>}<label className="block text-sm font-medium">Cost centre<Select value={counterCC} disabled={locked} onChange={e=>setCounterCC(e.target.value)}><option value="">Not assigned</option>{options.costCentres.map(c=><option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}</Select></label></div></div><p className="mt-4 text-xs text-slate-500">Treasury accounts must belong to the Cash (1000), Bank (1010) or Wallet (1020) hierarchy. Bank and cash vouchers match their respective hierarchy. For internal transfers use CV. Customer refunds and supplier refunds remain available through authorized journal vouchers.</p>{counter?.partyKind&&<p className="mt-2 text-sm text-slate-600">This posting creates an unallocated party credit. Allocate it against open items from the party subledger after posting; no second financial journal is created.</p>}</Card>
      {!transfer&&options.canPostReviewAccounts&&<Card><div className="grid sm:grid-cols-3 items-end gap-3 text-sm">
 <label>Withholding rate (%)<Input inputMode="decimal" value={rate} disabled={locked} onChange={e=>R(e.target.value)}/></label>
 <label>Section or basis<Input value={section} maxLength={100} disabled={locked} onChange={e=>S(e.target.value)}/></label>
 <div>Gross {currencyText(numericAmount)} · Withheld {currencyText(withheld)}<strong className="block">Net {currencyText(net)}</strong></div>
 </div></Card>}
 <Card><h2 className="font-semibold">Accounting preview</h2><div className="mt-3 overflow-x-auto"><table className="w-full min-w-[650px] text-left text-sm"><thead className="bg-slate-100 text-slate-600"><tr>{['Account head','Party','Cost centre','Debit','Credit'].map(h=><th className="p-3" key={h}>{h}</th>)}</tr></thead><tbody>{preview.map((line,i)=><tr key={i} className="border-b"><td className="p-3">{line.account?`${line.account.code} — ${line.account.name}`:'Select account'}</td><td className="p-3">{line.party}</td><td className="p-3">{ccLabel(line.cc)}</td><td className="p-3 text-right tabular-nums">{currencyText(line.debit)}</td><td className="p-3 text-right tabular-nums">{currencyText(line.credit)}</td></tr>)}</tbody><tfoot className="bg-slate-50 font-semibold"><tr><td className="p-3" colSpan={3}>Totals ({options.currency})</td><td className="p-3 text-right">{currencyText(numericAmount)}</td><td className="p-3 text-right">{currencyText(numericAmount)}</td></tr></tfoot></table></div><p className="mt-3 text-xs text-slate-500">{transfer?'Contra creates one JE and no REC/PAY record.':'Posting creates one receipt/payment and one linked JE.'} All selections and period locks are validated on the server.</p></Card>
      <Card><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="font-semibold">{valid?'Ready for confirmation':'Complete the required fields'}</p><p className="text-sm text-slate-500">Permanent references are assigned by the server.</p></div><div className="flex gap-2">{pending&&!busy&&<button type="button" className={linkClass} onClick={()=>{if(window.confirm('Only unlock after checking the registers and confirming the posting did not succeed. Continue?')){setPending(null);setError('');}}}>Unlock for correction</button>}<Button type="submit" disabled={busy||!!posted||!options.canPost||(!pending&&!valid)}>{busy?'Posting…':pending?'Retry unchanged voucher':`Post ${type}`}</Button></div></div></Card>
    </form>}
  </div>;
}
