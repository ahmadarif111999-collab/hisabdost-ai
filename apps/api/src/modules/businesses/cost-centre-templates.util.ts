import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';

export type TemplateRow = { code: string; name: string; parentCode: string | null };
export type Template = { id: string; label: string; rows: TemplateRow[]; revision: string };
const groups: Array<[string,string,string[]]> = [
  ['CC-001','Administration',['Human Resources','Accounts & Finance','IT Department','Management']],
  ['CC-002','Operations',['General Operations','Maintenance']],
  ['CC-003','Sales & Marketing',['Sales','Marketing']],
  ['CC-004','Procurement',['Local Purchases','Imports']],
  ['CC-005','Production',['Manufacturing','Quality Control','Packing']],
  ['CC-006','Logistics & Distribution',['Warehouse','Transportation']],
  ['CC-007','Project Operations',['Project Delivery','Client Services']],
];
const definitions = [
  { id:'manufacturing',label:'Manufacturing',groups:[0,1,2,3,4,5] },
  { id:'retail',label:'Retail',groups:[0,1,2,3,5] },
  { id:'wholesale',label:'Wholesale',groups:[0,2,3,5] },
  { id:'services',label:'Services',groups:[0,1,2,6] },
  { id:'sole-proprietor',label:'Sole proprietor',groups:[0,1,2] },
];
function revision(rows: TemplateRow[]) { return createHash('sha256').update(JSON.stringify(rows)).digest('hex'); }
function builtin(id: string): TemplateRow[] {
  const def=definitions.find(d=>d.id===id);
  if(!def) throw new BadRequestException('Unknown cost centre template.');
  return def.groups.flatMap(i=>{const [code,name,children]=groups[i];return [{code,name,parentCode:null},...children.map((n,j)=>({code:`${code}-${String(j+1).padStart(2,'0')}`,name:n,parentCode:code}))];});
}
const normalizedName=(s:string)=>s.trim().replace(/\s+/g,' ').toLowerCase();
export function validateTemplateRows(value: unknown): TemplateRow[] {
  if(!Array.isArray(value)||value.length>100) throw new BadRequestException('A template supports at most 100 centres.');
  const rows:TemplateRow[]=value.map((v:unknown)=>{
    if(!v||typeof v!=='object'||Array.isArray(v)) throw new BadRequestException('Invalid template row.');
    const r=v as Record<string,unknown>;
    if(typeof r.code!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(r.code.trim())||typeof r.name!=='string'||!r.name.trim()||r.name.trim().length>200||!(r.parentCode===null||typeof r.parentCode==='string')) throw new BadRequestException('Enter valid centre codes, names and parents.');
    return {code:r.code.trim().toUpperCase(),name:r.name.trim(),parentCode:typeof r.parentCode==='string'?r.parentCode.trim().toUpperCase():null};
  });
  const map=new Map(rows.map(r=>[r.code,r]));
  if(map.size!==rows.length) throw new BadRequestException('Duplicate template code.');
  const ordered:TemplateRow[]=[]; const done=new Set<string>();const visiting=new Set<string>();const names=new Set<string>();
  function walk(r:TemplateRow){
    if(done.has(r.code))return;
    if(visiting.has(r.code))throw new BadRequestException('Circular template hierarchy.');
    visiting.add(r.code);
    if(r.parentCode!==null){const p=map.get(r.parentCode);if(!p)throw new BadRequestException('Template parent is missing.');walk(p);}
    const key=JSON.stringify([r.parentCode,normalizedName(r.name)]);if(names.has(key))throw new BadRequestException('Duplicate name under the same template parent.');names.add(key);
    visiting.delete(r.code);done.add(r.code);ordered.push(r);
  }
  rows.forEach(walk);return ordered;
}
export async function templatesFor(tx:Prisma.TransactionClient,organizationId:string):Promise<Template[]> {
  const config=await tx.costCentreTemplateConfig.findMany({where:{organizationId}});
  return definitions.map(d=>{const saved=config.find(c=>c.templateId===d.id);const rows=validateTemplateRows(saved?saved.rows:builtin(d.id));return {id:d.id,label:d.label,rows,revision:revision(rows)};});
}
export function defaultTemplate(id:string){return validateTemplateRows(builtin(id));}
export type Selection = { templateId:string; revision:string; codes:string[] };
export function parseSelection(value:unknown):Selection {
  if(!value||typeof value!=='object'||Array.isArray(value))throw new BadRequestException('Select a cost centre template.');
  const r=value as Record<string,unknown>;
  if(typeof r.templateId!=='string'||typeof r.revision!=='string'||!Array.isArray(r.codes)||r.codes.length>100||r.codes.some(c=>typeof c!=='string'||c.length>40)||new Set(r.codes).size!==r.codes.length)throw new BadRequestException('Invalid cost centre template selection.');
  return {templateId:r.templateId,revision:r.revision,codes:r.codes as string[]};
}
export function selectedRows(templates:Template[],selection:Selection){
  const t=templates.find(t=>t.id===selection.templateId);if(!t||t.revision!==selection.revision)throw new ConflictException('Cost centre template changed. Refresh and review your selection.');
  const codes=new Set(selection.codes);const map=new Map(t.rows.map(r=>[r.code,r]));
  for(const code of selection.codes){let r=map.get(code);if(!r)throw new BadRequestException('Unknown selected cost centre.');while(r.parentCode){codes.add(r.parentCode);r=map.get(r.parentCode)!;}}
  return t.rows.filter(r=>codes.has(r.code));
}
type Existing={id:string;code:string;name:string;parentId:string|null;isActive:boolean};
export function planImport(rows:TemplateRow[],existing:Existing[]){
  const plan:Array<TemplateRow & {action:'create'|'skip'|'conflict';reason:string;existingId:string|null}>=[];
  for(const row of rows){
    const parent=row.parentCode?plan.find(p=>p.code===row.parentCode):undefined;
    const matches=existing.filter(e=>e.code.toUpperCase()===row.code);
    const parentId=parent?.existingId??null;
    let action:'create'|'skip'|'conflict'='create',reason='New centre',existingId:string|null=null;
    if(row.parentCode&&(!parent||parent.action==='conflict')){action='conflict';reason='Parent has a conflict';}
    else if(matches.length){const e=matches[0];if(matches.length===1&&e.isActive&&normalizedName(e.name)===normalizedName(row.name)&&(!parent||parent.action==='skip')&&e.parentId===parentId){action='skip';reason='Matching active centre already exists';existingId=e.id;}else{action='conflict';reason='Existing code differs, is inactive, or has a different parent';}}
    else if((!parent||parent.action==='skip')&&existing.some(e=>e.parentId===parentId&&normalizedName(e.name)===normalizedName(row.name))){action='conflict';reason='Same name under this parent uses a different code';}
    plan.push({...row,action,reason,existingId});
  }return plan;
}
export async function importCentres(tx:Prisma.TransactionClient,organizationId:string,businessId:string,userId:string,selection:Selection){
  const rows=selectedRows(await templatesFor(tx,organizationId),selection);
  const plan=planImport(rows,await tx.costCentre.findMany({where:{businessId}}));
  if(plan.some(r=>r.action==='conflict'))throw new ConflictException('Cost centre import conflicts. Refresh the preview and resolve the existing records manually. Nothing imported.');
  const ids=new Map<string,string>();let created=0;
  for(const r of plan){if(r.action==='skip'){ids.set(r.code,r.existingId!);continue;}
    const saved=await tx.costCentre.create({data:{businessId,code:r.code,name:r.name,parentId:r.parentCode?ids.get(r.parentCode)!:null,isActive:true}});ids.set(r.code,saved.id);created++;
    await tx.auditLog.create({data:{organizationId,businessId,userId,action:'COST_CENTRE_CREATED',entityType:'CostCentre',entityId:saved.id,afterJson:{code:r.code,name:r.name,parentId:saved.parentId,source:'template',templateId:selection.templateId}}});
  }
  return {created,skipped:plan.length-created};
}
