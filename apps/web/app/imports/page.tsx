'use client';
import {useState,useEffect} from 'react';
import {useWorkspace} from '@/components/AppShell';
import {ClientRequired} from '@/components/ClientRequired';
import {api,getBusinessId} from '@/lib/api';
import {readSheet,Sheets} from '@/lib/read-sheet';

const fields=['voucher','date','account','debit','credit','party','centre','narration'];
const kinds=['JV','BPV','BRV','CPV','CRV','CV','OPENING','TRIAL'];
type Row=Record<string,string>;
type Result={id?:string;status:string;count?:number;refs?:string[];comparison?:{code:string;name:string;book:number;file:number;difference:number}[]};
type History={id:string;createdAt:string;batch:{kind:string;rows:Row[]};status:string;mine:boolean;canApprove:boolean};
const panel='rounded-xl bg-white p-5 border border-slate-200 space-y-4';
const control='block w-full border border-slate-300 rounded-md px-2 py-2 bg-white';
const button='rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800 disabled:opacity-40';
const money=(n:number)=>n.toLocaleString('en-PK',{minimumFractionDigits:2,maximumFractionDigits:2});
function Lines({rows}:{rows:Row[]}){
 const sum=(key:string)=>money(rows.reduce((n,r)=>n+Math.round(Number(r[key])*100),0)/100);
 return <div className="overflow-auto max-h-80"><table className="w-full text-sm text-left whitespace-nowrap">
 <thead className="sticky top-0 bg-slate-100"><tr><th>#</th>{fields.map(f=><th key={f} className="p-2 capitalize">{f}</th>)}</tr></thead>
 <tbody>{rows.map((r,i)=><tr className="border-b" key={i}><td>{i+1}</td>{fields.map(f=><td key={f} className="p-2">{r[f]}</td>)}</tr>)}</tbody>
 <tfoot className="sticky bottom-0 bg-emerald-50"><tr><th colSpan={4}>Total PKR</th><th>{sum('debit')}</th><th>{sum('credit')}</th><td colSpan={3}/></tr></tfoot></table></div>
}
export default function Imports(){
 const {businessId}=useWorkspace();
 return <ClientRequired><ImportForm key={businessId} b={businessId}/></ClientRequired>;
}
function ImportForm({b}:{b:string}){
 const [kind,setKind]=useState('JV'),[data,setData]=useState<Sheets>({}),[sheet,setSheet]=useState(''),[map,setMap]=useState<Record<string,number>>({});
 const [date,setDate]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState<Result>(),[items,setItems]=useState<History[]>([]);
 const endpoint='/imports/'+b;
 const refresh=()=>api<History[]>(endpoint).then(setItems).catch(e=>setError(e.message));
 useEffect(()=>{void refresh()},[b]);
 function choose(d:Sheets,name:string){
  setResult(undefined);setData(d);setSheet(name);
  setMap(Object.fromEntries(fields.map(k=>[k,d[name]?.[0].findIndex(x=>x?.trim().toLowerCase()===k)??-1])));
 }
 const asOf=['OPENING','TRIAL'].includes(kind);
 const grid=data[sheet]||[];
 const rows:Row[]=grid.slice(1).map(line=>Object.fromEntries(fields.map(f=>[f,asOf&&f==='date'&&date?date:line[map[f]]?.trim()||(asOf&&f==='voucher'?kind:'')])));
 const example=fields.join(',')+'\n'+['1000','3000'].map((a,i)=>[kind+'-001',date||'2026-01-01',a,i?'':'100',i?'100':'','','','Example'].join(',')).join('\n');
 async function run(action:string,id?:string){
  setBusy(true);setError('');setResult(undefined);
  try{
   if(getBusinessId()!==b)throw Error('Company changed. Reload before continuing.');
   const input=['preview','submit'].includes(action)?{action,id,kind,rows}:{action,id};
   const res=await api<Result>(endpoint,{method:'POST',body:JSON.stringify(input)});
   setResult(res);if(action!=='preview')await refresh();
  }catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 return <main className="space-y-5 text-sm text-slate-800">
 <h1 className="text-2xl font-bold">Import records</h1>
 <fieldset disabled={busy} className={panel}>
 <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
 <label>Import type<select className={control} value={kind} onChange={e=>{setKind(e.target.value);setResult(undefined);setError('')}}>{kinds.map(k=><option key={k}>{k}</option>)}</select></label>
 <label>CSV or XLSX<input className={control} type="file" accept=".csv,.xlsx" onChange={async e=>{
  const file=e.target.files?.[0];choose({},'');setError('');if(!file)return;setBusy(true);
  try{const d=await readSheet(file),s=Object.keys(d)[0];if(!s)throw Error('No data rows found.');choose(d,s)}catch(err){setError((err as Error).message)}finally{setBusy(false)}
 }}/></label>
 {sheet&&<label>Worksheet<select className={control} value={sheet} onChange={e=>choose(data,e.target.value)}>{Object.keys(data).map(s=><option key={s}>{s}</option>)}</select></label>}
 {asOf&&<label>Override as-of date<input className={control} type="date" value={date} onChange={e=>{setDate(e.target.value);setResult(undefined)}}/></label>}
 </div>
 <p><a download={kind+'-example.csv'} className="font-semibold underline text-emerald-800" href={'data:text/csv;charset=utf-8,'+encodeURIComponent(example)}>Download column example</a> · Replace sample codes with this company’s active codes. Use text dates YYYY-MM-DD and plain amounts. Limit 300 rows and 30 vouchers. Formulas and macros are unsupported.</p>
 <p>{kind==='TRIAL'?'Compare signed balances to the ledger. This file cannot post.':kind==='OPENING'?'Use a single reference on the first day of an open period in empty books. Split control accounts by party code.':'Use one reference and date per voucher. Add party codes to control lines only. Payments credit cash or bank. Receipts debit cash or bank.'}</p>
 {!!rows.length&&<><div className="grid grid-cols-2 sm:grid-cols-4 gap-3">{fields.map(k=><label key={k} className="capitalize">{k}<select className={control} value={map[k]} onChange={e=>{setMap({...map,[k]:Number(e.target.value)});setResult(undefined)}}><option value={-1}>Unused</option>{grid[0].map((h,i)=><option key={i} value={i}>{i+1}. {h}</option>)}</select></label>)}</div>
 <Lines rows={rows}/>
 <button className={button} onClick={()=>run('preview')}>Validate preview</button>
 {result?.count&&<button className={button+' ml-2'} onClick={()=>run('submit',result.id)}>Submit for review</button>}</>}
 </fieldset>
 {busy&&<p role="status">Checking…</p>}{error&&<p role="alert" className="p-3 text-red-800 bg-red-50">{error}</p>}
 {result&&<section className={panel}><strong role="status">{result.status} {result.refs?.join(', ')}</strong>
 {result.comparison&&<div className="overflow-auto"><table className="w-full text-left"><thead><tr><th>Account</th><th>File</th><th>Ledger</th><th>Difference</th></tr></thead><tbody>{result.comparison.map(x=><tr key={x.code} className={x.difference?'bg-amber-50':''}><td>{x.code} {x.name}</td>{[x.file,x.book,x.difference].map((n,i)=><td key={i}>{money(n)}</td>)}</tr>)}</tbody></table></div>}</section>}
 <fieldset disabled={busy} className={panel}><h2 className="font-bold text-lg">Recent submissions</h2>
 <p>A different partner or manager reviews each batch. Posting checks the entire batch again.</p>
 {items.map(x=><details key={x.id} className="border-t py-3"><summary className="cursor-pointer">{x.batch.kind} · {x.batch.rows[0].voucher} · {x.batch.rows.length} rows · {new Date(x.createdAt).toLocaleString('en-GB',{timeZone:'Asia/Karachi'})} · {x.status.slice(7)} {x.mine?' · Yours':''}</summary>
 <Lines rows={x.batch.rows}/>
 {x.status==='IMPORT_SUBMITTED'&&x.canApprove&&!x.mine&&<><button className={button} onClick={()=>run('approve',x.id)}>Approve batch</button> <button className="underline ml-3" onClick={()=>run('reject',x.id)}>Reject batch</button></>}
 {x.status==='IMPORT_APPROVED'&&<button className={button} onClick={()=>{if(confirm('Post all '+x.batch.rows.length+' reviewed rows to the selected ledger?'))void run('commit',x.id)}}>Post approved batch</button>}
 </details>)}</fieldset>
 </main>
}
