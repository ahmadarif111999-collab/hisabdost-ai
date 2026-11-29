'use client';

import { FormEvent, useRef, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { ClientRequired } from '@/components/ClientRequired';
import { Button, Card, Input } from '@/components/Card';
import { api, getBusinessId, postAccounting } from '@/lib/api';

type ParsedAction = { type: string; amount?: number; paymentMethod?: string; category?: string; accountCode?: string; description?: string; customerName?: string; vendorName?: string; partyName?: string; confidence?: number; requiresAccountantReview?: boolean; missingFields?: string[] };
type ParseResponse = { safeReply: string; actions: ParsedAction[]; safetyNote: string; provider?: string; model?: string };

export default function ChatPage() {
  const [message, setMessage] = useState('Bhai today sale 45000 aur rent expense 8000 add kar do');
  const [response, setResponse] = useState<ParseResponse | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const proposal = useRef<{ businessId: string; keys: string[]; invoiceDate: string } | null>(null);

  async function parse(e: FormEvent) {
    e.preventDefault();
    if (working.current) return;
    const businessId = getBusinessId();
    if (!businessId) return setStatus('Please add/select a client company first.');
    working.current = true;
    setBusy(true);
    try {
      const res = await api<ParseResponse>(`/ai/businesses/${businessId}/parse-transaction`, { method: 'POST', body: JSON.stringify({ message }) });
      if (getBusinessId() !== businessId) {
        setResponse(null);
        proposal.current = null;
        setStatus('Client changed. Parse the message again.');
        return;
      }
      proposal.current = { businessId, keys: res.actions.map(() => crypto.randomUUID()), invoiceDate: new Date().toISOString().slice(0, 10) };
      setResponse(res);
      setStatus('');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not parse message.');
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function confirmActions() {
    if (working.current || !response || !proposal.current) return;
    const current = proposal.current;
    const businessId = getBusinessId();
    if (!businessId || businessId !== current.businessId) {
      setStatus('Client changed. Return to the original client or parse again before recording.');
      return;
    }
    working.current = true;
    setBusy(true);
    try {
      for (const [index, action] of response.actions.entries()) {
        if (getBusinessId() !== businessId) throw new Error('Client changed. Return to the original client to retry.');
        const key = current.keys[index];
        if (action.type === 'create_sale') await postAccounting(`/accounting/businesses/${businessId}/sales`, { ...action }, key);
        if (action.type === 'create_purchase') await postAccounting(`/accounting/businesses/${businessId}/purchases`, { ...action }, key);
        if (action.type === 'create_expense') await postAccounting(`/accounting/businesses/${businessId}/expenses`, { ...action }, key);
        if (action.type === 'receive_payment') await postAccounting(`/accounting/businesses/${businessId}/payments/receive`, { ...action, partyName: action.partyName || action.customerName }, key);
        if (action.type === 'pay_supplier') await postAccounting(`/accounting/businesses/${businessId}/payments/pay-supplier`, { ...action, partyName: action.partyName || action.vendorName }, key);
        if (action.type === 'create_invoice' && action.amount) {
          await postAccounting(`/invoices/businesses/${businessId}`, {
            customerName: action.customerName, invoiceDate: current.invoiceDate, notes: action.description,
            items: [{ description: action.category || 'Service', quantity: 1, unitPrice: action.amount }],
          }, key);
        }
      }
      setStatus('Confirmed entries recorded.');
      setResponse(null);
      proposal.current = null;
    } catch (error) {
      setStatus((error instanceof Error ? error.message : 'Posting interrupted.') + ' Retry this same proposal to avoid reposting completed actions; do not parse it again until reviewed.');
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  return (
    <AppShell>
      <ClientRequired>
      <h1 className="mb-2 text-3xl font-bold">AI Assistant</h1>
      <p className="mb-6 text-slate-600">Roman Urdu, Urdu, ya English mein hisab likhein. AI suggests; you approve.</p>
      <div className="grid gap-4 md:grid-cols-[1fr_360px]">
        <Card>
          <form onSubmit={parse} className="space-y-4">
            <Input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="e.g. Aaj cash sale 45000 add karo" />
            <Button disabled={busy}>Understand Message</Button>
          </form>
          {response && (
            <div className="mt-6 rounded-3xl bg-slate-50 p-4">
              <p className="whitespace-pre-line font-medium">{response.safeReply}</p>
              <p className="mt-2 text-xs text-slate-500">Provider: {response.provider || 'mock'} {response.model ? `· ${response.model}` : ''}</p>
              <div className="mt-4 space-y-2">
                {response.actions.map((action, i) => (
                  <div key={i} className="rounded-2xl border bg-white p-3 text-sm">
                    <b>{action.type}</b> — Rs. {action.amount?.toLocaleString('en-PK')} — {action.paymentMethod} {action.category ? `— ${action.category}` : ''}
                    <div className="mt-1 text-xs text-slate-500">Confidence: {Math.round((action.confidence || 0) * 100)}% {action.requiresAccountantReview ? '· Accountant review recommended' : ''}</div>
                  </div>
                ))}
              </div>
              <Button disabled={busy} onClick={confirmActions} className="mt-4">{busy ? "Working..." : "Confirm & Record"}</Button>
            </div>
          )}
          {status && <p className="mt-4 rounded-xl bg-brand-50 p-3 text-brand-700">{status}</p>}
        </Card>
        <Card>
          <h2 className="font-bold">Try these</h2>
          <div className="mt-3 space-y-2 text-sm text-slate-600">
            <p>“Aaj cash sale 45000”</p>
            <p>“Supplier se stock 70000 payable pe liya”</p>
            <p>“Kal rent 80000 bank se pay kia”</p>
            <p>“Ahmed ne 25000 payment cash di”</p>
            <p>“Supplier Khan ko 12000 bank se pay kia”</p>
          </div>
          <p className="mt-4 rounded-2xl bg-amber-50 p-3 text-xs text-amber-800">Use Accounts page for AI account head creation, and Reports page for AI report analysis. Tax/compliance-sensitive work should be reviewed by accountant/CA.</p>
        </Card>
      </div>
      </ClientRequired>
    </AppShell>
  );
}
