import { ForbiddenException } from "@nestjs/common";

// These controls can narrow the normal role checks. Explicit grants are
// accepted only by the associated service and never bypass a posting rule.
const controls: Record<string, string> = {};
const actions = new Map<string, string[]>();
function limit(area: string, key: string, label: string, handlers = "") {
  const code = "LIMIT_" + key;
  controls[code] = area + " · " + label;
  for (const handler of handlers.split(" ").filter(Boolean))
    actions.set(handler, [...(actions.get(handler) || []), code]);
}
const firm = "Firm";
limit(firm, "DIRECTORY", "Open client directory", "Firm.clients Firm.profile");
limit(
  firm,
  "ONBOARD",
  "Create companies",
  "Firm.createClient Businesses.create",
);
limit(firm, "ARCHIVE", "Archive companies", "Firm.archiveClient");
limit(firm, "BILLING", "Record fees and receipts", "Billing.record");
limit(firm, "FEES", "View firm billing", "Billing.register Billing.record");
limit(
  firm,
  "TEMPLATES",
  "Maintain templates",
  "CostCentreLibrary.save Firm.createAccountTemplate",
);
limit(
  firm,
  "HEAD_APPROVE",
  "Decide account requests",
  "Firm.approveAccountHeadRequest Firm.rejectAccountHeadRequest",
);
limit(
  "Books",
  "CHART",
  "Add or import accounts",
  "Accounting.createAccount Firm.importDefaultAccounts Ai.approveAction",
);
limit(
  "Books",
  "CALENDAR",
  "Change fiscal dates",
  "Periods.trimConflict Periods.updateFiscalCalendar Periods.createHistoricalYear",
);
limit(
  "Books",
  "OPEN",
  "Save and repair openings",
  "Periods.saveOpeningBalances Periods.repairOpeningBalances",
);
limit(
  "Books",
  "CLOSE",
  "Close periods",
  "Periods.yearEndClosePeriod Periods.finalClosePeriod",
);
limit("Books", "REOPEN", "Reopen periods", "Periods.reopenPeriod");
limit("Books", "STOCK", "Adjust closing stock", "Accounting.stock");
for (const name of ["Customer", "Vendor", "Centre"]) {
  for (const action of ["Create", "Edit", "Deactivate"])
    limit(
      "Directories",
      name + "_" + action,
      action + " " + name.toLowerCase() + "s",
    );
}
limit("Directories", "Centre_Import", "Import centres", "CostCentres.import");
limit(
  "Transactions",
  "SALE",
  "Post sales and invoices",
  "Accounting.createSale Invoices.create",
);
limit("Transactions", "BUY", "Post purchases", "Accounting.createPurchase");
limit(
  "Transactions",
  "EXPENSE",
  "Post expenses",
  "Accounting.createExpense Documents.approveAsExpense",
);
limit(
  "Transactions",
  "RECEIPT",
  "Record direct receipts",
  "Accounting.receivePayment",
);
limit(
  "Transactions",
  "PAY",
  "Record direct payments",
  "Accounting.paySupplier",
);
limit(
  "Transactions",
  "JV",
  "Post journal vouchers",
  "Accounting.createJournalEntry Ai.review Ai.approveAction",
);
for (const type of ["BPV", "BRV", "CPV", "CRV", "CV"])
  limit("Transactions", type, "Post " + type);
limit(
  "Transactions",
  "ORDERS",
  "Prepare orders",
  "CommercialOrders.save CommercialOrders.revise",
);
limit("Transactions", "AUTHORIZE_ORDER", "Approve or reject orders");
limit("Transactions", "CONVERT", "Convert orders");
limit(
  "Transactions",
  "RETURNS",
  "Post returns and credit notes",
  "CommercialNotes.post",
);
limit("Transactions", "ALLOCATE", "Allocate balances");
limit("Transactions", "REVERSE", "Reverse allocations");
limit(
  "Transactions",
  "INVOICES",
  "Open invoice register and details",
  "Invoices.list Invoices.detail",
);
limit(
  "Transactions",
  "PURCHASES",
  "Open expense and purchase registers",
  "ExpensePurchaseRegisters.listExpenses ExpensePurchaseRegisters.listPurchases CommercialPurchases.recent CommercialPurchases.detail",
);
limit(
  "Transactions",
  "JOURNALS",
  "Open journal register and details",
  "AccountingViews.journalEntries AccountingViews.journalEntryDetail",
);
limit(
  "Evidence",
  "VIEW_DOC",
  "Open document vault and evidence",
  "Documents.list Evidence.list Documents.getOcr Evidence.download",
);
limit(
  "Evidence",
  "UPLOAD",
  "Upload attachments",
  "Documents.upload Documents.attachToExpense",
);
limit(
  "Evidence",
  "LINK",
  "Link existing files",
  "Documents.linkExistingDocumentToExpense Evidence.link",
);
limit("Evidence", "DOWNLOAD", "Download files", "Evidence.download");
limit(
  "Evidence",
  "OCR",
  "Process or edit OCR",
  "Documents.processOcr Documents.saveManualFields",
);
limit(
  "Evidence",
  "RESOLVE",
  "Resolve without evidence",
  "Documents.resolveWithoutDocument",
);
limit(
  "Review",
  "PROPOSE",
  "Use assisted preparation",
  "Ai.parse Ai.review Ai.suggestAccountHead",
);
limit(
  "Review",
  "DECIDE",
  "Approve or reject suggestions",
  "Ai.approveAction Ai.reject",
);
limit("Review", "QUEUE", "Open proposal queue", "Ai.actions");
limit(
  "Review",
  "COMPLIANCE",
  "Schedule reminders",
  "Compliance.create Compliance.schedule",
);
limit("Review", "DEADLINES", "View compliance calendar", "Compliance.list");
limit(
  "Reports",
  "EXPORT",
  "Export and download reports",
  "AccountingReporting.export Accounting.exportReport Reports.download XlsxExport.exportReport XlsxExport.exportFinancialStatements XlsxExport.exportApprovedRequest ExpensePurchaseRegisters.exportExpenses ExpensePurchaseRegisters.exportPurchases",
);
limit(
  "Reports",
  "REQUEST",
  "Request export",
  "AccountingReporting.requestExport Accounting.requestReportExport Reports.request",
);
limit(
  "Reports",
  "DECIDE_EXPORT",
  "Approve or reject exports",
  "AccountingReporting.decideExportRequest ReferenceWorkflow.decideExportRequest",
);
limit(
  "Reports",
  "STATEMENTS",
  "Open financial statements",
  "FinancialStatements.preview XlsxExport.exportFinancialStatements",
);
limit(
  "Reports",
  "ANALYSIS",
  "Open management analysis",
  "Reports.view Reports.download Reports.request",
);
limit("Reports", "INTELLIGENCE", "Open Financial Intelligence", "Intelligence.review Intelligence.evidence Intelligence.provider Intelligence.configure Intelligence.guide");
limit("Reports", "COPY", "Create document copies", "Copies.create");
limit("Reports", "AGED", "Open receivables and payables analysis");
limit("Reports", "CENTRE", "Open cost centre analysis");
limit("Reports", "COMPARE", "Open comparative statements");
limit(
  "Reports",
  "SUBLEDGER",
  "Open party subledgers",
  "PartySubledgers.summary PartySubledgers.detail Accounting.receivables Accounting.payables",
);
const reports: Record<string, string> = {
  "profit-loss": "profitLoss",
  "balance-sheet": "balanceSheet",
  "trial-balance": "trialBalance",
  "general-ledger": "ledger",
  sales: "salesReport",
  purchases: "purchasesReport",
  expenses: "expensesReport",
  "cash-bank": "cashBank",
  "tax-summary": "taxSummary",
  "missing-documents": "missingDocuments",
};
for (const [key, method] of Object.entries(reports))
  limit(
    "Reports",
    key,
    "Open " + key.replace(/-/g, " "),
    "Accounting." +
      method +
      (key === "general-ledger" ? " AccountingViews.ledger" : ""),
  );
limit("Imports", "HISTORY", "View submissions", "Import.list");
for (const kind of ["OPENING", "TRIAL", "JV", "BPV", "BRV", "CPV", "CRV", "CV"])
  limit("Imports", "FILE_" + kind, "Preview or submit " + kind);
for (const action of ["submit", "approve", "commit"])
  limit(
    "Imports",
    "BATCH_" + action,
    action === "commit"
      ? "Post approved batches"
      : action === "approve"
        ? "Approve or reject batches"
        : "Submit for review",
  );
export const grants: Record<string, string> = {
  SALE: "Post sales invoices",
  BUY: "Post supplier purchases",
  EXPENSE: "Post expense vouchers",
  JV: "Post journal vouchers",
  BPV: "Post bank payments",
  BRV: "Post bank receipts",
  CPV: "Post cash payments",
  CRV: "Post cash receipts",
  CV: "Post contra vouchers",
  MATCH_INVOICES: "Match payments and receipts to invoices",
  BANK_MATCH: "Review bank statements and match posted entries",
};
export const restrictions = controls;
export function limitsFor(role: string) {
  if (role === "FIRM_PARTNER") return [];
  return Object.keys(controls).filter(
    (key) =>
      role.startsWith("FIRM_") ||
      !["Firm", "Imports"].includes(controls[key].split(" · ")[0]),
  );
}
type Member = { role: string; extraAccess: string[] } | null | undefined;
export function assignedGrant(m: Member, kind: string) {
  return (
    !!m &&
    ["CLIENT_STAFF", "CLIENT_ASSIGNED"].includes(m.role) &&
    Object.hasOwn(grants, kind) &&
    Array.isArray(m.extraAccess) &&
    m.extraAccess.includes(kind)
  );
}
export function enforceAction(handler: string, req: any, rights: string[]) {
  if (!rights.some((s) => s.startsWith("LIMIT_"))) return;
  const body = req.body || {},
    params = req.params || {},
    codes = [...(actions.get(handler) || [])];
  const add = (k: string) => codes.push("LIMIT_" + k);
  if (["Intelligence.provider","Intelligence.configure","Intelligence.guide"].includes(handler)) add("ANALYSIS");
  if (handler === "Intelligence.review" && body.topic === "liquidity") add("cash-bank");
  if (handler === "BankReview.bank") {
    ["INTELLIGENCE","ANALYSIS","ALLOCATE","general-ledger","cash-bank","JOURNALS","QUEUE"].forEach(add);
    if(body.op==="submit") ["PROPOSE","JV"].forEach(add);
    if(body.op==="undo") add("REVERSE");
    if(body.op==="approve"||body.op==="reject") ["DECIDE","JV"].forEach(add);
  }
  if (["Reports.view","Reports.request","Reports.download"].includes(handler) && body.kind==="workpapers") {
    ["INTELLIGENCE","ANALYSIS","COMPARE","STATEMENTS","profit-loss","general-ledger","VIEW_DOC","missing-documents","JOURNALS","PURCHASES","AGED","SUBLEDGER","INVOICES"].forEach(add);
  }
  if (handler === "Intelligence.review" || handler === "Intelligence.evidence") {
    add("ANALYSIS");
    if (handler === "Intelligence.review" && body.topic === "controls") {
      ["AGED", "SUBLEDGER", "general-ledger", "INVOICES", "PURCHASES"].forEach(add);
    } else if (handler === "Intelligence.review" && body.topic === "close") {
      ["JOURNALS", "PURCHASES", "missing-documents", "VIEW_DOC", "general-ledger"].forEach(add);
    } else {
      ["profit-loss", "STATEMENTS", "COMPARE", "general-ledger"].forEach(add);
      if (handler === "Intelligence.evidence") add("JOURNALS");
    }
  }
  if (
    handler === "PartyMasters.create" ||
    handler === "PartyMasters.update" ||
    handler === "CostCentres.create" ||
    handler === "CostCentres.update"
  ) {
    const type = handler.startsWith("Cost")
      ? "Centre"
      : params.kind === "customer"
        ? "Customer"
        : "Vendor";
    add(
      type +
        "_" +
        (handler.endsWith("create")
          ? "Create"
          : body.isActive === false
            ? "Deactivate"
            : "Edit"),
    );
    if (body.isActive === false) add(type + "_Edit");
  }
  if (handler === "Accounting.treasuryVoucher") add(body.voucherType);
  if (handler === "CommercialPurchases.create")
    add(body.kind === "purchase" ? "BUY" : "EXPENSE");
  if (handler === "CommercialOrders.decide") {
    if (body.action === "convert") {
      add("CONVERT");
      add("SALE");
      add("BUY");
      add("EXPENSE");
    } else add(body.action === "submit" ? "ORDERS" : "AUTHORIZE_ORDER");
  }
  if (handler === "PartySubledgers.change") {
    add("SUBLEDGER");
    add(
      body.action === "reverse"
        ? "REVERSE"
        : body.action === "allocate"
          ? "ALLOCATE"
          : "OPEN",
    );
  }
  if (handler === "Import.run") {
    if (["preview", "submit"].includes(body.action)) {
      add("FILE_" + body.kind);
      if (body.kind === "TRIAL") add("trial-balance");
      else add(body.kind === "OPENING" ? "OPEN" : body.kind);
    }
    if (body.action !== "preview")
      add("BATCH_" + (body.action === "reject" ? "approve" : body.action));
  }
  if (
    [
      "AccountingReporting.preview",
      "AccountingReporting.export",
      "AccountingReporting.requestExport",
      "Accounting.previewReport",
      "Accounting.exportReport",
      "Accounting.requestReportExport",
      "XlsxExport.exportReport",
    ].includes(handler)
  )
    add(
      (typeof body.reportType === "string" && body.reportType) || "profit-loss",
    );
  if (
    handler === "Reports.view" ||
    handler === "Reports.request" ||
    handler === "Reports.download"
  ) {
    const kind = String(body.kind || "");
    add(
      /receivables|payables/.test(kind)
        ? "AGED"
        : /ledger/.test(kind)
          ? "general-ledger"
          : /centre/.test(kind)
            ? "CENTRE"
            : "COMPARE",
    );
  }
  if (
    handler === "XlsxExport.exportApprovedRequest" &&
    Object.keys(reports).some((k) => rights.includes("LIMIT_" + k))
  )
    throw new ForbiddenException("Review assigned report limits.");
  if (codes.some((c) => rights.includes(c)))
    throw new ForbiddenException(
      "Your assigned permissions exclude this action.",
    );
}
