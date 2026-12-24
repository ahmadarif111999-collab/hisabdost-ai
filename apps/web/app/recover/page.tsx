'use client';
import { PartnerEntry } from '@/components/PartnerEntry';

import { FormEvent, useRef, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { Button, Card, Input } from '@/components/Card';

export default function RecoverPage() { return <PartnerEntry recover><RecoverForm /></PartnerEntry>; }
function RecoverForm() {
  const [done,setDone] = useState(false);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const sending = useRef(false);
  async function recover(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || done) return;
    const data = new FormData(event.currentTarget);
    if (data.get('password') !== data.get('confirm')) {
      setError('Passwords must match.');
      return;
    }
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await api<{ok:boolean}>('/auth/recover', {
        skipAuth:true, method:'POST', body:JSON.stringify({
          email:String(data.get('email')).trim().toLowerCase(), code:data.get('code'), password:data.get('password'),
        }),
      });
      if (!result?.ok) throw new Error('Recovery could not be confirmed. Check your sign-in before trying again.');
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Recovery failed.');
    } finally {
      setBusy(false);
      sending.current = false;
    }
  }
  return <main className="grid min-h-screen place-items-center bg-slate-950 px-4 py-10">
    <div className="w-full max-w-md"><Card>
      <p className="text-sm font-semibold text-emerald-700">HisabDost AI</p>
      <h1 className="mt-2 text-2xl font-bold">Recover access</h1>
      {done ? <p role="status" className="my-5">Password updated. Sign in with your new password.</p> :
        <form onSubmit={recover} className="my-5 space-y-4">
          <p className="text-sm text-slate-600">Ask your firm administrator to verify your identity and provide a private code. It works once for 15 minutes. Your company access stays the same.</p>
          <fieldset className="space-y-3 text-sm" disabled={busy}>
            <label className="block">Email<Input type="email" name="email" autoComplete="username" required/></label>
            <label className="block">Private code<Input type="password" name="code" maxLength={1024} autoComplete="one-time-code" required/></label>
            <label className="block">New password (at least 12 characters)<Input type="password" name="password" autoComplete="new-password" minLength={12} maxLength={72} required/></label>
            <label className="block">Confirm password<Input type="password" name="confirm" autoComplete="new-password" minLength={12} maxLength={72} required/></label>
          </fieldset>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <Button type="submit" disabled={busy}>{busy?'Updating…':'Update password'}</Button>
        </form>}
      <Link href="/login" className="text-sm font-medium text-emerald-700 underline">Return to login</Link>
    </Card></div>
  </main>;
}
