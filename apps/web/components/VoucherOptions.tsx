'use client';

import { useEffect, useState } from 'react';
import { api, getBusinessId } from '@/lib/api';
import { Button, Card } from '@/components/Card';

type BaseOptions = {
  businessId: string;
  canPost: boolean;
  currency: string;
  costCentres: unknown[];
  accounts: unknown[];
};
type LoadState<T> =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: T };

function rows(value: unknown, fields: string[], flags: string[] = []) {
  return Array.isArray(value) && value.every(row => row && typeof row.id === 'string' && row.id &&
    fields.every(field => typeof row[field] === 'string') &&
    flags.every(field => typeof row[field] === 'boolean') &&
    (row.code == null || typeof row.code === 'string') &&
    (row.defaultAccountId == null || typeof row.defaultAccountId === 'string') &&
    (row.paymentTermsDays == null || (Number.isInteger(row.paymentTermsDays) && row.paymentTermsDays >= 0 && row.paymentTermsDays <= 36500)));
}

export function readPermission(data: {businessId: string; canPost: boolean}, id: string) {
  requireCompany(data, id);
  if (typeof data.canPost !== 'boolean') throw new Error('Posting permission unavailable.');
  return data.canPost;
}

function requireCompany(value: {businessId: string}, company: string) {
  if (value?.businessId !== company || getBusinessId() !== company) {
    throw new Error('The company selection changed. Check the selected company and try again.');
  }
}

// Only read requests use this timeout. Never cancel, replay or retry a financial posting here.
export function useVoucherOptions<T extends BaseOptions>(businessId: string, sales: boolean) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<LoadState<T>>({status: 'loading'});
  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    const id = encodeURIComponent(businessId);
    const path = sales ? 'journal-options?scope=invoice' : 'commercial-purchases/options';
    const timer = window.setTimeout(() => {
      request.abort();
      setState({status: 'error', message: 'The server took too long to respond. Check your connection and try again.'});
    }, 20000);
    async function load() {
      const data = await api<T & {
        canPostReviewAccounts?: boolean; firm?: boolean; taxRegistered?: boolean; invoiceOptions?: boolean; customers?: unknown[]; vendors?: unknown[]; documents?: unknown[];
      }>('/accounting/businesses/' + id + '/' + path, {signal});
      if (signal.aborted) return;
      requireCompany(data, businessId);
      if (typeof data.canPost !== 'boolean') throw new Error('The server did not return posting permissions.');
      // Keep customer defaults if the web deployment finishes before the API deployment.
      if (sales && data.canPost && !data.invoiceOptions) {
        const legacy = await api<{businessId: string; rows: {isActive:boolean}[]}>(
          '/businesses/' + id + '/parties/customer', {signal});
        if (signal.aborted) return;
        requireCompany(legacy, businessId);
        data.customers = rows(legacy.rows, ['name'], ['isActive']) ? legacy.rows.filter(x => x.isActive) : undefined;
      }
      if (data.canPost && (typeof data.currency !== 'string' || !data.currency ||
        !rows(data.costCentres, ['name', 'code']) ||
        !rows(data.accounts, ['name','code','type'], sales ? ['requiresReview'] : ['purchase','expense','paid','payable']) ||
        (sales
          ? typeof data.canPostReviewAccounts !== 'boolean' || !rows(data.customers, ['name'])
          : typeof data.firm !== 'boolean' || typeof data.taxRegistered !== 'boolean' ||
            !rows(data.vendors, ['name']) || !rows(data.documents, ['originalFilename','createdAt'])))) {
        throw new Error('The server returned incomplete voucher details. Try again or contact your administrator.');
      }
      setState({status: 'ready', data});
    }
    load().catch(error => {
      if (signal.aborted) return;
      setState({status: 'error', message: error instanceof Error ? error.message : 'The server did not respond.'});
    }).finally(() => window.clearTimeout(timer));
    return () => {
      window.clearTimeout(timer);
      request.abort();
    };
  }, [businessId, sales, attempt]);

  function retry() {
    if (state.status === 'loading') return;
    setState({status: 'loading'});
    setAttempt(n => n + 1);
  }
  return {
    options: state.status === 'ready' ? state.data : null,
    message: state.status === 'error' ? state.message : '',
    retry,
  };
}

export function VoucherLoadState({message, retry, title}: {message: string; retry: () => void; title: string}) {
  if (message) return (
    <Card className="border-red-200">
      <div role="alert">
        <p className="font-semibold text-red-800">Could not open the {title}.</p>
        <p className="mt-1 text-sm text-slate-700">{message}</p>
      </div>
      <Button type="button" className="mt-4 text-sm" onClick={retry}>Retry</Button>
    </Card>
  );
  return (
    <Card>
      <div role="status" className="flex items-center gap-2 text-sm text-slate-600">
        <span aria-hidden="true" className="h-4 w-4 rounded-full border-2 border-emerald-700 border-r-transparent motion-safe:animate-spin"/>
        Preparing {title}…
      </div>
      <div aria-hidden="true" className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[1, 2, 3, 4].map(i => <div key={i}><div className="mb-2 h-3 w-24 rounded bg-slate-100"/><div className="h-10 rounded-md bg-slate-50"/></div>)}
      </div>
    </Card>
  );
}
