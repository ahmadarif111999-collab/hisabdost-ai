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
