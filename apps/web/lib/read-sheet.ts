import {Unzip, UnzipInflate, strFromU8} from 'fflate';
export type Sheets=Record<string,string[][]>;
const invalid=(s:string):never=>{throw Error(s)};
function csv(text:string){
 const rows:string[][]=[];let cells:string[]=[],s='',quoted=false;
 for(let i=0;i<=text.length;i++){
  const c=text[i]??'\n';
  if(c==='"'){
   if(quoted&&text[i+1]==='"'){s+='"';i++}
   else {if(!quoted&&s||quoted&&text[i+1]&&!/[,\r\n]/.test(text[i+1]))invalid('Malformed CSV quotation.');quoted=!quoted}
  }else if(!quoted&&(c===','||c==='\n'||c==='\r')){
   cells.push(s.trim());s='';
   if(c!==','){if(cells.some(Boolean))rows.push(cells);cells=[]}
  }else s+=c;
  if(rows.length>301||cells.length>60)invalid('Limit the sheet to 300 rows and 60 columns.');
 }
 if(quoted)invalid('Unclosed quoted field.');
 return rows;
}
export async function readSheet(file:File):Promise<Sheets>{
 if(file.size>2_000_000)invalid('Limit the file to 2 MB.');
 const bytes=new Uint8Array(await file.arrayBuffer());
 if(/\.csv$/i.test(file.name))return {CSV:csv(new TextDecoder('utf-8',{fatal:true}).decode(bytes))};
 if(!/\.xlsx$/i.test(file.name))invalid('Use CSV or XLSX.');
 const docs=new Map<string,Document>();let size=0,count=0;
 const zip=new Unzip(f=>{
  if(++count>160||/vba|macro|externalLinks|\.bin$|embeddings|\.\.\//i.test(f.name))invalid('Use a values-only workbook without macros or external links.');
  if(!/\.(xml|rels)$/.test(f.name))return;
  const chunks:Uint8Array[]=[];
  f.ondata=(err,part,done)=>{
   if(err)throw err;
   size+=part.length;if(size>8000000)invalid('Expanded workbook is too large.');
   chunks.push(part);
   if(done){
    const buf=new Uint8Array(chunks.reduce((n,b)=>n+b.length,0));let offset=0;
    for(const chunk of chunks){buf.set(chunk,offset);offset+=chunk.length}
    const xml=strFromU8(buf);
    if(/<!DOCTYPE|<!ENTITY|macroEnabled/i.test(xml))invalid('Unsafe XML or macro workbook.');
    const doc=new DOMParser().parseFromString(xml,'application/xml');
    if(docs.has(f.name)||doc.querySelector('parsererror')||doc.getElementsByTagNameNS('*','f').length)invalid('Remove formulas or repair the workbook first.');
    docs.set(f.name,doc);
   }
  };f.start();
 });
 zip.register(UnzipInflate);
 for(let offset=0;offset<bytes.length;offset+=4096)zip.push(bytes.subarray(offset,offset+4096),offset+4096>=bytes.length);
 const shared=Array.from(docs.get('xl/sharedStrings.xml')?.querySelectorAll('si')||[],x=>x.textContent||'');
 const sheets:Sheets=Object.create(null);
 for(const sheet of Array.from(docs.get('xl/workbook.xml')?.querySelectorAll('sheet')||[])){
  const rel=Array.from(docs.get('xl/_rels/workbook.xml.rels')?.querySelectorAll('Relationship')||[]).find(r=>r.id===sheet.getAttribute('r:id')||r.getAttribute('Id')===sheet.getAttribute('r:id'));
  const target=rel?.getAttribute('Target')||'';
  const doc=docs.get(target.startsWith('/')?target.slice(1):'xl/'+target);
  if(!doc)invalid('Unsupported worksheet.');
  const rows:string[][]=[];
  for(const row of Array.from(doc!.querySelectorAll('sheetData row'))){
   const values:string[]=[];
   for(const cell of Array.from(row.querySelectorAll('c'))){
    const ref=cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0]||invalid('Missing cell coordinates.');
    const col=Array.from(ref).reduce((n,c)=>26*n+c.charCodeAt(0)-64,0)-1;
    if(col>=60||values[col]!==undefined||cell.getAttribute('t')==='e')invalid('Unsupported column or cell error.');
    const v=cell.querySelector('v')?.textContent||cell.querySelector('is')?.textContent||'';
    values[col]=(cell.getAttribute('t')==='s'?shared[+v]??invalid('Unknown shared string'):v).trim();
   }
   if(values.some(Boolean))rows.push(values);
   if(rows.length>301)invalid('Split the sheet into at most 300 data rows.');
  }
  if(rows.length>1)sheets[sheet.getAttribute('name')||'Sheet']=rows;
 }
 return sheets;
}
