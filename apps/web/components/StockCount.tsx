'use client';
import {useState} from 'react';
import {api,postAccounting,getBusinessId} from '@/lib/api';
import {useWorkspace} from './AppShell';
type Check={book:number;delta:number;stock:string;cost:string};
export function StockCount(){
 const {businessId}=useWorkspace();
 return <Count b={businessId} key={businessId}/>;
}
function Count({b}:{b:string}){
 const [date,D]=useState(''),[value,V]=useState(''),[note,N]=useState(''),[check,C]=useState<Check>(),[message,M]=useState(''),[busy,B]=useState(false);
 const input='mt-1 block w-full rounded-lg border p-2';
 async function run(){
  if(busy||b!==getBusinessId())return;
  const path='/accounting/businesses/'+b+'/stock-count',data={date,value:Number(value)};
  B(true);M('');
  try{
   if(!check)C(await api<Check>(path,{method:'POST',body:JSON.stringify(data)}));
   else if(confirm('Post the stock adjustment for '+date+'?')){
    const result=await postAccounting<{entryNo:string}>(path,{...data,note,expected:check.book});
    M('Posted '+result.entryNo);C(undefined);N('');V('');
   }
  }catch(err){M((err as Error).message);C(undefined)}finally{B(false)}
 }
 return <details className="rounded-xl bg-white border p-5 text-sm"><summary className="font-semibold cursor-pointer">Closing stock adjustment</summary>
 <fieldset className="mt-4 grid sm:grid-cols-3 gap-3" disabled={busy} onChange={()=>{C(undefined);M('')}}>
 <label>Count date<input type="date" className={input} value={date} onChange={e=>D(e.target.value)}/></label>
 <label>Counted value for 1200 (PKR)<input inputMode="decimal" className={input} value={value} onChange={e=>V(e.target.value)}/></label>
 <label>Count basis<input className={input} maxLength={300} value={note} onChange={e=>N(e.target.value)}/></label></fieldset>
 {check&&<p className="my-3">Book value {check.book.toFixed(2)} · {check.delta===0?'Already reconciled':('Debit '+(check.delta>0?check.stock:check.cost)+' and credit '+(check.delta>0?check.cost:check.stock)+' by '+Math.abs(check.delta).toFixed(2))}</p>}
 <button className="mt-3 rounded-lg bg-emerald-700 px-4 py-2 text-white disabled:opacity-40" disabled={busy||!date||!/^\d+(\.\d{1,2})?$/.test(value)||note.trim().length<5||check?.delta===0} onClick={run}>{check?'Post adjustment':'Preview stock'}</button>
 {message&&<p role="status" className="mt-2">{message}</p>}</details>
}
