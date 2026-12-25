'use client';
import {useState} from 'react';
import {Input,Select,Button} from './Card';
import {api} from '@/lib/api';

export const blankProfile={description:'',address:'',phone:'',email:'',provincialId:'',taxOffice:'',legalForm:'',tradeCurrency:'PKR',fxRate:'',fxDate:'',fxBasis:''};
type Profile=typeof blankProfile;
const labels:Record<keyof Profile,string>={description:'Nature of business',address:'Business address',phone:'Phone',email:'Company email',provincialId:'Provincial registration',taxOffice:'Tax office',legalForm:'Legal form',tradeCurrency:'Trade currency',fxRate:'PKR per currency unit',fxDate:'Rate effective date',fxBasis:'Rate source and policy'};
export function ProfileFields({value:p,change}:{value:Profile;change:(v:Profile)=>void}){
  const field=(key:keyof Profile,type='text')=><label className="grid gap-1 text-sm">{labels[key]}<Input type={type} value={p[key]} onChange={e=>change({...p,[key]:e.target.value})}/></label>;
  return <div className="grid gap-3 sm:grid-cols-2">
    <label className="grid gap-1 text-sm sm:col-span-2">Nature of business<textarea className="rounded border p-3" value={p.description} maxLength={1200} onChange={e=>change({...p,description:e.target.value})} placeholder="We import textiles, run a dyeing unit and deliver to shops in Lahore."/></label>
    {field('address')}{field('email','email')}{field('phone')}{field('provincialId')}{field('taxOffice')}
    <label className="grid gap-1 text-sm">Trade currency<Select value={p.tradeCurrency} onChange={e=>change({...p,tradeCurrency:e.target.value,fxRate:'',fxBasis:'',fxDate:''})}>{['PKR','USD','GBP','EUR','AED','SAR','CNY'].map(x=><option key={x}>{x}</option>)}</Select></label>
    {p.tradeCurrency!=='PKR'&&<>{field('fxRate')}{field('fxDate','date')}{field('fxBasis')}<p className="text-sm">Books remain in PKR. This reference quotation does not convert posted entries.</p></>}
  </div>
}
export function ProfileReview({value}:{value:Partial<Profile>}){
 return <dl className="grid gap-2 text-sm sm:grid-cols-2">{(Object.keys(labels) as (keyof Profile)[]).filter(k=>value[k]).map(k=><div key={k}><dt className="text-slate-500">{labels[k]}</dt><dd className="break-words">{value[k]}</dd></div>)}</dl>
}
export function SavedProfile({id}:{id:string}){
 const [value,set]=useState<Partial<Profile>>(),[error,fail]=useState('');
 return <details className="mt-1 max-w-sm whitespace-normal" onToggle={e=>{if(e.currentTarget.open&&!value)api<Profile>('/firm/clients/'+id+'/profile').then(set).catch(e=>fail(e.message))}}><summary className="cursor-pointer text-xs text-emerald-800">Setup profile</summary>{value?Object.keys(value).length?<ProfileReview value={value}/>:<p>No extended profile recorded.</p>:error||'Loading…'}</details>
}

export type Split={code:string;name:string;amount:string};
export function SplitRows({code,rows,set,total}:{code:string;rows:Split[];set:(a:Split[])=>void;total:number}){
 const kind=code==='1100'?'customer':'vendor';
 const amount=rows.filter(r=>r.code===code).reduce((a,x)=>a+Math.round(Number(x.amount)*100),0);
 return <div className="space-y-2 rounded border p-3 text-sm">
 <strong>{code} · New {kind} openings</strong><p>Leave unallocated or assign the full balance. Each row creates a new {kind}. Remaining PKR {((Math.round(total*100)-amount)/100).toFixed(2)}</p>
 {rows.map((r,i)=>r.code===code&&<div key={i} className="flex gap-2"><Input aria-label={kind+' name'} placeholder="Name" value={r.name} onChange={e=>set(rows.map(x=>x===r?{...r,name:e.target.value}:x))}/><Input aria-label={kind+' amount'} inputMode="decimal" placeholder="Amount" value={r.amount} onChange={e=>set(rows.map(x=>x===r?{...r,amount:e.target.value}:x))}/><button type="button" onClick={()=>set(rows.filter(x=>x!==r))}>Remove</button></div>)}
 <button className="underline" type="button" onClick={()=>set([...rows,{code,name:'',amount:''}])}>Add {kind} split</button></div>
}

export type Suggestion={code:string;name:string;parentCode:string|null;reason:string;keep:boolean};
// Rank local department descriptions by token overlap. No company data leaves the device.
const topics=[
 ['Purchasing','procurement purchases purchase import imports sourcing suppliers khareed wholesale'],
 ['Warehouse','stock storage warehouses warehouse inventory distribution wholesale godown'],
 ['Production','production manufacturing manufacture factory assembly textile textiles cotton mill dyeing packing'],
 ['Distribution','delivery distribution transport freight trucks logistics deliver courier drivers'],
 ['Retail sales','shops retail store branches clothing outlets showroom sales'],
 ['Online orders','online web ecommerce social website daraz'],
 ['Client services','clients projects agency consulting software advisory freelancer service services'],
 ['Clinical services','hospital clinic pharmacy patient medical healthcare patients'],
 ['Kitchen','food meals restaurant kitchen catering cafe'],
 ['Quality control','inspection quality testing packing packaging'],
];
function recommend(text:string,industry:string){
 const words=new Set((text+' '+industry).toLowerCase().match(/[a-z]+/g));
 const hits=topics.map(([name,keys])=>({name,matches:keys.split(' ').filter(k=>words.has(k))})).filter(x=>x.matches.length).sort((a,b)=>b.matches.length-a.matches.length);
 return [{code:'OPS',name:'Operations',parentCode:null,reason:'Parent for operating departments',keep:true},...hits.map((x,i)=>({code:'OPS-'+String(i+1).padStart(2,'0'),name:x.name,parentCode:'OPS',reason:'Matched '+x.matches.join(', '),keep:true})),{code:'ADM',name:'Administration',parentCode:null,reason:'Optional shared overhead',keep:false}];
}
export function SuggestCentres({description,industry,rows,set}:{description:string;industry:string;rows:Suggestion[];set:(v:Suggestion[])=>void}){
 return <div className="space-y-3 rounded-lg border border-emerald-200 p-4 text-sm">
 <h3 className="font-semibold">Cost centres from the business description</h3>
 <p>Suggestions run on this device. Keep only the centres you want. You can also use the industry template below.</p>
 <Button type="button" disabled={!description.trim()} onClick={()=>set(recommend(description,industry))}>Suggest cost centres</Button>
 {rows.map((r,i)=>{
 const update=(d:Partial<Suggestion>)=>set(rows.map(x=>r===x?{...r,...d}:x.parentCode===r.code?{...x,parentCode:d.keep===false?null:d.code??x.parentCode}:x));
 return <div key={i} className="grid items-center gap-2 border-t pt-2 sm:grid-cols-[auto_1fr_2fr_2fr]">
 <input type="checkbox" aria-label={'Keep '+r.name} checked={r.keep} onChange={e=>update({keep:e.target.checked})}/>
 <Input aria-label="Suggested code" value={r.code} onChange={e=>update({code:e.target.value.toUpperCase()})}/>
 <Input aria-label="Suggested name" value={r.name} onChange={e=>update({name:e.target.value})}/>
 <Select aria-label="Suggested parent" value={r.parentCode||''} onChange={e=>update({parentCode:e.target.value||null})}><option value="">Root centre</option>{rows.map((x,k)=>x!==r&&x.keep&&<option key={k} value={x.code}>{x.name}</option>)}</Select>
 <small className="text-slate-600 sm:col-span-4">{r.reason}</small></div>})}
 {rows.length>0&&<button type="button" className="underline" onClick={()=>set([])}>Discard suggestions</button>}
 </div>
}
