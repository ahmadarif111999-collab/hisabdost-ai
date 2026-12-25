import { ForbiddenException } from '@nestjs/common';
import type { ReportPermission } from '@prisma/client';

// Report builder, individual reports, statement packs and their download routes
// all share the same company viewing policy. Keep transaction screens separate.
const accountingReports = new Set([
  'Accounting.profitLoss', 'Accounting.balanceSheet', 'Accounting.trialBalance',
  'Accounting.ledger', 'Accounting.salesReport', 'Accounting.purchasesReport',
  'Accounting.expensesReport', 'Accounting.receivables', 'Accounting.payables',
  'Accounting.missingDocuments', 'Accounting.cashBank', 'Accounting.taxSummary',
  'Accounting.accountUsage', 'Accounting.monthlyClosing', 'AccountingViews.ledger',
  'Accounting.previewReport', 'Accounting.exportReport', 'Accounting.requestReportExport',
  'AccountingReporting.preview', 'AccountingReporting.export', 'AccountingReporting.requestExport',
  'FinancialStatements.preview', 'XlsxExport.exportReport', 'XlsxExport.exportFinancialStatements',
  'XlsxExport.exportApprovedRequest', 'ExpensePurchaseRegisters.exportExpenses',
  'ExpensePurchaseRegisters.exportPurchases',
]);

export function isCompanyReport(handler: string) {
  return accountingReports.has(handler);
}

export type ViewPolicy = Pick<ReportPermission, 'allowClientOwnerViewReports' |
  'allowClientManagerViewReports' | 'allowClientStaffViewReports'>;

export function assertCompanyReportView(role: string, policy: ViewPolicy | null) {
  // Existing companies without a policy retain their role and per-action controls.
  if (!policy) return;
  const allowed = role === 'CLIENT_OWNER' ? policy.allowClientOwnerViewReports
    : role === 'CLIENT_MANAGER' ? policy.allowClientManagerViewReports
    : role === 'CLIENT_STAFF' ? policy.allowClientStaffViewReports
    : false;
  if (!allowed) throw new ForbiddenException('Company policy does not allow you to view this report.');
}
