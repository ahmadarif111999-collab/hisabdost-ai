'use client';

import {blankProfile,ProfileFields,ProfileReview,SplitRows,SuggestCentres,type Split,type Suggestion} from '@/components/SetupReview';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card, Input, Select } from '@/components/Card';
import { CostCentreTemplatePicker, recommendedTemplate, selectionFor, type CentreTemplate, type CentreSelection } from '@/components/CostCentreTemplatePicker';
import { api, setBusinessId } from '@/lib/api';
import { taxIdentifierErrors } from '@pakbooks/shared/tax-identifiers.cjs';

type Head = { code: string; name: string; type: string; isSystem?: boolean; requiresReview?:boolean };
type Options = { costCentreTemplates: CentreTemplate[]; accounts: Head[]; mandatoryCodes: string[]; dashboardMetrics: string[]; canAssignOwner: boolean };
type Amounts = { debit: string; credit: string };
const steps = ['Company details', 'Fiscal calendar', 'Chart of accounts', 'Opening balances', 'Dashboard preferences', 'Review & create'];
const metricNames: Record<string, string> = { sales:'Sales', purchases:'Purchases', expenses:'Expenses', profit:'Profit & loss', cashBank:'Cash & bank', receivables:'Receivables', payables:'Payables', missingDocuments:'Missing documents', approvals:'Pending approvals', reportRequests:'Report requests' };
const initialForm = { name:'', legalName:'', businessType:'Retail', entityType:'SOLE_PROPRIETOR', city:'', ntn:'', strn:'', clientOwnerEmail:'', isSalesTaxRegistered:false, isSecpRegistered:false, isWithholdingAgent:false };
const emptyHead = { requiresReview:false, code:'', name:'', type:'ASSET' };
const fmt = (n: number) => n.toLocaleString('en-PK', { minimumFractionDigits:2, maximumFractionDigits:2 });
const toggle = (items: string[], key: string) => items.includes(key) ? items.filter(x=>x!==key) : [...items,key];

export default function OnboardingPage() {
  const router = useRouter();
  const [options,setOptions] = useState<Options|null>(null);
  const [form,setForm] = useState(initialForm);
  const [step,setStep] = useState(0);
  const [month,setMonth] = useState(7);
  const [day,setDay] = useState(1);
  const [history,setHistory] = useState(0);
  const [selected,setSelected] = useState<string[]>([]);
  const [additional,setAdditional] = useState<Head[]>([]);
  const [newHead,setNewHead] = useState(emptyHead);
  const [search,setSearch] = useState('');
  const [balances,setBalances] = useState<Record<string,Amounts>>({});
  const [metrics,setMetrics] = useState<string[]>([]);
  const [watched,setWatched] = useState<string[]>([]);
  const [profile,setProfile]=useState(blankProfile),[suggestions,suggest]=useState<Suggestion[]>([]),[splits,split]=useState<Split[]>([]);
  const centres=suggestions.filter(r=>r.keep).map(({name,code,parentCode})=>({name,code,parentCode}));
  const [centreSelection,setCentreSelection] = useState<CentreSelection|null>(null);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const busyRef = useRef(false);
  const attempt = useRef('');
  useEffect(()=>{
    let alive = true;
    api<Options>('/firm/onboarding-options').then(o=>{
      if (!alive) return;
      setOptions(o); setSelected(o.accounts.map(a=>a.code)); setMetrics(o.dashboardMetrics);
      setWatched(o.accounts.filter(a=>['1000','1010','1100','2000'].includes(a.code)).map(a=>a.code));
    }).catch(e=>{ if(alive) setError(e instanceof Error?e.message:'Cannot load onboarding options'); });
    return ()=>{alive=false;};
  },[]);
  const heads = [...(options?.accounts.filter(a=>selected.includes(a.code)||options.mandatoryCodes.includes(a.code))||[]), ...additional].sort((a,b)=>a.code.localeCompare(b.code,'en',{numeric:true}));
  const capitalName=profile.legalForm==='Nonprofit / trust'?'Accumulated fund':profile.legalForm==='LLP'?'Partners capital':'Share capital';
  const displayHead=(a:Head)=>(form.entityType==='PVT_LTD'||profile.legalForm)?a.code==='3000'?capitalName:a.code==='3100'?profile.legalForm==='LLP'?'Partner distributions':'Distributions':a.name:a.name;
  const permanent = heads.filter(a=>['ASSET','LIABILITY','EQUITY'].includes(a.type));
  const now = new Date(Date.now()+18_000_000);
  const currentYear = now.getUTCFullYear() - (now < new Date(Date.UTC(now.getUTCFullYear(),month-1,day)) ? 1:0);
  const earliest = currentYear-history;
  const dateValid = Number.isInteger(day) && day >= 1 && day <= 31 && new Date(Date.UTC(2025,month-1,day)).getUTCMonth()===month-1;
  const dateLabel = (y:number) => new Date(Date.UTC(y,month-1,day)).toLocaleDateString('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'});
  const openingRows = permanent.map(a=>({code:a.code,debit:Number(balances[a.code]?.debit||0),credit:Number(balances[a.code]?.credit||0)})).filter(r=>r.debit!==0||r.credit!==0);
  const validAmounts = openingRows.every(r=>[r.debit,r.credit].every(n=>Number.isFinite(n)&&n>=0&&n<=1e12&&Math.abs(n*100-Math.round(n*100))<0.001)&&!(r.debit&&r.credit));
  const dr = openingRows.reduce((s,r)=>s+Math.round(r.debit*100),0);
  const cr = openingRows.reduce((s,r)=>s+Math.round(r.credit*100),0);
  const parties=splits.filter(p=>openingRows.some(r=>r.code===p.code)).map(p=>({...p,amount:Number(p.amount)}));
  const validOpening = validAmounts&&Number.isSafeInteger(dr)&&Number.isSafeInteger(cr)&&dr===cr;
  const taxErrors = taxIdentifierErrors(form);
  const field = (k: keyof typeof initialForm,label:string,type='text') => <label className="grid gap-1 text-sm font-medium text-slate-700">{label}<Input type={type} value={String(form[k])} onChange={e=>setForm(f=>({...f,[k]:e.target.value}))}/></label>;
  function addAccount(){
    const code=newHead.code.trim(), name=newHead.name.trim();
    if(!/^[A-Za-z0-9._-]{1,20}$/.test(code)||!name||name.length>120){setError('Enter a valid account code and name.');return;}
    if([...options!.accounts,...additional].some(a=>a.code.toLowerCase()===code.toLowerCase()||a.name.trim().toLowerCase()===name.toLowerCase())){setError('This account code or name already exists. Select it from the library instead.');return;}
    setAdditional(a=>[...a,{...newHead,code,name,requiresReview:newHead.requiresReview||/tax|withholding|salary/i.test(name)}]);setNewHead(emptyHead);setError('');
  }
  function removeAccount(code:string){setAdditional(a=>a.filter(h=>h.code!==code));setWatched(a=>a.filter(c=>c!==code));setBalances(a=>{const b={...a};delete b[code];return b;});}
  function selectAccount(code:string){
    if(options?.mandatoryCodes.includes(code))return;
    if(selected.includes(code)){setWatched(a=>a.filter(c=>c!==code));setBalances(a=>{const b={...a};delete b[code];return b;});}
    setSelected(a=>toggle(a,code));
  }
  function checkStep(s:number){
    if(s===0&&profile.tradeCurrency!=='PKR'&&(!profile.fxDate||!profile.fxBasis.trim()||!(Number(profile.fxRate)>0)))return 'Provide a currency rate, date and source.';
    if(s===3&&parties.some(p=>!p.name.trim()||!(p.amount>0)||parties.filter(x=>x.code===p.code).reduce((s,x)=>s+Math.round(x.amount*100),0)!==Math.round(openingRows.filter(x=>x.code===p.code).reduce((s,x)=>s+x.debit+x.credit,0)*100)))return 'Fully allocate each split and enter a name for each new party.';
    if(s===0&&!form.name.trim())return 'Enter the company name.';
    if(s===0){const taxError=Object.values(taxIdentifierErrors(form))[0];if(taxError)return taxError;}
    if(s===0&&form.clientOwnerEmail&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.clientOwnerEmail))return 'Enter a valid registered client email.';
    if(s===1&&!dateValid)return 'Choose a fiscal start date valid in every year.';
    if(s===3&&!validOpening)return 'Opening balances must be nonnegative, use one side per account, and balance to the paisa.';
    return '';
  }
  useEffect(()=>{ if(step===0||step===1||step===3) setError(''); },[form,balances,day,month]);
  function advance(){const msg=checkStep(step);if(msg){setError(msg);return;}setError('');setStep(s=>s+1);}
  async function submit(){
    if(busyRef.current||!options)return;
    for(let s=0;s<5;s++){const msg=checkStep(s);if(msg){setStep(s);setError(msg);return;}}
    busyRef.current=true;setBusy(true);setError('');
    try{
      // Retain only the attempt ID across reloads; never store accounting details or emails.
      if(!attempt.current){try{attempt.current=sessionStorage.getItem('hisabdost-client-onboarding-attempt')||'';}catch{} }
      if(!attempt.current){attempt.current=crypto.randomUUID();try{sessionStorage.setItem('hisabdost-client-onboarding-attempt',attempt.current);}catch{}}
      const {clientOwnerEmail,...details}=form;
      const client=await api<{id:string}>('/firm/clients',{method:'POST',body:JSON.stringify({...details,...(clientOwnerEmail.trim()?{clientOwnerEmail:clientOwnerEmail.trim()}:{}),setup:{profile,centres,parties,...(centreSelection&&centreSelection.codes.length?{costCentreSelection:centreSelection}:{}),operationId:attempt.current,fiscalYearStartMonth:month,fiscalYearStartDay:day,earliestFiscalYear:earliest,accountCodes:selected,additionalAccounts:additional.map(({code,name,type,requiresReview})=>({code,name,type,requiresReview})),openingBalances:openingRows,dashboardMetrics:metrics,dashboardAccountCodes:watched.filter(code=>heads.some(a=>a.code===code))}})});
      try{sessionStorage.removeItem('hisabdost-client-onboarding-attempt');}catch{}
      attempt.current='';setBusinessId(client.id);router.push('/dashboard');
    }catch(e){busyRef.current=false;setBusy(false);setError((e instanceof Error?e.message:'Could not create company')+' If the result is uncertain, check the firm client list before beginning a new attempt. Retry the same details to recover a completed request.');}
    finally{if(attempt.current){busyRef.current=false;setBusy(false);}}
  }
  if(!options)return <div className="mx-auto max-w-4xl"><Card><h1 className="text-xl font-semibold">Client onboarding</h1><p className="mt-3 text-sm text-slate-600">{error||'Loading authorized account library...'}</p><Link href="/firm" className="mt-4 inline-block text-emerald-700 underline">Return to firm workspace</Link></Card></div>;
  return <div className="mx-auto max-w-6xl space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-widest text-emerald-700">Firm workspace / Client onboarding</p><h1 className="mt-1 text-3xl font-bold text-slate-900">Create new client</h1><p className="mt-1 text-sm text-slate-600">Configure the company and its books before creating records.</p></div><Link href="/firm" className="rounded-md border bg-white px-4 py-2 text-sm">Back to clients</Link></div>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">{steps.map((s,i)=><div key={s} className={`rounded-md border p-3 text-sm ${i===step?'border-emerald-500 bg-emerald-50 font-semibold text-emerald-800':'bg-white text-slate-600'}`}><span className="block text-xs">Step {i+1} {i<step?'✓':''}</span>{s}</div>)}</div>
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(230px,1fr)]">
      <Card><h2 className="mb-4 text-xl font-semibold">{steps[step]}</h2><fieldset disabled={busy} className="space-y-4">
        {step===0&&<><ProfileFields value={profile} change={p=>{if(p.description!==profile.description)suggest([]);setProfile(p)}}/><div className="grid gap-3 md:grid-cols-2">{field('name','Business name *')}{field('legalName','Legal name')}{field('city','City')}
          <label className="grid gap-1 text-sm">Business type<Select value={form.businessType} onChange={e=>setForm(f=>({...f,businessType:e.target.value}))}>{['Retail','Manufacturing','Wholesale','Restaurant/Cafe','Freelancer','Agency','Import/Export','Services','Medical Store','Clothing Shop'].map(s=><option key={s}>{s}</option>)}</Select></label>
          <label className="grid gap-1 text-sm">Legal structure<Select value={profile.legalForm||form.entityType} onChange={e=>{const value=e.target.value;const subtype=value.includes(' ')||value==='LLP';setProfile({...profile,legalForm:subtype?value:''});setForm(f=>({...f,entityType:subtype?(value==='LLP'||value==='Nonprofit / trust'?'AOP':'PVT_LTD'):value}))}}><option value="INDIVIDUAL">Individual</option><option value="SOLE_PROPRIETOR">Sole proprietor</option><option value="AOP">AOP</option><option value="PVT_LTD">Private limited</option>{['Public limited','Single member company','LLP','Nonprofit / trust'].map(v=><option key={v}>{v}</option>)}</Select></label>{(['ntn','strn'] as const).map(key=><label key={key} className="grid gap-1 text-sm font-medium text-slate-700">{key==='ntn'?'NTN / CNIC (optional)':'Federal STRN'}<Input type="text" autoComplete="off" inputMode={key==='strn'?'numeric':'text'} aria-invalid={!!taxErrors[key]} value={form[key]} onChange={e=>setForm(f=>({...f,[key]:e.target.value}))}/><span className="text-xs text-slate-500">{key==='ntn'?(form.entityType==='AOP'||form.entityType==='PVT_LTD'?'7-digit NTN; optional hyphen and check digit.':'7-digit NTN or 13-digit CNIC; standard hyphens accepted.'):'13 digits, no spaces or dashes.'}</span>{taxErrors[key]&&<span role="alert" className="text-xs text-red-700">{taxErrors[key]}</span>}</label>)}{options.canAssignOwner&&field('clientOwnerEmail','Registered client owner email (optional)','email')}</div>
          <div className="flex flex-wrap gap-4 text-sm">{([['isSalesTaxRegistered','Sales tax registered'],['isSecpRegistered','SECP registered'],['isWithholdingAgent','Withholding agent']] as const).map(([k,v])=><label key={k}><input type="checkbox" className="mr-2" checked={form[k]} onChange={e=>setForm(f=>({...f,[k]:e.target.checked}))}/>{v}</label>)}</div>{taxErrors.isSalesTaxRegistered&&<p role="alert" className="text-xs text-red-700">{taxErrors.isSalesTaxRegistered}</p>}</>}
        {step===1&&<><div className="grid gap-3 sm:grid-cols-2"><label className="grid gap-1 text-sm">Fiscal start month<Select value={month} onChange={e=>setMonth(Number(e.target.value))}>{Array.from({length:12},(_,i)=><option key={i} value={i+1}>{new Date(Date.UTC(2025,i,1)).toLocaleString('en-GB',{month:'long',timeZone:'UTC'})}</option>)}</Select></label><label className="grid gap-1 text-sm">Fiscal start day<Input type="number" min={1} max={31} value={day} onChange={e=>setDay(Number(e.target.value))}/></label><label className="grid gap-1 text-sm">Previous fiscal years to include<Select value={history} onChange={e=>setHistory(Number(e.target.value))}>{Array.from({length:21},(_,i)=><option key={i} value={i}>{i===0?'Current year only':`${i} previous year${i===1?'':'s'}`}</option>)}</Select></label><div><p className="text-xs text-slate-500">Earliest opening date</p><p className="font-semibold">{dateValid?dateLabel(earliest):'Invalid date'}</p><p className="mt-1 text-xs text-slate-500">Currency: PKR</p></div></div><p className="rounded-md bg-slate-50 p-3 text-sm text-slate-600">Historical periods will be created closed. Authorized reopening is required before entering historical transactions. Initial opening balances are entered only at the earliest selected fiscal start.</p></>}
        {step===2&&<><button type="button" className="text-sm underline" onClick={()=>setSelected(options.accounts.filter(a=>(form.businessType==='Manufacturing'||!['1210','1220','1230'].includes(a.code))&&(!(form.entityType==='PVT_LTD'||profile.legalForm)||a.code!=='3100')).map(a=>a.code))}>Select recommended accounts for {profile.legalForm||form.entityType} · {form.businessType}</button><Input placeholder="Search approved account code or name" value={search} onChange={e=>setSearch(e.target.value)}/><p className="text-xs text-slate-500">Core accounts cannot be removed because the current posting engine uses them. All default accounts are selected initially.</p><div className="max-h-72 overflow-auto rounded-md border"><table className="w-full text-left text-sm"><thead className="sticky top-0 bg-slate-100"><tr><th className="p-2">Use</th><th className="p-2">Code</th><th className="p-2">Account</th><th className="p-2">Type</th></tr></thead><tbody>{options.accounts.filter(a=>`${a.code} ${displayHead(a)} ${a.type}`.toLowerCase().includes(search.toLowerCase())).map(a=><tr key={a.code} className="border-t"><td className="p-2"><input aria-label={`Import ${displayHead(a)}`} type="checkbox" checked={selected.includes(a.code)||options.mandatoryCodes.includes(a.code)} disabled={options.mandatoryCodes.includes(a.code)} onChange={()=>selectAccount(a.code)}/></td><td className="p-2">{a.code}</td><td className="p-2">{displayHead(a)}{options.mandatoryCodes.includes(a.code)&&<span className="ml-2 text-xs text-slate-500">Core</span>}</td><td className="p-2">{a.type}{a.requiresReview&&<span className="ml-2 text-xs text-amber-800">Review</span>}</td></tr>)}</tbody></table></div><div className="flex gap-2"><Button type="button" className="bg-slate-700" onClick={()=>setSelected(options.accounts.map(a=>a.code))}>Select all</Button><Button type="button" className="bg-slate-700" onClick={()=>{setSelected(options.mandatoryCodes);setBalances(b=>Object.fromEntries(Object.entries(b).filter(([code])=>options.mandatoryCodes.includes(code)||additional.some(a=>a.code===code))));setWatched(b=>b.filter(code=>options.mandatoryCodes.includes(code)||additional.some(a=>a.code===code)));}}>Core only</Button></div><h3 className="font-semibold">Additional client-specific heads</h3><div className="grid gap-2 sm:grid-cols-[1fr_2fr_1fr_auto]"><Input aria-label="Account code" placeholder="Code" value={newHead.code} onChange={e=>setNewHead(a=>({...a,code:e.target.value}))}/><Input aria-label="Account name" placeholder="Name" value={newHead.name} onChange={e=>setNewHead(a=>({...a,name:e.target.value}))}/><Select aria-label="Account type" value={newHead.type} onChange={e=>setNewHead(a=>({...a,type:e.target.value}))}>{['ASSET','LIABILITY','EQUITY','INCOME','EXPENSE'].map(t=><option key={t}>{t}</option>)}</Select><Button type="button" onClick={addAccount}>Add</Button></div><label className="flex gap-2 text-sm"><input type="checkbox" disabled={/tax|withholding|salary/i.test(newHead.name)} checked={newHead.requiresReview||/tax|withholding|salary/i.test(newHead.name)} onChange={e=>setNewHead({...newHead,requiresReview:e.target.checked})}/>Require firm review for this new account</label>{additional.map(a=><div key={a.code} className="flex justify-between rounded border p-2 text-sm"><span>{a.code} · {displayHead(a)} · {a.type}{a.requiresReview?' · Review':''}</span><button type="button" className="text-red-700" onClick={()=>removeAccount(a.code)}>Remove</button></div>)}</>}
        {step===3&&<><p className="text-sm text-slate-600">Optional opening balances as of {dateLabel(earliest)}. Enter assets, liabilities and equity only. Leave blank if historical balances will be entered later.</p><div className="max-h-80 overflow-auto rounded-md border"><table className="w-full text-left text-sm"><thead className="sticky top-0 bg-slate-100"><tr><th className="p-2">Account</th><th className="p-2">Debit (PKR)</th><th className="p-2">Credit (PKR)</th></tr></thead><tbody>{permanent.map(a=><tr key={a.code} className="border-t"><td className="p-2">{a.code} · {displayHead(a)}</td>{(['debit','credit'] as const).map(side=><td key={side} className="p-2"><Input aria-label={`${displayHead(a)} ${side}`} type="text" inputMode="decimal" disabled={Number(balances[a.code]?.[side==='credit'?'debit':'credit'])>0} value={(balances[a.code]?.[side]||'').replace(/\B(?=(\d{3})+(?!\d))/g,',')} onChange={e=>{const amount=e.target.value.replace(/,/g,""); if(!/^\d{0,13}(?:\.\d{0,2})?$/.test(amount)||amount===".")return;setBalances(b=>({...b,[a.code]:{debit:b[a.code]?.debit||'',credit:b[a.code]?.credit||'',[side]:amount}}))}}/></td>)}</tr>)}</tbody></table></div><div className="grid grid-cols-3 gap-2 rounded-md bg-slate-50 p-3 text-sm"><span>Debit<br/><b>{fmt(dr/100)}</b></span><span>Credit<br/><b>{fmt(cr/100)}</b></span><span className={validOpening?'text-emerald-700':'text-red-700'}>Difference<br/><b>{fmt((dr-cr)/100)}</b></span></div>{openingRows.filter(r=>['1100','2000'].includes(r.code)).map(r=><SplitRows key={r.code} code={r.code} total={r.debit+r.credit} rows={splits} set={split}/>)}<button type="button" onClick={()=>{setBalances({});split([])}} className="text-sm text-slate-600 underline">Clear / skip opening balances</button></>}
        {step===4&&<><SuggestCentres description={profile.description} industry={form.businessType} rows={suggestions} set={v=>{suggest(v);if(v.length)setCentreSelection(null)}}/><h3 className="font-semibold">Optional cost centre template</h3><p className="text-sm text-slate-600">Choose departmental dimensions now or skip and import later.</p><button type="button" className="text-sm text-emerald-700 underline" onClick={()=>{const t=recommendedTemplate(options.costCentreTemplates||[],form.businessType);if(t){suggest([]);setCentreSelection(selectionFor(t))}}}>Select suggested industry template</button><CostCentreTemplatePicker templates={options.costCentreTemplates||[]} value={centreSelection} onChange={v=>{suggest([]);setCentreSelection(v)}}/><h3 className="text-sm font-semibold">Financial indicators</h3><div className="grid gap-2 sm:grid-cols-2">{options.dashboardMetrics.map(m=><label key={m} className="flex gap-2 text-sm"><input type="checkbox" checked={metrics.includes(m)} onChange={()=>setMetrics(a=>toggle(a,m))}/>{metricNames[m]||m}</label>)}</div><h3 className="text-sm font-semibold">Important accounts and ledgers</h3><div className="max-h-64 space-y-2 overflow-auto rounded border p-3">{heads.map(a=><label className="flex gap-2 text-sm" key={a.code}><input type="checkbox" checked={watched.includes(a.code)} onChange={()=>setWatched(b=>toggle(b,a.code))}/>{a.code} · {displayHead(a)}</label>)}</div><p className="text-xs text-slate-500">Preferences are saved with the company.</p></>}
        {step===5&&<><ProfileReview value={profile}/><div className="space-y-1 text-sm"><p>Legal name · {form.legalName||form.name} · {profile.legalForm||form.entityType} · {form.businessType} · {form.city}</p><p>NTN / CNIC · {form.ntn||'—'} · STRN · {form.strn||'—'}</p><p>Sales tax · {form.isSalesTaxRegistered?'Yes':'No'} · SECP · {form.isSecpRegistered?'Yes':'No'} · Withholding · {form.isWithholdingAgent?'Yes':'No'}</p>{centres.map((c,i)=><p key={i}>{c.code} · {c.name} {c.parentCode&&'under '+c.parentCode}</p>)}{parties.map((p,i)=><p key={i}>{p.code} · {p.name} · {fmt(p.amount)}</p>)}</div><dl className="grid gap-3 text-sm sm:grid-cols-2"><div><dt className="text-slate-500">Company</dt><dd className="font-semibold">{form.name}</dd></div><div><dt className="text-slate-500">Fiscal calendar</dt><dd className="font-semibold">Starts {dateLabel(earliest)}</dd></div><div><dt className="text-slate-500">Accounts</dt><dd>{heads.length} · {heads.filter(a=>a.requiresReview).length} require review</dd></div><div><dt className="text-slate-500">Opening journal</dt><dd>{openingRows.length?`PKR ${fmt(dr/100)} balanced`:'Skipped'}</dd></div><div><dt className="text-slate-500">Dashboard</dt><dd>{metrics.length} indicators · {watched.length} accounts</dd></div><div><dt className="text-slate-500">Cost centres</dt><dd>{centres.length||centreSelection?.codes.length||0} selected</dd></div><div><dt className="text-slate-500">Owner</dt><dd>{form.clientOwnerEmail||'Invite the owner from Users & access after setup.'}</dd></div></dl><p className="rounded-md border bg-slate-50 p-3 text-sm">Create Client commits the company, selected accounts, cost centres, periods, optional opening journal and preferences in one database transaction.</p></>}
      </fieldset>{error&&<div role="alert" className="mt-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}{attempt.current&&<button type="button" disabled={busy} className="mt-2 block underline" onClick={()=>{if(window.confirm('Only start a new attempt after checking the firm client list and confirming the previous request did not create a client. Reset attempt?')){attempt.current='';try{sessionStorage.removeItem('hisabdost-client-onboarding-attempt');}catch{}setError('');}}}>Reset attempt after checking client list</button>}</div>}<div className="mt-5 flex justify-between gap-2 border-t pt-4"><button type="button" disabled={step===0||busy} className="rounded border px-4 py-2 text-sm disabled:opacity-40" onClick={()=>{setStep(s=>s-1);setError('');}}>Previous</button>{step<5?<Button type="button" onClick={advance}>Continue →</Button>:<Button type="button" disabled={busy} onClick={submit}>{busy?'Creating client...':'Create Client'}</Button>}</div></Card>
      <Card className="h-fit"><h3 className="font-semibold">Configuration summary</h3><dl className="mt-4 space-y-3 text-sm"><div><dt className="text-slate-500">Client</dt><dd>{form.name||'Not entered'}</dd></div><div><dt className="text-slate-500">Fiscal years</dt><dd>{history+1} · FY {earliest}–{currentYear+1}</dd></div><div><dt className="text-slate-500">Imported and new heads</dt><dd>{heads.length}</dd></div><div><dt className="text-slate-500">Opening balances</dt><dd>{openingRows.length?validOpening?'Balanced':'Review required':'Not entered'}</dd></div><div><dt className="text-slate-500">Dashboard</dt><dd>{metrics.length} indicators</dd></div></dl></Card>
    </div>
  </div>;
}
