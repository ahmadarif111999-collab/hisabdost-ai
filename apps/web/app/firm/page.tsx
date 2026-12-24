'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { Button, Card, Input } from '@/components/Card';
import { api, setBusinessId } from '@/lib/api';

type Client = {
  id: string;
  name: string;
  city?: string;
  businessType?: string;
  nextDeadline?: {
    title: string;
    dueDate: string;
  } | null;
};

type Member = {
  id: string;
  role: string;
  user: {
    name: string;
    email: string;
  };
};

type Dashboard = {
  firm: {
    name: string;
    planName: string;
    clientSlotLimit: number;
    firmUserLimit: number;
  };
  clientSlotsUsed: number;
  clientSlotLimit: number;
  clients: Client[];
  members: Member[];
  pendingAiActions: number;
  pendingAccountHeadRequests?: number;
  pendingReportRequests?: number;
  missingDocuments: number;
  clientPendingInvoices: number;
};

export default function FirmPage() {
  const router = useRouter();
  const [data, setData] = useState<Dashboard | null>(null);
  const [clientSearch, setClientSearch] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [invitingMember, setInvitingMember] = useState(false);
  const [archivingClientId, setArchivingClientId] = useState<string | null>(null);

  async function load() {
    setError('');

    try {
      const dashboard = await api<Dashboard>('/firm/dashboard');
      setData(dashboard);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load firm dashboard');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function inviteFirmMember(event: FormEvent) {
    event.preventDefault();

    if (invitingMember) {
      return;
    }

    setMessage('');
    setError('');
    setInvitingMember(true);

    try {
      await api('/firm/members/invite', {
        method: 'POST',
        body: JSON.stringify({
          email: memberEmail.trim(),
          role: 'FIRM_PARTNER',
        }),
      });

      setMemberEmail('');
      setMessage('Firm member access granted.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not invite firm member');
    } finally {
      setInvitingMember(false);
    }
  }

  async function archiveClient(client: Client) {
    if (archivingClientId) {
      return;
    }

    const confirmed = window.confirm(
      `Archive ${client.name}? This will remove it from the active client list, but its accounting records will stay safely stored.`,
    );

    if (!confirmed) {
      return;
    }

    setMessage('');
    setError('');
    setArchivingClientId(client.id);

    try {
      await api(`/firm/clients/${client.id}/archive`, {
        method: 'PATCH',
      });

      if (localStorage.getItem('pakbooks_business_id') === client.id) {
        localStorage.removeItem('pakbooks_business_id');
        window.dispatchEvent(new Event('pakbooks-business-changed'));
      }

      window.dispatchEvent(new Event('pakbooks-business-list-changed'));
      setMessage(`${client.name} has been archived.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not archive client');
    } finally {
      setArchivingClientId(null);
    }
  }

  function openClient(client: Client) {
    performance.mark('hd-open-client');
    setBusinessId(client.id);
    router.push('/dashboard');
  }

  if (loading) {
    return (
      <AppShell>
        <div className="mx-auto max-w-7xl px-4 py-10">
          <Card>
            <p className="text-sm text-slate-600">Loading firm workspace...</p>
          </Card>
        </div>
      </AppShell>
    );
  }

  const clientLimitReached = data
    ? data.clientSlotsUsed >= data.clientSlotLimit
    : false;
  const visibleClients = (data?.clients || []).filter(client => `${client.name} ${client.city || ''} ${client.businessType || ''}`.toLowerCase().includes(clientSearch.trim().toLowerCase()));

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-8">
        <div className="flex flex-col justify-between gap-4 hd-page-heading md:flex-row md:items-center">
          <div>
            <p className="text-sm font-semibold uppercase tracking-wide hd-eyebrow">
              Firm command center
            </p>
            <h1 className="mt-2 text-2xl font-bold">
              {data?.firm.name || 'ProBiz Consultants'}
            </h1>
            <p className="mt-2 max-w-3xl text-sm text-slate-600">
              Manage client companies, partner access, missing documents, approvals, and
              monthly accounting workflows from one shared firm workspace.
            </p>
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
            <p className="text-xs uppercase tracking-wide text-slate-600">Current plan</p>
            <p className="mt-1 text-lg font-semibold">
              {data?.firm.planName || 'Partner Beta'}
            </p>
          </div>
        </div>

        {error && (
          <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        {message && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
            {message}
          </div>
        )}

        {data && (
          <>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-6">
              <Metric
                label="Client slots"
                value={`${data.clientSlotsUsed}/${data.clientSlotLimit}`}
                detail="Active client companies"
                href="#active-clients"
              />
              <Metric
                label="Firm users"
                value={`${data.members.length}/${data.firm.firmUserLimit}`}
                detail="Partners connected"
                href="#firm-users"
              />
              <Metric
                label="AI approvals"
                value={String(data.pendingAiActions || 0)}
                detail="Pending accountant review"
                href="/approvals?status=pending"
              />
              <Metric
                label="Missing docs"
                value={String(data.missingDocuments || 0)}
                detail="Expenses without receipts"
                href="/documents?missing=true&scope=firm"
              />
              <Metric
                label="Client-issued invoices"
                value={data.clientPendingInvoices == null ? 'Unavailable' : String(data.clientPendingInvoices)}
                detail="Draft, sent or overdue; not firm fees"
              />
              <Metric
                label="Report requests"
                value={String(data.pendingReportRequests || 0)}
                detail="Waiting for firm decision"
                href="/report-requests?status=pending"
              />
            </div>

            <Card className="border-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">Firm billing</p><h2 className="mt-1 text-lg font-semibold">Professional fee receivables</h2><p className="text-sm text-slate-500">Track firm fees, overdue invoices and receipts separately from client sales.</p></div><Link href="/firm/billing" className="rounded-md bg-emerald-700 px-4 py-2 text-sm font-medium text-white">Open firm billing</Link></div>
            </Card>
            <div id="active-clients" className="grid grid-cols-1 scroll-mt-36 gap-6">
              <Card>
                <div className="flex flex-col justify-between gap-3 md:flex-row md:items-center">
                  <div>
                    <h2 className="text-xl font-bold text-slate-900">Client companies</h2>
                    <p className="text-sm text-slate-500">
                      Manage active companies and open their independent accounting workspaces.
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-semibold text-slate-600">{data.clients.length} active</span>
                    {clientLimitReached ? <span className="text-sm text-slate-500">Client limit reached</span> : <Link href="/onboarding" className="rounded-md bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700">+ Add Client</Link>}
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><Input placeholder="Search company, city or industry" aria-label="Search active clients" value={clientSearch} onChange={e=>setClientSearch(e.target.value)} /><span className="text-sm text-slate-500">{visibleClients.length} of {data.clients.length} companies</span></div>
                <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200 focus-visible:outline-emerald-700" role="region" aria-label="Active companies" tabIndex={0}>
                  <table className="w-full min-w-[36rem] text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="px-4 py-3">Client</th>
                        <th className="px-4 py-3">Type</th>
                        <th className="px-4 py-3">Next action</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {visibleClients.map((client) => (
                        <tr key={client.id} className="bg-white">
                          <td className="px-4 py-3">
                            <p className="font-semibold text-slate-900">{client.name}</p>
                            <p className="text-xs text-slate-500">
                              {client.city || 'City not set'}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-slate-600">
                            {client.businessType || '-'}
                          </td>
                          <td className="px-4 py-3 text-slate-600">
                            {client.nextDeadline
                              ? `${client.nextDeadline.title} (${new Date(
                                  client.nextDeadline.dueDate,
                                ).toLocaleDateString('en-PK')})`
                              : 'Monthly close'}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => openClient(client)}
                                className="rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700"
                              >
                                Open
                              </button>
                              <button
                                type="button"
                                onClick={() => archiveClient(client)}
                                disabled={archivingClientId === client.id}
                                className="rounded-xl border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                {archivingClientId === client.id ? 'Archiving...' : 'Archive'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}

                      {!visibleClients.length && (
                        <tr>
                          <td
                            colSpan={4}
                            className="px-4 py-8 text-center text-sm text-slate-500"
                          >
                            {data.clients.length ? 'No matching companies.' : 'No clients yet. Use Add Client to configure a new company.'}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </Card>


            </div>

            <div id="firm-users" className="scroll-mt-36"><Card>
              <div className="flex flex-col justify-between gap-4 md:flex-row md:items-start">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">Firm users</h2>
                  <p className="text-sm text-slate-500">
                    Connected partners inside this shared firm workspace.
                  </p>
                </div>

                <form onSubmit={inviteFirmMember} className="flex w-full flex-col items-start gap-2 sm:flex-row sm:items-stretch md:w-auto">
                  <Input
                    type="email"
                    aria-label="Partner email"
                    className="min-w-0"
                    placeholder="partner@email.com"
                    value={memberEmail}
                    onChange={(event) => setMemberEmail(event.target.value)}
                    required
                    disabled={invitingMember}
                  />
                  <Button
                    type="submit"
                    disabled={invitingMember}
                    className="disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {invitingMember ? 'Inviting...' : 'Invite'}
                  </Button>
                </form>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                {data.members.map((member) => (
                  <div key={member.id} className="min-w-0 [overflow-wrap:anywhere] rounded-2xl border border-slate-200 p-4">
                    <p className="font-semibold text-slate-900">{member.user.name}</p>
                    <p className="text-sm text-slate-500">{member.user.email}</p>
                    <p className="mt-2 text-xs font-semibold uppercase tracking-wide text-emerald-700">
                      {member.role.replaceAll('_', ' ')}
                    </p>
                  </div>
                ))}
              </div>
            </Card></div>

            <div className="flex justify-end">
              <Link
                href="/dashboard"
                className="rounded-2xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Go to selected client dashboard
              </Link>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}

function Metric({
  label,
  value,
  detail,
  href,
}: {
  label: string;
  value: string;
  detail: string;
  href?: string;
}) {
  const content = (
    <Card
      className={
        href
          ? 'h-full border-slate-200 transition group-hover:-translate-y-0.5 group-hover:border-emerald-300 group-hover:shadow-md'
          : 'h-full'
      }
    >
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-2 text-3xl font-bold text-slate-900">{value}</p>
      <p className="mt-1 text-sm text-slate-500">{detail}</p>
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
