'use client';
export type TaxChoice={category?:string;rate?:string;tax:string};
const zero=['Exempt','Zero rated'];
export function taxValid(l:TaxChoice){
 return !l.category||zero.includes(l.category)||!!l.rate&&/^\d{1,3}(\.\d{1,4})?$/.test(l.rate)&&Number(l.rate)>0&&Number(l.rate)<=100;
}
export function recalc<T extends TaxChoice>(line:T,net?:bigint):T{
 if(!line.category)return line;
 if(net===undefined||!taxValid(line)||zero.includes(line.category))return {...line,tax:'0'};
 const basis=BigInt(Math.round(Number(line.rate)*10000));
 const cents=(net*basis+BigInt(500000))/BigInt(1000000);
 return {...line,tax:(Number(cents)/100).toFixed(2)};
}
export function LineTax({line,index,locked,change}:{line:TaxChoice;index:number;locked:boolean;change:(patch:Partial<TaxChoice>)=>void}){
 return <div className="mb-1 space-y-1 text-xs">
 <select aria-label={'Tax category '+index} className="rounded border bg-white p-1" disabled={locked} value={line.category||''} onChange={e=>change({category:e.target.value,rate:'',tax:''})}>
 <option value="">Manual amount</option>{['Standard','Reduced','Provincial','Other',...zero].map(c=><option key={c}>{c}</option>)}</select>
 {!!line.category&&!zero.includes(line.category)&&<input aria-label={'Tax rate '+index} placeholder="Rate %" className="block w-28 rounded border p-1" disabled={locked} inputMode="decimal" value={line.rate||''} onChange={e=>change({rate:e.target.value})}/>}
 </div>;
}
