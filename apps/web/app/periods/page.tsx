'use client';

import {StockCount} from '@/components/StockCount';
import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { AppShell, useWorkspace } from '@/components/AppShell';
import { ClientRequired } from '@/components/ClientRequired';
import { Button, Card, Input, Select } from '@/components/Card';
import { api, getBusinessId } from '@/lib/api';

type Period = {
  id: string;
  label: string;
  startDateDisplay: string;
  endDateDisplay: string;
  status: 'OPEN' | 'AUTO_CLOSED' | 'REOPENED' | 'FINAL_CLOSED';
  autoClosedAtDisplay?: string | null;
  reopenedAtDisplay?: string | null;
  reopenReason?: string | null;
  finalizedAtDisplay?: string | null;
  openingBalancesCount?: number;
};

type ConflictPeriod = Period & { startDate: string; endDate: string; journalCount: number; proposedEnd: string | null };
type CalendarConflicts = { businessName: string; canCorrect: boolean; conflicts: Array<{ firstId: string; secondId: string }>; periods: ConflictPeriod[] };

type OpeningSummary = {
  count: number;
  totalDebit: number;
  totalCredit: number;
  difference: number;
  rows: Array<{
    id: string;
    code: string;
    account: string;
    type: string;
    debit: number;
    credit: number;
  }>;
};

type Dashboard = {
  business: {
    id: string;
    name: string;
    entityType: string;
    fiscalYearStartMonth: number;
    fiscalYearStartDay: number;
  };
  currentPeriod: Period;
  periods: Period[];
  openingSummary: OpeningSummary;
  permissions: {
    canReopenPreviousPeriod: boolean;
    canFinalClosePeriod: boolean;
    canYearEndClose?: boolean;
  };
};

const months = [
  ['1', 'January'],
  ['2', 'February'],
  ['3', 'March'],
  ['4', 'April'],
  ['5', 'May'],
  ['6', 'June'],
  ['7', 'July'],
  ['8', 'August'],
  ['9', 'September'],
  ['10', 'October'],
  ['11', 'November'],
  ['12', 'December'],
];

function money(value: number) {
  return Number(value || 0).toLocaleString('en-PK', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
}

export default function PeriodsPage() {
  const { firmAccess } = useWorkspace();
  const [data, setData] = useState<Dashboard | null>(null);
  const [conflicts, setConflicts] = useState<CalendarConflicts | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const [month, setMonth] = useState('7');
  const [day, setDay] = useState('1');
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingCalendar, setSavingCalendar] = useState(false);
  const [repairingPeriodId, setRepairingPeriodId] = useState<string | null>(null);
  const [workingPeriodId, setWorkingPeriodId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function load() {
    const businessId = getBusinessId();

    if (!businessId) return;

    setError('');

    try {
      const review = await api<CalendarConflicts>(`/periods/businesses/${businessId}/calendar-conflicts`);
      if (getBusinessId() !== businessId) return;
      setConflicts(review);
      if (review.conflicts.length) { setData(null); return; }
      const dashboard = await api<Dashboard>(`/periods/businesses/${businessId}/dashboard`);
      if (getBusinessId() !== businessId) return;
      setData(dashboard);
      setMonth(String(dashboard.business.fiscalYearStartMonth || 7));
      setDay(String(dashboard.business.fiscalYearStartDay || 1));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load periods');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function trimConflict(period: ConflictPeriod) {
    const businessId = getBusinessId();
    if (!businessId || !period.proposedEnd || correcting) return;
    const reason = window.prompt(`Correct ${period.label} end date from ${period.endDate.slice(0,10).split('-').reverse().join('/')} to ${period.proposedEnd.slice(0,10).split('-').reverse().join('/')}? This creates a transition period. Enter an accounting reason to confirm.`);
    if (!reason?.trim() || getBusinessId() !== businessId) return;
    setCorrecting(true); setError(''); setMessage('');
    try {
      const result = await api<{ message: string }>(`/periods/businesses/${businessId}/periods/${period.id}/trim-conflict`, { method: 'PATCH', body: JSON.stringify({ expectedEnd: period.endDate, proposedEnd: period.proposedEnd, reason }) });
      if (getBusinessId() === businessId) { setMessage(result.message); await load(); }
    } catch (err) { if (getBusinessId() === businessId) setError(err instanceof Error ? err.message : 'Correction rejected'); }
    finally { setCorrecting(false); }
  }

  async function saveCalendar(e: FormEvent) {
    e.preventDefault();

    if (savingCalendar) return;

    const businessId = getBusinessId();

    if (!businessId) return;

    setMessage('');
    setError('');
    setSavingCalendar(true);

    try {
      await api(`/periods/businesses/${businessId}/fiscal-calendar`, {
        method: 'PATCH',
        body: JSON.stringify({
          fiscalYearStartMonth: Number(month),
          fiscalYearStartDay: Number(day),
          reason: reason || 'Fiscal calendar updated.',
        }),
      });

      setReason('');
      setMessage('Fiscal calendar updated.');
      window.dispatchEvent(new Event('pakbooks-business-list-changed'));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update fiscal calendar');
    } finally {
      setSavingCalendar(false);
    }
  }

  const [historicalYear, setHistoricalYear] = useState(String(new Date().getFullYear() - 1));
  const [creatingHistorical, setCreatingHistorical] = useState(false);
  async function createHistorical(e: FormEvent) {
    e.preventDefault();
    const businessId = getBusinessId();
    if (!businessId || creatingHistorical) return;
    setCreatingHistorical(true); setError(''); setMessage('');
    try {
      const result = await api<{ message: string }>(`/periods/businesses/${businessId}/historical-year`, { method: 'POST', body: JSON.stringify({ year: Number(historicalYear) }) });
      setMessage(result.message);
      await load();
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not create historical period'); }
    finally { setCreatingHistorical(false); }
  }

  async function repairOpeningBalances(period: Period) {
    if (repairingPeriodId) return;

    const businessId = getBusinessId();

    if (!businessId) return;

    setMessage('');
    setError('');
    setRepairingPeriodId(period.id);

    try {
      await api(`/periods/businesses/${businessId}/periods/${period.id}/repair-opening-balances`, {
        method: 'POST',
      });

      setMessage(`Opening balances repaired for ${period.label}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not repair opening balances');
    } finally {
      setRepairingPeriodId(null);
    }
  }

  async function yearEndClose(period: Period) {
    if (workingPeriodId) return;

    const businessId = getBusinessId();

    if (!businessId) return;

    const closeReason = window.prompt(
      `Run year-end close for ${period.label}? This will close income and expense accounts into equity/capital and repair next-period opening balances. Reason optional:`,
      'Year-end close from Periods page.',
    );

    if (closeReason === null) return;

    setMessage('');
    setError('');
    setWorkingPeriodId(period.id);

    try {
      await api(`/periods/businesses/${businessId}/periods/${period.id}/year-end-close`, {
        method: 'POST',
        body: JSON.stringify({
          reason: closeReason || 'Year-end close from Periods page.',
        }),
      });

      setMessage(`${period.label} year-end close completed.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not run year-end close');
    } finally {
      setWorkingPeriodId(null);
    }
  }

  async function reopenPeriod(period: Period) {
    if (workingPeriodId) return;

    const businessId = getBusinessId();

    if (!businessId) return;

    const reopenReason = window.prompt(
      `Reason required to reopen ${period.label}. Only a firm partner can do this.`,
    );

    if (!reopenReason?.trim()) return;

    setMessage('');
    setError('');
    setWorkingPeriodId(period.id);

    try {
      await api(`/periods/businesses/${businessId}/periods/${period.id}/reopen`, {
        method: 'POST',
        body: JSON.stringify({
          reason: reopenReason.trim(),
        }),
      });

      setMessage(`${period.label} reopened.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reopen period');
    } finally {
      setWorkingPeriodId(null);
    }
  }

  async function finalClosePeriod(period: Period) {
    if (workingPeriodId) return;

    const businessId = getBusinessId();

    if (!businessId) return;

    const ok = window.confirm(
      `Final-close ${period.label}? This will also post/update the year-end closing entry before final close.`,
    );

    if (!ok) return;

    setMessage('');
    setError('');
    setWorkingPeriodId(period.id);

    try {
      await api(`/periods/businesses/${businessId}/periods/${period.id}/final-close`, {
        method: 'POST',
        body: JSON.stringify({
          reason: 'Final close from Periods page.',
        }),
      });

      setMessage(`${period.label} final-closed.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not final-close period');
    } finally {
      setWorkingPeriodId(null);
    }
  }

  if (loading) {
    return (
      <AppShell>
        <ClientRequired title="Select a client to manage periods">
          <div className="mx-auto max-w-7xl px-4 py-8">
            <Card>
              <p className="text-sm text-slate-600">Loading accounting periods...</p>
            </Card>
          </div>
        </ClientRequired>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <ClientRequired title="Select a client to manage fiscal periods">
        <div className="mx-auto max-w-7xl space-y-6 px-4 py-8">
          <div className="hd-page-heading">
            <p className="text-sm font-semibold uppercase tracking-wide hd-eyebrow">
              Fiscal periods and carry-forward
            </p>
            <h1 className="mt-2 text-2xl font-bold">Accounting Periods</h1>
            <p className="mt-2 max-w-3xl text-sm text-slate-600">
              Each client has its own fiscal calendar. Year-end close transfers profit/loss into
              equity/capital, locks the period, and repairs next-period opening balances.
            </p>
          </div>

          {firmAccess && <StockCount/>}
          {firmAccess && <Link href="/opening-balances" className="inline-block rounded-md border bg-white px-4 py-2 text-sm font-medium text-emerald-700">Manage opening balances for this client →</Link>}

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

          {conflicts && conflicts.conflicts.length > 0 && (
            <Card>
              <h2 className="text-xl font-bold text-slate-900">Accounting calendar conflicts — {conflicts.businessName}</h2>
              <p className="mt-2 text-sm text-amber-800">Posting, opening balance changes and period closing are blocked while overlaps exist. Review the dates below. Nothing is corrected automatically.</p>
              <div className="mt-4 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th className="p-3">Period</th><th className="p-3">Dates (UTC)</th><th className="p-3">Status</th><th className="p-3">Journals</th><th className="p-3">Opening rows</th><th className="p-3">Correction</th></tr></thead><tbody>
                {conflicts.periods.map(p => <tr key={p.id} className="border-t border-slate-200"><td className="p-3 font-semibold">{p.label}</td><td className="p-3">{p.startDate.slice(0,10).split('-').reverse().join('/')} – {p.endDate.slice(0,10).split('-').reverse().join('/')}</td><td className="p-3"><StatusBadge status={p.status}/></td><td className="p-3">{p.journalCount}</td><td className="p-3">{p.openingBalancesCount}</td><td className="p-3">{conflicts.canCorrect && p.proposedEnd ? <Button disabled={correcting} onClick={()=>trimConflict(p)}>Review end-date correction to {p.proposedEnd.slice(0,10).split('-').reverse().join('/')}</Button> : <span className="text-slate-500">Manual review required</span>}</td></tr>)}
              </tbody></table></div>
              <p className="mt-3 text-xs text-slate-500">Review linked journals and opening balances before changing a date.</p>
            </Card>
          )}
          {data && !conflicts?.conflicts.length && (
            <>
              <div className="grid gap-4 md:grid-cols-4">
                <Metric label="Client" value={data.business.name} />
                <Metric label="Current period" value={data.currentPeriod.label} />
                <Metric label="Period status" value={data.currentPeriod.status.replaceAll('_', ' ')} />
                <Metric
                  label="Opening balance difference"
                  value={money(data.openingSummary.difference)}
                />
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
                <div className="space-y-6">
                  <Card>
                    <h2 className="text-xl font-bold text-slate-900">Fiscal calendar</h2>
                    <p className="mt-1 text-sm text-slate-500">
                      Set the fiscal year start separately for this client.
                    </p>

                    <form onSubmit={saveCalendar} className="mt-5 space-y-3">
                      <div>
                        <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                          Fiscal year start month
                        </label>
                        <Select value={month} onChange={(e) => setMonth(e.target.value)}>
                          {months.map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </Select>
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                          Fiscal year start day
                        </label>
                        <Input
                          type="number"
                          min="1"
                          max="31"
                          value={day}
                          onChange={(e) => setDay(e.target.value)}
                        />
                      </div>

                      <Input
                        placeholder="Reason optional"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                      />

                      <Button
                        type="submit"
                        disabled={savingCalendar}
                        className="w-full disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {savingCalendar ? 'Saving...' : 'Save Fiscal Calendar'}
                      </Button>
                    </form>
                  </Card>

                  <Card>
                    <h2 className="text-xl font-bold text-slate-900">Create historical year</h2>
                    <p className="mt-1 text-sm text-slate-500">Uses this company's fiscal calendar. The year is created closed; authorized reopening is required before historical posting.</p>
                    <form onSubmit={createHistorical} className="mt-4 space-y-3">
                      <label className="block text-sm">Fiscal start year
                        <Input type="number" min="1900" max={new Date().getFullYear()} required value={historicalYear} onChange={e=>setHistoricalYear(e.target.value)} />
                      </label>
                      <Button disabled={creatingHistorical} type="submit">{creatingHistorical ? 'Creating...' : 'Create historical year'}</Button>
                    </form>
                  </Card>

                  <Card>
                    <h2 className="text-xl font-bold text-slate-900">Current opening balances</h2>
                    <p className="mt-1 text-sm text-slate-500">
                      These balances are calculated from prior-period permanent accounts and
                      profit/loss closed into equity/capital.
                    </p>

                    <div className="mt-4 grid grid-cols-1 gap-3">
                      <Metric label="Rows" value={String(data.openingSummary.count)} />
                      <Metric label="Opening debit" value={money(data.openingSummary.totalDebit)} />
                      <Metric label="Opening credit" value={money(data.openingSummary.totalCredit)} />
                    </div>
                  </Card>
                </div>

                <Card>
                  <h2 className="text-xl font-bold text-slate-900">Accounting periods</h2>
                  <p className="mt-1 text-sm text-slate-500">
                    Run year-end close before final close. Reopening and final close require an active firm partner.
                  </p>

                  <div className="mt-5 overflow-x-auto rounded-2xl border border-slate-200" tabIndex={0} role="region" aria-label="Period dates and actions">
                    <table className="w-full min-w-[38rem] text-left text-sm">
                      <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                        <tr>
                          <th className="px-4 py-3">Period</th>
                          <th className="px-4 py-3">Dates</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>

                      <tbody className="divide-y divide-slate-100">
                        {data.periods.map((period) => (
                          <tr key={period.id} className="bg-white">
                            <td className="px-4 py-3">
                              <p className="font-semibold text-slate-900">{period.label}</p>
                              <p className="text-xs text-slate-500">
                                Opening rows: {period.openingBalancesCount || 0}
                              </p>
                            </td>

                            <td className="px-4 py-3 text-slate-600">
                              {period.startDateDisplay} to {period.endDateDisplay}
                            </td>

                            <td className="px-4 py-3">
                              <StatusBadge status={period.status} />
                              {period.reopenReason && (
                                <p className="mt-1 text-xs text-amber-700">
                                  Reason: {period.reopenReason}
                                </p>
                              )}
                            </td>

                            <td className="px-4 py-3">
                              <div className="flex flex-wrap justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => repairOpeningBalances(period)}
                                  disabled={repairingPeriodId === period.id}
                                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                  {repairingPeriodId === period.id ? 'Repairing...' : 'Repair OB'}
                                </button>

                                {data.permissions.canYearEndClose &&
                                  period.status !== 'FINAL_CLOSED' && (
                                    <button
                                      type="button"
                                      onClick={() => yearEndClose(period)}
                                      disabled={workingPeriodId === period.id}
                                      className="rounded-xl border border-emerald-200 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                      Year-End Close
                                    </button>
                                  )}

                                {data.permissions.canReopenPreviousPeriod &&
                                  period.status !== 'OPEN' &&
                                  period.status !== 'REOPENED' && (
                                    <button
                                      type="button"
                                      onClick={() => reopenPeriod(period)}
                                      disabled={workingPeriodId === period.id}
                                      className="rounded-xl border border-amber-200 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                      Reopen
                                    </button>
                                  )}

                                {data.permissions.canFinalClosePeriod &&
                                  period.status !== 'FINAL_CLOSED' && (
                                    <button
                                      type="button"
                                      onClick={() => finalClosePeriod(period)}
                                      disabled={workingPeriodId === period.id}
                                      className="rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                      Final close
                                    </button>
                                  )}
                              </div>
                            </td>
                          </tr>
                        ))}

                        {!data.periods.length && (
                          <tr>
                            <td colSpan={4} className="px-4 py-8 text-center text-sm text-slate-500">
                              No periods found yet.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </Card>
              </div>
            </>
          )}
        </div>
      </ClientRequired>
    </AppShell>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-2 text-2xl font-bold text-slate-900">{value}</p>
    </Card>
  );
}

function StatusBadge({ status }: { status: Period['status'] }) {
  const className =
    status === 'OPEN'
      ? 'bg-emerald-100 text-emerald-800'
      : status === 'REOPENED'
        ? 'bg-amber-100 text-amber-800'
        : status === 'FINAL_CLOSED'
          ? 'bg-slate-900 text-white'
          : 'bg-slate-100 text-slate-700';

  return (
    <span className={`rounded-full px-3 py-1 text-xs font-bold ${className}`}>
      {status.replaceAll('_', ' ')}
    </span>
  );
}
