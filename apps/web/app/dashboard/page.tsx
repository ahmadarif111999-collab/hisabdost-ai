'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AppShell, useWorkspace } from '@/components/AppShell';
import { ClientRequired } from '@/components/ClientRequired';
import { Card } from '@/components/Card';
import { api, money } from '@/lib/api';

type Dashboard = {
  sales: number;
  purchases: number;
  expenses: number;
  profit: number;
  cash: number;
  bank: number;
  wallet: number;
  receivables: number;
  payables: number;
  missingDocs: number;
};

type InvoiceSummary = {
  status?: string;
};

type AiActionSummary = {
  status?: string;
};

type ReportRequestSummary = {
  status?: string;
};

type ReportRequestResponse = {
  requests?: ReportRequestSummary[];
};

type WorkflowCounts = {
  pendingInvoices: number;
  pendingAiActions: number;
  pendingReportRequests: number;
};

const pendingInvoiceStatuses = new Set(['DRAFT', 'SENT', 'OVERDUE']);

export default function DashboardPage() {
  const { businessId } = useWorkspace();
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [workflow, setWorkflow] = useState<WorkflowCounts>({
    pendingInvoices: 0,
    pendingAiActions: 0,
    pendingReportRequests: 0,
  });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  async function loadBusiness(id: string) {
    setError('');

    const [dashboardResult, invoicesResult, aiActionsResult, reportRequestsResult] =
      await Promise.allSettled([
        api<Dashboard>(`/accounting/businesses/${id}/dashboard`),
        api<InvoiceSummary[]>(`/invoices/businesses/${id}`),
        api<AiActionSummary[]>(`/ai/businesses/${id}/actions`),
        api<ReportRequestResponse>(
          `/accounting/businesses/${id}/reporting/export-requests`,
        ),
      ]);

    if (dashboardResult.status === 'rejected') {
      throw dashboardResult.reason;
    }

    setDashboard(dashboardResult.value);

    const invoices = invoicesResult.status === 'fulfilled' ? invoicesResult.value : [];
    const aiActions = aiActionsResult.status === 'fulfilled' ? aiActionsResult.value : [];
    const reportRequests =
      reportRequestsResult.status === 'fulfilled'
        ? reportRequestsResult.value.requests || []
        : [];

    setWorkflow({
      pendingInvoices: invoices.filter((invoice) =>
        pendingInvoiceStatuses.has(String(invoice.status || '').toUpperCase()),
      ).length,
      pendingAiActions: aiActions.filter(
        (action) => String(action.status || '').toLowerCase() === 'pending',
      ).length,
      pendingReportRequests: reportRequests.filter(
        (request) => String(request.status || '').toLowerCase() === 'pending',
      ).length,
    });
  }

  useEffect(() => {
    let active = true;
    async function load() {
      if (!businessId) { setLoading(false); return; }
      setLoading(true);
      try {
        await loadBusiness(businessId);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load dashboard');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [businessId]);

  return (
    <AppShell>
      <ClientRequired>
        <div className="mx-auto max-w-7xl space-y-6 px-4 py-8">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
            <div>
              <h1 className="text-3xl font-bold">Client Dashboard</h1>
              <p className="text-slate-600">
                Sales, purchases, cash, receivables, payables, documents, and pending work.
              </p>
            </div>

          </div>

          {error && <Card className="bg-red-50 text-red-700">{error}</Card>}

          {loading && (
            <Card>
              <p className="text-sm text-slate-600">Loading client dashboard...</p>
            </Card>
          )}

          {dashboard && !loading && (
            <>
              <div className="grid gap-4 md:grid-cols-5">
                <Metric label="This month sales" value={money(dashboard.sales)} />
                <Metric label="Purchases" value={money(dashboard.purchases)} />
                <Metric label="Expenses" value={money(dashboard.expenses)} />
                <Metric
                  label="Estimated profit"
                  value={money(dashboard.profit)}
                  highlight
                />
                <Metric
                  label="Missing receipts"
                  value={String(dashboard.missingDocs)}
                  href="/documents?missing=true"
                />
              </div>

              <div className="grid gap-4 md:grid-cols-5">
                <Metric label="Cash" value={money(dashboard.cash)} />
                <Metric label="Bank" value={money(dashboard.bank)} />
                <Metric label="Wallet" value={money(dashboard.wallet)} />
                <Metric label="Receivables" value={money(dashboard.receivables)} />
                <Metric label="Payables" value={money(Math.abs(dashboard.payables))} />
              </div>

              <div className="grid gap-4 md:grid-cols-3">
                <Metric
                  label="Pending invoices"
                  value={String(workflow.pendingInvoices)}
                  detail="Draft, sent, or overdue"
                  href="/invoices?status=pending"
                />
                <Metric
                  label="AI approvals"
                  value={String(workflow.pendingAiActions)}
                  detail="Suggestions waiting for review"
                  href="/approvals?status=pending"
                />
                <Metric
                  label="Report requests"
                  value={String(workflow.pendingReportRequests)}
                  detail="Exports waiting for approval"
                  href="/report-requests?status=pending"
                />
              </div>

              <div className="grid gap-3 md:grid-cols-6">
                <Link
                  href="/transactions"
                  className="rounded-3xl bg-brand-600 p-5 text-center font-semibold text-white"
                >
                  Add Sale
                </Link>
                <Link
                  href="/transactions"
                  className="rounded-3xl bg-white p-5 text-center font-semibold shadow-sm"
                >
                  Add Purchase
                </Link>
                <Link
                  href="/transactions"
                  className="rounded-3xl bg-white p-5 text-center font-semibold shadow-sm"
                >
                  Add Expense
                </Link>
                <Link
                  href="/documents"
                  className="rounded-3xl bg-white p-5 text-center font-semibold shadow-sm"
                >
                  Upload Receipt
                </Link>
                <Link
                  href="/chat"
                  className="rounded-3xl bg-white p-5 text-center font-semibold shadow-sm"
                >
                  Ask AI
                </Link>
                <Link
                  href="/reports"
                  className="rounded-3xl bg-white p-5 text-center font-semibold shadow-sm"
                >
                  Reports
                </Link>
              </div>
            </>
          )}
        </div>
      </ClientRequired>
    </AppShell>
  );
}

function Metric({
  label,
  value,
  detail,
  highlight,
  href,
}: {
  label: string;
  value: string;
  detail?: string;
  highlight?: boolean;
  href?: string;
}) {
  const content = (
    <Card
      className={`${highlight ? 'border-brand-100 bg-brand-50' : ''} ${
        href
          ? 'h-full transition group-hover:-translate-y-0.5 group-hover:border-emerald-300 group-hover:shadow-md'
          : 'h-full'
      }`}
    >
      <p className="text-sm text-slate-500">{label}</p>
      <p className="mt-2 text-2xl font-bold">{value}</p>
      {detail && <p className="mt-1 text-xs text-slate-500">{detail}</p>}
      {href && (
        <p className="mt-3 text-xs font-semibold text-emerald-700">Open filtered view →</p>
      )}
    </Card>
  );

  if (!href) {
    return content;
  }

  return (
    <Link href={href} className="group block h-full" aria-label={`Open ${label}`}>
      {content}
    </Link>
  );
}
