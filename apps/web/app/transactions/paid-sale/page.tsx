'use client';

import Link from 'next/link';
import { FormEvent, useRef, useState } from 'react';
import { useWorkspace } from '@/components/AppShell';
import { ClientRequired } from '@/components/ClientRequired';
import { AccountSelector } from '@/components/AccountSelector';
import { Button, Card, Input, Select } from '@/components/Card';
import { useVoucherOptions, VoucherLoadState } from '@/components/VoucherOptions';
import { getBusinessId, postAccounting } from '@/lib/api';

type Options = {
  businessId: string; currency: string; canPost: boolean; canPostReviewAccounts: boolean;
  accounts: {id:string; code:string; name:string; type:string; requiresReview:boolean}[];
  costCentres: unknown[];
};

export default function PaidSale() {
  const {businessId} = useWorkspace();
  return <ClientRequired><Editor key={businessId} businessId={businessId}/></ClientRequired>;
}

function Editor({businessId}:{businessId:string}) {
  const {selectedBusiness} = useWorkspace();
  const {options, message, retry} = useVoucherOptions<Options>(businessId, true);
  const [accountCode,setAccount] = useState('');
  const [reference,setReference] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [pending,setPending] = useState<Record<string,unknown>|null>(null);
  const posting = useRef(false);
  if (!options) return <VoucherLoadState title="paid sale" message={message} retry={retry}/>;
  if (!options.canPost) return <Card>Only authorized accounting users may post sales.</Card>;
  const income = options.accounts.filter(a => a.type === 'INCOME' && (!a.requiresReview || options.canPostReviewAccounts));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (posting.current || reference || !options?.canPost || getBusinessId() !== businessId) return;
    const fields = new FormData(event.currentTarget);
    const payload = pending ?? {
      accountCode, amount: Number(fields.get('amount')), paymentMethod: fields.get('method'),
      date: fields.get('date'), description: String(fields.get('description')).trim(),
      customerName: String(fields.get('customer')).trim() || undefined,
    };
    if (!pending && !confirm('Record ' + options.currency + ' ' + payload.amount + ' as paid income for ' + selectedBusiness?.name + '?')) return;
    posting.current = true; setBusy(true); setPending(payload); setError('');
    try {
      const result = await postAccounting<{entry:{entryNo:string}}>('/accounting/businesses/'+encodeURIComponent(businessId)+'/sales',payload);
      setReference(result.entry.entryNo);
    } catch (e) {
      posting.current = false;
      setError((e instanceof Error ? e.message : 'Could not record sale.') + ' Check the journal register before correcting this sale.');
    } finally { setBusy(false); }
  }

  return <Card>
    <Link href="/transactions" className="text-sm text-emerald-700 underline">Transaction centre</Link>
    <h1 className="mt-2 text-2xl font-bold">Paid sale</h1>
    <p className="my-3 text-sm text-slate-600">{selectedBusiness?.name} · Record money received at sale. For credit or tax invoices use <Link className="underline" href="/invoices/new">New sales invoice</Link>.</p>
    {reference ? <div role="status">Sale recorded. <Link className="underline" href={'/journals/reference/'+encodeURIComponent(reference)}>View journal {reference}</Link>
      <Button className="ml-4" onClick={()=>{setReference('');setAccount('');setPending(null);posting.current=false}}>Create another sale</Button></div> :
    <form onSubmit={submit}>
      <fieldset disabled={busy || !!pending} className="grid gap-4 md:grid-cols-2">
        <label>Sale date<Input name="date" type="date" required defaultValue={new Date(Date.now()+5*3600000).toISOString().slice(0,10)}/></label>
        <label>Amount ({options.currency})<Input name="amount" type="number" required min="1" max="999999999.99" step="0.01"/></label>
        <label>Received in<Select name="method"><option value="cash">Cash</option><option value="bank">Bank</option><option value="wallet">Wallet</option></Select></label>
        <AccountSelector accounts={income} label="Income account" valueField="code" value={accountCode} onChange={setAccount} emptyLabel="Select income account"/>
        <label>Customer name (optional)<Input name="customer" maxLength={150}/></label>
        <label>Description<Input name="description" maxLength={500} required/></label>
      </fieldset>
      {error && <p role="alert" className="mt-3 text-red-700">{error}</p>}
      <div className="mt-4 flex gap-3">
        <Button disabled={busy || !income.some(a=>a.code===accountCode)}>{busy?'Posting…':pending?'Retry unchanged sale':'Record paid sale'}</Button>
        {error && !busy && <button type="button" onClick={()=>{if(confirm('Have you verified the sale was not posted?')){setPending(null);setError('')}}}>Unlock for correction</button>}
      </div>
    </form>}
  </Card>;
}
