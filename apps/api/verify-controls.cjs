const assert = require("node:assert/strict");
const {
  enforceAction,
  restrictions,
  limitsFor,
  assignedGrant,
  grants,
} = require("./dist/common/auth/action-access");
const { bookDate } = require("./dist/common/book-date");
const {
  invoiceAmounts,
} = require("./dist/modules/invoices/invoice-amounts.util");
const midnight = Date.parse("2026-06-30T19:00:00Z");
assert.equal(bookDate(midnight - 1).toISOString(), "2026-06-30T00:00:00.000Z");
assert.equal(bookDate(midnight).toISOString(), "2026-07-01T00:00:00.000Z");
assert.deepEqual(limitsFor("FIRM_PARTNER"), []);
for (const key of Object.keys(grants)) {
  for (const role of ["CLIENT_STAFF", "CLIENT_ASSIGNED"]) {
    const m = { role, extraAccess: [key] };
    for (const other of Object.keys(grants))
      assert.equal(assignedGrant(m, other), key === other);
    assert(!assignedGrant({ role }, key));
    assert(!assignedGrant({ role, extraAccess: key }, key));
    assert(!assignedGrant({ ...m, extraAccess: [] }, key));
    assert(!assignedGrant({ ...m, role: "CLIENT_REVIEWER" }, key));
  }
}
const denied = (action, key, body = {}, params = {}) => {
  const rule = "LIMIT_" + key;
  assert(Object.hasOwn(restrictions, rule), rule);
  assert.throws(
    () => enforceAction(action, { body, params }, [rule]),
    (e) => e.getStatus() === 403,
  );
  enforceAction(action, { body, params }, []);
};
for (const kind of ["BPV", "BRV", "CPV", "CRV", "CV"]) {
  denied("Accounting.treasuryVoucher", kind, { voucherType: kind });
  denied("Import.run", "FILE_" + kind, { action: "submit", kind });
  denied("Import.run", kind, { action: "submit", kind });
}
for (const a of ["submit", "approve", "commit"])
  denied("Import.run", "BATCH_" + a, { action: a, kind: "JV" });
for (const action of [
  "AccountingReporting.preview",
  "Accounting.previewReport",
  "AccountingReporting.export",
  "XlsxExport.exportReport",
]) {
  denied(action, "profit-loss");
  denied(action, "trial-balance", { reportType: "trial-balance" });
}
denied("PartyMasters.create", "Customer_Create", {}, { kind: "customer" });
denied(
  "PartyMasters.update",
  "Vendor_Deactivate",
  { isActive: false },
  { kind: "vendor" },
);
denied("Ai.approveAction", "DECIDE");
denied("PartySubledgers.change", "REVERSE", { action: "reverse" });
denied("Documents.resolveWithoutDocument", "RESOLVE");
const { isCompanyReport, assertCompanyReportView } = require('./dist/common/auth/report-access');
const policy = { allowClientOwnerViewReports: true, allowClientManagerViewReports: true, allowClientStaffViewReports: false };
for (const action of ['AccountingReporting.preview','FinancialStatements.preview','Accounting.trialBalance',
  'Accounting.previewReport', 'XlsxExport.exportApprovedRequest','AccountingViews.ledger']) {
  assert(isCompanyReport(action), action);
}
assert(!isCompanyReport('PartySubledgers.change'));
for (const role of ['CLIENT_STAFF','CLIENT_MANAGER','CLIENT_OWNER']) {
  const key = { CLIENT_STAFF:'allowClientStaffViewReports', CLIENT_OWNER:'allowClientOwnerViewReports', CLIENT_MANAGER:'allowClientManagerViewReports' }[role];
  assert.throws(() => assertCompanyReportView(role,{...policy,[key]:false}), e => e.getStatus() === 403);
  assertCompanyReportView(role,{...policy,[key]:true});
}
denied('PartySubledgers.change','ALLOCATE',{action:'allocate'});
denied('PartySubledgers.change','SUBLEDGER',{action:'allocate'});
const row = {
  quantity: 1,
  unitPrice: 10.1,
  taxCategory: "Standard",
  taxRate: 5,
  description: "Test",
  taxAmount: 0.51,
};
assert.equal(invoiceAmounts([row]).total.toFixed(2), "10.61");
assert.throws(() => invoiceAmounts([{ ...row, taxAmount: 0.5 }]));
assert.throws(() => invoiceAmounts([{ ...row, taxCategory: "Exempt" }]));
console.log(
  "Action limits, grants, accounting midnight and tax rounding passed",
);

// Bilingual financial review uses existing permissions and precise, posted figures.
{
  const { reviewDates, explainMovements, repeatCandidates } = require("./dist/modules/accounting/intelligence");
  const { Prisma } = require("@prisma/client");
  const money = (n) => new Prisma.Decimal(n);
  for (const key of ["INTELLIGENCE","ANALYSIS","STATEMENTS","COMPARE","general-ledger","profit-loss"]) {
    denied("Intelligence.review",key,{topic:"income"});
    denied("Intelligence.evidence",key);
  }
  denied("Intelligence.evidence","JOURNALS");
  for(const key of ["AGED","SUBLEDGER","PURCHASES","INVOICES","general-ledger"]) denied("Intelligence.review",key,{topic:"controls"});
  for(const key of ["missing-documents","VIEW_DOC","PURCHASES","JOURNALS","general-ledger"]) denied("Intelligence.review",key,{topic:"close"});
  assert.deepEqual(reviewDates("2026-01","2026-01-12"), {
    from:"2026-01-01", to:"2026-01-12", previousFrom:"2025-12-01", previousTo:"2025-12-12", ongoing:true
  });
  assert.equal(reviewDates("2024-03","2024-03-30").previousTo,"2024-02-29");
  assert.equal(reviewDates("2024-02","2024-02-29").previousTo,"2024-01-31");
  for(const m of ["2026-13","2026-1","2026-01-01","2027-01",""]) assert.throws(()=>reviewDates(m,"2026-06-01"));
  const heads=[{id:"i",code:"4000",name:"Retail",type:"INCOME"},{id:"e",code:"5000",name:"Cost",type:"EXPENSE"}];
  const line=(accountId,d,c)=>({accountId,_sum:{debit:money(d),credit:money(c)}});
  const result=explainMovements(heads,[line("i",0,"98.02"),line("e","30.01",0)],[line("i",0,120),line("e",10,0)]);
  assert.deepEqual(result.profit,{current:"68.01",previous:"110.00",change:"-41.99",percent:"-38.2"});
  assert.deepEqual(result.drivers.map(d=>d.impact),["-21.98","-20.01"]);
  const loss=explainMovements(heads,[],[line("e","14.18",0)]);
  assert.equal(loss.profit.percent,null);
  assert.equal(loss.drivers[0].impact,"14.18");
  assert.equal(explainMovements(heads,[],[]).profit.current,"0.00");
  const entry=(id,swap=false,costCentreId=null)=>{
    const lines=[{accountId:"i",debit:money(0),credit:money(99),costCentreId},{accountId:"b",debit:money(99),credit:money(0),costCentreId}];
    return {id,entryDate:new Date("2026-01-01"),lines:swap?lines.reverse():lines};
  };
  assert.deepEqual(repeatCandidates([entry("a"),entry("b",true),entry("c",false,"cost")]),[["a","b"]]);
  console.log("Financial intelligence controls, review dates, exact totals and duplicate checks passed.");
}

// Financial Intelligence · reconciliation, authorization and the optional ranking boundary.
{
  const { parseBank, reconcileStage } = require("./dist/modules/accounting/bank-review");
  const { advisoryConfig, insights, rankFocus } = require("./dist/modules/accounting/advisory");
  const h="Date,Reference,Amount,Balance\n";
  const parse=rows=>parseBank(h+rows,"2026-01-01","2026-01-31");
  const a="2026-01-05,A,20.10,21.10";
  const stage=parse(a+"\n2026-01-06,B,-7.51,13.59");
  assert.equal(stage.opening,"1.00");
  assert.equal(stage.closing,"13.59");
  for(const bad of [a+"\n"+a, a+"\n2026-01-06,B,-7.50,13.59", "2026-02-01,B,1,1", "2026-01-06,A,0.001,1", "2026-01-06,=C2,5,1", "2026-01-06,X,0,1", "2026-01-06,X,4,1,details"])assert.throws(()=>parse(bad));
  const one={date:"2026-01-05",ref:"Book",amount:"20.10",id:"A",signature:"v1"};
  const calc=(...books)=>reconcileStage(stage,books);
  assert.equal(calc(one).rows[0].status,"Exact candidate");
  assert.equal(calc(one,{...one,id:"B"}).rows[0].status,"Ambiguous");
  assert.equal(calc({...one,date:"2026-01-06"}).rows[0].status,"Date difference");
  stage.matches.push({index:0,line:"A",amount:"7.51",signature:"v1"});
  assert.equal(calc(one).books[0].remaining,"12.59");
  assert.equal(calc(one).rows[0].status,"Partial");
  assert.equal(calc().rows[0].status,"Recheck");
  for(const key of ["ANALYSIS","INTELLIGENCE","ALLOCATE","cash-bank","general-ledger","JOURNALS","QUEUE"])denied("BankReview.bank",key,{op:"view"});
  for(const [op,key] of [["approve","DECIDE"],["submit","PROPOSE"],["submit","JV"],["undo","REVERSE"]])denied("BankReview.bank",key,{op});
  for(const key of ["INTELLIGENCE","STATEMENTS","profit-loss","SUBLEDGER","missing-documents","PURCHASES","VIEW_DOC"])denied("Reports.download",key,{kind:"workpapers"});
  assert.equal(advisoryConfig("x","y",false),null);
  const p=insights({income:{current:"510",previous:"500",change:"10"},expenses:{current:"250",previous:"200",change:"50"},profit:{current:"260",previous:"300",change:"-40"},drivers:[{kind:"expenses",code:"CONFIDENTIAL",impact:"-50"}]});
  assert.equal(p.current,"50.98");assert.equal(p.points,"-9.02");
  assert.equal(insights({income:{current:"0",previous:"0",change:"0"},expenses:{change:"0"},profit:{change:"0"},drivers:[]}).current,null);
  (async()=>{
    let body;
    const mock=text=>async(_url,request)=>{
      body=JSON.parse(request.body);
      return {ok:true,json:async()=>({content:[{type:"text",text}]})}
    };
    assert.equal(await rankFocus(p,"fake",mock("costs")),"costs");
    assert.deepEqual(JSON.parse(body.messages[0].content),{directions:{income:"up",expenses:"up",profit:"down"},checks:["margin","costs"]});
    assert(!JSON.stringify(body).includes("CONFIDENTIAL"));
    assert.equal(await rankFocus(p,"fake",mock("post a journal")) ,null);
    assert.equal(await rankFocus(p,"fake",mock("income")),null);
    assert.equal(await rankFocus(p,"fake",async()=>{throw Error("offline")}),null);
    console.log("Bank review, working paper access, margin math and simulated ranking controls passed.");
  })().catch(err=>{console.error(err);process.exitCode=1});
}
