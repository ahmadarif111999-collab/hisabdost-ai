'use client';
import { PartnerEntry } from '@/components/PartnerEntry';

import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { getToken, isClientDemo, login, setToken, type SignInWorkspace } from '@/lib/api';

import type { Dashboard as FirmDashboard } from '@/lib/firm-dashboard';

type AuthResponse = {
  partnerHome?: FirmDashboard;
  token: string;
  workspace?: SignInWorkspace;
  user: {
    id: string;
    name: string;
    email: string;
  };
  firm?: {
    id: string;
    name: string;
    role: string;
  } | null;
};

export default function LoginPage() { return <PartnerEntry><LoginForm /></PartnerEntry>; }
function LoginForm() {
  const router = useRouter();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);

  useEffect(() => {
    const token = getToken();

    if (token) {
      router.replace(isClientDemo(token) ? '/dashboard' : '/firm');
      return;
    }

    setCheckingSession(false);
    // Only static route code is fetched, never another user's dashboard.
    router.prefetch('/dashboard');
    router.prefetch('/firm');
  }, [router]);

  async function submit(e: FormEvent) {
    e.preventDefault();

    if (loading) return;

    setLoading(true);
    setError('');

    try {
      const res = await login<AuthResponse>(email, password);

      if (!res?.token || !res.user?.id) throw new Error('Could not verify your session. Please try again.');
      const workspace = res.workspace?.identity.id === res.user.id ? res.workspace : undefined;
      const home = workspace && res.firm?.role === 'FIRM_PARTNER' && res.partnerHome?.firm.id === res.firm.id
        ? res.partnerHome : undefined;
      setToken(res.token, workspace, home);
      router.replace(res.firm ? '/firm' : '/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  if (checkingSession) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="rounded-3xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <p className="text-sm font-semibold text-slate-700">Checking your session...</p>
          <p className="mt-1 text-xs text-slate-500">Please wait.</p>
        </div>
      </main>
    );
  }

  return (
    <main className="grid min-h-screen place-items-center bg-[#f1f5f4] p-4 text-slate-900 sm:p-8">
      <div className="grid w-full max-w-[990px] overflow-hidden rounded-3xl bg-white shadow-[0_20px_70px_-30px_rgba(22,44,56,0.24)] ring-1 ring-slate-900/5 lg:grid-cols-[0.96fr_1.04fr]">
        <section className="relative isolate flex flex-col justify-between overflow-hidden bg-[#162c38] px-6 py-5 text-white lg:min-h-[580px] lg:p-12">
          <div className="flex items-center gap-3"><span className="grid size-10 place-items-center rounded-xl bg-emerald-200 text-xl font-bold text-[#162c38]">H</span><span className="text-2xl font-bold tracking-tight">hisabdost.</span></div>
          <div className="hidden lg:block"><p className="mb-4 text-xs font-semibold uppercase tracking-[.2em] text-emerald-200">ProBiz Consultants</p>
          <h1 className="text-4xl font-semibold tracking-tight leading-tight">Accounting workspace</h1>
          <p className="mt-4 max-w-xs text-base leading-7 text-slate-300">Manage client books, review transactions and prepare financial statements.</p></div>
          <svg className="absolute bottom-0 left-0 -z-10 hidden w-full lg:block" viewBox="0 0 460 190" fill="none" aria-hidden="true">
           {Array.from({length:11},(_,i)=><path key={i} d={'M-10 '+(65+i*10)+' C155 '+(185+i*11)+' 258 '+(158+i*10)+' 475 '+(8+i*13)} stroke="#88e0c2" strokeWidth="1.2" opacity={0.48-i*.032}/>)}
          </svg>
          <div className="hidden h-24 lg:block"/>
        </section>
        <section className="self-center p-6 sm:p-12 lg:p-14">
          <div className="mb-7"><h2 className="text-3xl font-bold tracking-tight">Sign in</h2>
            <p className="mt-2 text-sm text-slate-500">Use your firm or client account.</p></div>
          <form onSubmit={submit} className="space-y-4">
            <div>
              <label htmlFor="partner-email" className="mb-1 block text-sm font-semibold text-slate-700">Email</label>
              <input
                id="partner-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="username"
                required
                disabled={loading}
                className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none transition focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:cursor-not-allowed disabled:bg-slate-50"
                placeholder="you@example.com"
              />
            </div>

            <div>
              <label htmlFor="partner-password" className="mb-1 block text-sm font-semibold text-slate-700">Password</label>
              <input
                id="partner-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
                disabled={loading}
                className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none transition focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:cursor-not-allowed disabled:bg-slate-50"
                placeholder="Enter password"
              />
            </div>

            {error && (
              <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                {error}
                <p className="mt-2 text-xs">Check the email on your firm membership. If you need a password, use the private code option below.</p>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-2xl bg-emerald-600 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? 'Signing in...' : 'Login'}
            </button>
          </form>
          <div className="mt-5 flex flex-wrap justify-between gap-3 text-sm font-semibold text-emerald-800">
            <Link prefetch={false} href="/join" className="hover:underline">Accept invitation</Link>
            <Link prefetch={false} href="/recover" className="hover:underline">Recover access</Link>
          </div>
          <p className="mt-7 border-t pt-4 text-xs text-slate-500">Testing environment · Use dummy data only.</p>
        </section>
      </div>
    </main>
  );
}
