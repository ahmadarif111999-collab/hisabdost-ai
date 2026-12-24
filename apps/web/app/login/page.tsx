'use client';
import { PartnerEntry, partnerLogin } from '@/components/PartnerEntry';

import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, getToken, setToken } from '@/lib/api';

type AuthResponse = {
  token: string;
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
      router.replace('/firm');
      return;
    }

    setCheckingSession(false);
  }, [router]);

  async function submit(e: FormEvent) {
    e.preventDefault();

    if (loading) return;

    setLoading(true);
    setError('');

    try {
      const res = await api<AuthResponse>('/auth/login', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          password,
        }),
      });

      if (!res?.token || !res.user?.id) throw new Error('Could not verify your session. Please try again.');
      setToken(res.token);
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
    <main className="min-h-screen bg-slate-950 px-4 py-10 text-slate-900">
      <div className="mx-auto grid min-h-[calc(100vh-5rem)] max-w-6xl items-center gap-8 lg:grid-cols-[1.1fr_0.9fr]">
        <section className="text-white">
          <p className="text-sm font-semibold uppercase tracking-[0.3em] text-emerald-300">
            Internal partner beta
          </p>

          <h1 className="mt-5 text-4xl font-bold tracking-tight md:text-5xl">
            HisabDost AI for firm-controlled accounting.
          </h1>

          <p className="mt-5 max-w-2xl text-base leading-7 text-slate-300">
            A simple accounting command center for Pakistani SMEs, managed by ProBiz Consultants
            with approvals, client books, reports, ledgers, and safe AI assistance.
          </p>

          <div className="mt-8 grid gap-3 sm:grid-cols-2">
            <Feature
              title="One shared firm"
              text="Invited partners and staff work in one ProBiz Consultants workspace."
            />
            <Feature
              title="Client books"
              text="Each client company keeps separate accounting records under the same firm workspace."
            />
            <Feature
              title="Beta safety"
              text="Use dummy data only until production security, backups, and reporting are complete."
            />
            <Feature
              title="Pakistan focused"
              text="Built for local accounting, tax heads, approvals, and firm-managed workflows."
            />
          </div>
        </section>

        <section className="rounded-[2rem] bg-white p-6 shadow-2xl md:p-8">
          <div className="mb-6">
            <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">
              Partner login
            </p>
            <h2 className="mt-2 text-2xl font-bold text-slate-900">HisabDost AI</h2>
            <p className="mt-2 text-sm text-slate-500">
              Use your own email and individual password. The shared beta password has been retired.
            </p>
          </div>

          <p className="mb-4 text-xs text-slate-600">Official partner login · <a href={partnerLogin} className="break-all font-semibold text-emerald-800 underline">hisabdost-ai-web.vercel.app/login</a></p>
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
                placeholder="partner@email.com"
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
          <div className="mt-5 border-t border-slate-200 pt-4 text-sm">
            <h3 className="font-semibold">First time here or forgot your password?</h3>
            <Link href="/join" className="mt-2 block font-medium text-emerald-800 underline">Accept a firm or client invitation</Link>
            <p className="my-2 text-slate-600">Use an invitation code to join. Existing partners can open recovery to see available options.</p>
            <Link href="/recover" className="font-medium text-emerald-800 underline">Recover access with a private code</Link>
          </div>

          <div className="mt-5 rounded-2xl bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-800">
            Use dummy data only during beta testing.
          </div>
        </section>
      </div>
    </main>
  );
}

function Feature({ title, text }: { title: string; text: string }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/10 p-4">
      <p className="font-semibold text-white">{title}</p>
      <p className="mt-1 text-sm leading-6 text-slate-300">{text}</p>
    </div>
  );
}
