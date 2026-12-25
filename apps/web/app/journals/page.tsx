'use client';

import Link from 'next/link';

import { useEffect, useRef, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { ClientRequired } from '@/components/ClientRequired';
import { Card, Input } from '@/components/Card';
import { api, getBusinessId } from '@/lib/api';

type JournalLine = {
  id: string;
  accountCode: string;
  accountName: string;
  accountType: string;
  debit: number;
  credit: number;
  description?: string;
};

type JournalEntry = {
  id: string;
  entryNo: string;
  entryDate: string;
  sourceType: string;
  narration: string;
  status: string;
  debitTotal: number;
  creditTotal: number;
  createdBy: string;
  approvedBy: string;
  linesCount: number;
  lines: JournalLine[];
};

function money(value: number) {
  return Number(value || 0).toLocaleString('en-PK', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function formatDate(value: string) {
  return new Date(value).toLocaleString('en-PK', {
    timeZone: 'Asia/Karachi',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export default function JournalsPage() {
  const [rows, setRows] = useState<JournalEntry[]>([]);
  const [from, setFrom] = useState(() => new Date(Date.now()+18_000_000).toISOString().slice(0,7)+'-01');
  const [to, setTo] = useState(() => new Date(Date.now()+18_000_000).toISOString().slice(0, 10));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const requestVersion = useRef(0);
  const dateFilter = useRef({ from, to });
  dateFilter.current = { from, to };
  const [linkedReference, setLinkedReference] = useState('');
  function clearReferenceLink() {
    const url = new URL(window.location.href);
    if (url.searchParams.has('reference')) {
      url.searchParams.delete('reference');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    }
  }

  async function load(reference?: string) {
    const version = ++requestVersion.current;
    const businessId = getBusinessId();
    setRows([]);
    setLinkedReference(reference || '');
    setError('');
    if (!businessId) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (reference) {
        params.set('reference', reference);
      } else {
        if (dateFilter.current.from) params.set('from', dateFilter.current.from);
        if (dateFilter.current.to) params.set('to', dateFilter.current.to);
      }
      const data = await api<{ rows: JournalEntry[] }>(
        `/accounting/businesses/${businessId}/views/journal-entries?${params.toString()}`,
      );
      if (version !== requestVersion.current || getBusinessId() !== businessId) return;
      const entries = data.rows || [];
      setRows(entries);
      if (reference) {
        const linked = entries.find((entry) => entry.entryNo === reference);
        if (!linked) setError('The linked journal entry was not found for the selected client.');
      }
    } catch (err) {
      if (version === requestVersion.current && getBusinessId() === businessId) {
        setError(err instanceof Error ? err.message : 'Could not load journal entries');
      }
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }

  useEffect(() => {
    const reference = new URLSearchParams(window.location.search).get('reference')?.trim().toUpperCase();
    void load(reference || undefined);
    const onBusinessChanged = () => {
      clearReferenceLink();
      void load();
    };
    window.addEventListener('pakbooks-business-changed', onBusinessChanged);
    return () => {
      requestVersion.current++;
      window.removeEventListener('pakbooks-business-changed', onBusinessChanged);
    };
  }, []);

  return (
    <AppShell>
      <ClientRequired title="Select a client to view journal entries">
        <div className="mx-auto max-w-7xl space-y-6 px-4 py-8">
          <div className="hd-register-heading">
            <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">
              Accounting trail
            </p>
            <h1 className="mt-2 text-3xl font-bold">Journal Register</h1>
            <p className="mt-2 max-w-3xl text-sm text-slate-600">
              View all posted accounting entries with debit and credit lines, source type,
              narration, and creator details.
            </p>
          </div>

          <Card>
            <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Start date
                </label>
                <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  End date
                </label>
                <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
              </div>

              <button
                type="button"
                onClick={() => { clearReferenceLink(); void load(); }}
                disabled={loading}
                className="rounded-2xl bg-emerald-600 px-4 py-3 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading ? 'Loading...' : 'Apply'}
              </button>
            </div>
          </Card>

          {error && (
            <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {error}
            </div>
          )}

          <div>
            <Card>
              <div className="mb-4 flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">Posted entries</h2>
                  <p className="text-sm text-slate-500">
                    {linkedReference ? `Linked journal: ${linkedReference} · ` : ''}
                    {rows.length} entries found
                  </p>
                </div>
              </div>

              <div className="hd-register-scroll">
                <table className="hd-register-table min-w-[850px] w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Entry</th>
                      <th className="px-4 py-3">Narration</th>
                      <th className="px-4 py-3 text-right">Debit</th>
                      <th className="px-4 py-3 text-right">Credit</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Action</th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-100">
                    {rows.map((entry) => (
                      <tr
                        key={entry.id}
                        className="bg-white hover:bg-slate-50"
                      >
                        <td className="px-4 py-3 text-slate-600">{formatDate(entry.entryDate)}</td>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-900">{entry.entryNo}</p>
                          <p className="text-xs text-slate-500">{entry.sourceType}</p>
                        </td>
                        <td className="px-4 py-3 text-slate-700">{entry.narration}</td>
                        <td className="px-4 py-3 text-right font-semibold text-slate-900">
                          {money(entry.debitTotal)}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-slate-900">
                          {money(entry.creditTotal)}
                        </td>
                        <td className="px-4 py-3 text-slate-600">{entry.status}</td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <Link prefetch={false} className="hd-register-action" href={/^JE-\d{4}-\d{6}$/.test(entry.entryNo) ? `/journals/reference/${encodeURIComponent(entry.entryNo)}` : `/journals/reference/JE-PENDING?entryId=${encodeURIComponent(entry.id)}`}>View entry <span aria-hidden="true">›</span></Link>
                        </td>
                      </tr>
                    ))}

                    {!rows.length && (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-sm text-slate-500">
                          {loading ? 'Loading journal entries…' : 'No journal entries found for this period.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Card>

          </div>
        </div>
      </ClientRequired>
    </AppShell>
  );
}
