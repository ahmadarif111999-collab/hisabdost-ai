'use client';

import {Commands} from './Commands';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, clearBusinessId, clearToken, getBusinessId, getToken, isClientDemo, setBusinessId, takeSignInWorkspace, type Business, type Session, type SignInWorkspace } from '@/lib/api';


type Workspace = { userId:string; businesses: Business[]; businessId: string; selectedBusiness?: Business; firmAccess: boolean };
type Item = { label: string; href: string };
type Group = { title: string; items: Item[] };
const item = (label: string, href: string): Item => ({ label, href });
const firmGroups: Group[] = [
  { title: 'Workspace', items: [item('Firm dashboard', '/firm'), item('Professional fees', '/firm/billing'), item('Add client company', '/onboarding')] },
  { title: 'Approvals', items: [item('AI approvals', '/approvals'), item('Report requests', '/report-requests')] },
  { title: 'Documents', items: [item('Missing documents', '/documents?missing=true&scope=firm'), item('Document vault', '/documents')] },
  { title: 'Setup', items: [item('Account library', '/account-library'), item('Cost centre library', '/cost-centre-library'), item('Users & access', '/accountant')] },
];
const clientGroups: Group[] = [
  { title: 'Overview', items: [item('Client dashboard', '/dashboard')] },
  { title: 'Accounting', items: [item('Transaction centre', '/transactions'), item('Import records','/imports'), item('Orders and drafts', '/orders'), item('New journal voucher', '/journal-voucher'), item('Journals', '/journals'), item('Chart of accounts', '/accounts'), item('Cost centres', '/cost-centres'), item('General ledgers', '/ledgers')] },
  { title: 'Sales', items: [item('Customers', '/customers'), item('New sales invoice', '/invoices/new'), item('Paid sale', '/transactions/paid-sale'), item('Invoices', '/invoices')] },
  { title: 'Purchasing', items: [item('Vendors', '/vendors'), item('New supplier invoice', '/purchases/new'), item('New expense voucher', '/expenses/new'), item('Purchase register', '/purchases'), item('Expense register', '/expenses')] },
  { title: 'Treasury', items: [item('Cash & bank', '/cash-bank'), item('Treasury vouchers', '/treasury-voucher'), item('Bank reconciliation','/bank-review')] },
  { title: 'Reports', items: [item('Financial statements', '/financial-statements'), item('Financial Intelligence', '/intelligence'), item('Monthly working papers','/reports/workpapers'), item('Comparative statements','/reports/statements'), item('Receivable ageing','/reports/receivables'), item('Payable ageing','/reports/payables'), item('Cost centres','/reports/centres'), item('Ledger and exports','/reports/ledger'), item('Report builder', '/reports'), item('Report requests', '/report-requests'), item('Export history', '/export-history'), item('Compliance', '/compliance')] },
  { title: 'Review', items: [item('AI approvals', '/approvals')] },
  { title: 'Documents', items: [item('Document vault', '/documents'), item('Missing documents', '/documents?missing=true')] },
  { title: 'Setup', items: [item('Accounting periods', '/periods'), item('Users & access', '/accountant')] },
];
// Limit speculative downloads when a menu opens. Less common routes
// start loading on hover or keyboard focus.
const commonRoutes = new Set(['/journals', '/invoices', '/purchases', '/expenses', '/reports/centres', '/financial-statements']);
const firmRoutes = new Set(['/firm', '/firm/billing', '/onboarding', '/account-library', '/cost-centre-library', '/accountant']);
const WorkspaceContext = createContext<Workspace | null>(null);
export function useWorkspace() {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error('Workspace context is unavailable');
  return value;
}

// Existing pages retain their AppShell imports: the only shell now lives in RootLayout.
export function AppShell({ children }: { children: ReactNode }) { return <>{children}</>; }

export function ApplicationLayout({ children }: { children: ReactNode }) {
  useEffect(() => {
    function preserveAmount(e: WheelEvent) {
      const input = e.target;
      if (input instanceof HTMLInputElement && input.type === 'number' && input === document.activeElement) input.blur();
    }
    document.addEventListener('wheel', preserveAmount, { capture: true, passive: true });
    return () => document.removeEventListener('wheel', preserveAmount, true);
  }, []);
  const pathname = usePathname();
  // Login and the initial redirect must never inherit the authenticated chrome.
  if (pathname === '/' || pathname === '/login' || pathname === '/recover' || pathname === '/join') return <>{children}</>;
  return <PersistentWorkspace>{children}</PersistentWorkspace>;
}

function PersistentWorkspace({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [session, setSession] = useState<Session | null>(null);
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [selected, setSelected] = useState('');
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [mobileNav,showNav]=useState(false);
  const [menu, setMenu] = useState('');
  const [mode, setMode] = useState<'firm' | 'client'>(() => firmRoutes.has(pathname) ? 'firm' : 'client');
  const listRef = useRef<Business[]>([]);
  const selectedRef = useRef('');
  const loadingRef = useRef(false);
  const version = useRef(0);
  const navRef = useRef<HTMLElement>(null);
  const firmAccess = Boolean(session?.memberships?.some(m => m.organization?.type === 'ACCOUNTANT_FIRM' && m.organization?.name === 'ProBiz Consultants'));
  const sharedRoute = ['/approvals', '/report-requests', '/documents', '/accountant'].includes(pathname);
  const firmMode = firmAccess && (firmRoutes.has(pathname) || (sharedRoute && mode === 'firm'));
  const selectedBusiness = businesses.find(b => b.id === selected);
  const isFirmPage = firmRoutes.has(pathname);
  const canImport = Boolean(session?.memberships?.some(m =>
    m.organization?.type === 'ACCOUNTANT_FIRM' &&
    ['FIRM_ACCOUNTANT', 'FIRM_MANAGER', 'FIRM_PARTNER'].includes(m.role || '')
  ));
  const blockedPage = (!firmAccess && isFirmPage) || (pathname === '/imports' && !canImport);

  useEffect(() => {
    let active = true;
    const token = getToken();
    if (!token) { router.replace('/login'); return; }
    const currentSession = () => active && getToken() === token;
    function updateSelected(id: string) { selectedRef.current = id; setSelected(id); }
    async function load(initial: boolean) {
      const request = ++version.current;
      loadingRef.current = true;
      if (!initial) { const id = getBusinessId(); setPending(Boolean(id && !listRef.current.some(b => b.id === id))); }
      setError('');
      try {
        // Older API deployments return the plain company array during rollouts.
        const initialData = initial && token ? takeSignInWorkspace(token) : undefined;
        const workspace = initialData ?? await api<SignInWorkspace | Business[]>('/businesses?workspace=1');
        const list = Array.isArray(workspace) ? workspace : workspace.list;
        const identity = Array.isArray(workspace) ? await api<Session>('/auth/me') : workspace.identity;
        if (!currentSession() || request !== version.current) return;
        listRef.current = list;
        setBusinesses(list);
        if (identity) setSession(identity);
        const stored = getBusinessId() || '';
        const allowed = list.some(b => b.id === stored);
        const isFirm = Boolean(identity?.memberships?.some(m => m.organization?.type === 'ACCOUNTANT_FIRM' && m.organization?.name === 'ProBiz Consultants'));
        // A first-time client-only user can enter their first authorized company.
        // Firm users keep their explicit selection (including no company).
        const next = allowed ? stored : initial && !isFirm ? list[0]?.id || '' : '';
        updateSelected(next);
        if (stored !== next) {
          if (next) setBusinessId(next); else clearBusinessId();
        }
        setReady(true);
      } catch (err) {
        if (currentSession() && request === version.current) {
          setError(err instanceof Error ? err.message : 'Could not load workspace');
          setReady(false); // Fail closed rather than rendering books against an unverified company list.
        }
      } finally {
        if (currentSession() && request === version.current) { loadingRef.current = false; setPending(false); }
      }
    }
    function businessChanged() {
      if (!currentSession()) return;
      const id = getBusinessId() || '';
      if (id === selectedRef.current) return;
      if (id && !listRef.current.some(b => b.id === id)) {
        if (!loadingRef.current) void load(false);
        return;
      }
      updateSelected(id);
    }
    function refreshBusinesses() { if (currentSession()) void load(false); }
    function authChanged() {
      if (getToken() !== token) { setReady(false); setSession(null); listRef.current = []; setBusinesses([]); updateSelected(''); router.replace('/login'); }
    }
    function storageChanged(e: StorageEvent) {
      if (e.key === 'pakbooks_token' || e.key === null) authChanged();
      if (e.key === 'pakbooks_business_id' || e.key === null) businessChanged();
    }
    window.addEventListener('pakbooks-business-changed', businessChanged);
    window.addEventListener('pakbooks-business-list-changed', refreshBusinesses);
    window.addEventListener('pakbooks-auth-changed', authChanged);
    window.addEventListener('storage', storageChanged);
    void load(true);
    return () => {
      active = false; version.current++; loadingRef.current = false;
      window.removeEventListener('pakbooks-business-changed', businessChanged);
      window.removeEventListener('pakbooks-business-list-changed', refreshBusinesses);
      window.removeEventListener('pakbooks-auth-changed', authChanged);
      window.removeEventListener('storage', storageChanged);
    };
  }, [router, refresh]);

  useEffect(() => {
    setMenu('');showNav(false);
    if (firmRoutes.has(pathname)) setMode('firm');
    else if (pathname === '/dashboard' || !['/approvals', '/report-requests', '/documents', '/accountant'].includes(pathname)) setMode('client');
  }, [pathname]);
  useEffect(() => {
    if (ready && blockedPage) router.replace('/dashboard');
  }, [ready, blockedPage, router]);
  useEffect(() => {
    if (!ready || blockedPage || pathname !== '/dashboard' || !selected) return;
    // Prepare static register code alongside the dashboard request. Data and
    // permissions are always requested by the destination after navigation.
    for (const route of ['/journals', '/invoices', '/expenses', '/purchases']) {
      router.prefetch(route);
    }
  }, [ready, blockedPage, pathname, router, selected]);
  useEffect(() => {
    if (!menu) return;
    const outside = (e: MouseEvent) => { if (!navRef.current?.contains(e.target as Node)) setMenu(''); };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(''); };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', escape); };
  }, [menu]);

  function switchClient(id: string) {
    if (pending || (id && !businesses.some(b => b.id === id))) return;
    if (id && (firmMode || pathname === '/dashboard')) performance.mark('hd-open-client');
    if (id !== selected) { if (id) setBusinessId(id); else clearBusinessId(); }
    if (id && firmMode) { setMode('client'); router.push('/dashboard'); }
  }
  function openWorkspace(target: 'firm' | 'client') {
    setMode(target); setMenu(''); router.push(target === 'firm' ? '/firm' : '/dashboard');
  }
  function logout() { performance.clearMarks('hd-open-client'); clearToken(); router.replace('/login'); }
  if (!ready || blockedPage) return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <div className="max-w-lg rounded-lg border bg-white p-6 text-center shadow-sm" role={error ? 'alert' : 'status'}>
        <p className="font-semibold text-slate-800">{error ? 'Workspace unavailable' : 'Opening workspace...'}</p>
        <p className="mt-2 text-sm text-slate-600">{error || 'Validating your session and authorized companies.'}</p>
        {error && <button className="mt-4 rounded bg-emerald-700 px-4 py-2 text-sm text-white" onClick={() => setRefresh(x => x + 1)}>Retry</button>}
        <button className="ml-3 mt-4 text-sm text-slate-600 underline" onClick={logout}>Sign out</button>
      </div>
    </main>
  );
  const managesTeam = session?.memberships?.some(m=>m.role==='FIRM_PARTNER' && m.organization?.type==='ACCOUNTANT_FIRM' && m.organization.name==='ProBiz Consultants');
  const groups = (firmMode ? firmGroups : clientGroups).map(group => ({
    ...group,
    items: group.items.filter(i =>
      (i.href !== '/accountant' || managesTeam) && (i.href !== '/imports' || canImport)
    ),
  }));
  const pathOf = (href: string) => href.split('?')[0];
  const direct = groups.some(group => group.items.some(link => pathname === pathOf(link.href)));
  const matches = (href: string) => pathname === pathOf(href) || (!direct && pathname.startsWith(pathOf(href) + '/'));
  const currentItem = groups.flatMap(g => g.items).find(i => matches(i.href));
  const fiscalMonth = selectedBusiness?.fiscalYearStartMonth;
  const fiscalDay = selectedBusiness?.fiscalYearStartDay;
  const fiscalLabel = fiscalMonth && fiscalMonth >= 1 && fiscalMonth <= 12 && fiscalDay
    ? `FY starts ${fiscalDay} ${new Date(Date.UTC(2000, fiscalMonth - 1, 1)).toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}` : 'Accounting periods';
  return (
    <WorkspaceContext.Provider value={{ userId:session?.id||'', businesses, businessId: selected, selectedBusiness, firmAccess }}>
      <div className="hd-workspace min-h-screen text-slate-900">
        <header className="sticky top-0 z-40 border-b border-slate-200 bg-white shadow-sm">
          {isClientDemo(getToken()) && (
            <div className="bg-amber-100 px-4 py-1.5 text-center text-xs font-semibold text-amber-950">
              Client demo · Changes are shared with other testers. Use dummy data only.
            </div>
          )}
          <div className="hd-command flex flex-wrap items-center gap-x-5 gap-y-3 px-4 py-3 text-white lg:px-7">
            <Link prefetch={false} href={firmAccess ? '/firm' : '/dashboard'} className="flex shrink-0 items-center gap-2" aria-label="HisabDost home">
              <span className="grid h-8 w-8 place-items-center rounded-md bg-emerald-200 text-lg font-bold text-[#162c38]">H</span>
              <span><span className="block text-lg font-bold leading-5 tracking-tight">hisabdost.</span><span className="block text-[9px] uppercase tracking-[.2em] text-slate-300">Enterprise</span></span>
            </Link>
            <div className="hd-selection flex min-w-0 flex-1 flex-wrap items-center gap-3">
              {firmAccess && <div className="flex rounded-md border border-white/20 p-0.5 text-xs" aria-label="Workspace">
                <button type="button" onClick={() => openWorkspace('firm')} className={`rounded px-3 py-2 ${firmMode ? 'bg-white/[.15] font-semibold text-white' : 'text-slate-300'}`}>Firm</button>
                <button type="button" onClick={() => openWorkspace('client')} className={`rounded px-3 py-2 ${!firmMode ? 'bg-white/[.15] font-semibold text-white' : 'text-slate-300'}`}>Client books</button>
              </div>}
              <div className="min-w-[12rem] max-w-[20rem] flex-1">
                <label htmlFor="hd-client" className="block text-[9px] font-semibold uppercase tracking-widest text-slate-300">{firmMode ? 'Open client books' : 'Selected company'}</label>
                <select id="hd-client" value={firmMode ? '' : selected} disabled={pending} onChange={e => switchClient(e.target.value)} className="mt-0.5 w-full truncate rounded border border-white/20 bg-[#223c49] px-2 py-1.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-emerald-200">
                  <option value="">{firmMode ? 'Open a company…' : 'Select company'}</option>{businesses.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
              {selectedBusiness && !firmMode && <Link prefetch={false} href="/periods" title="Configured fiscal calendar; reports retain their own date filters" className="shrink-0 rounded border border-white/20 px-3 py-2 text-xs text-slate-100 hover:bg-white/10">{fiscalLabel}</Link>}
            </div>
            <div className="hd-tools ml-auto flex shrink-0 items-center gap-3 text-sm">
              <button type="button" className="hd-open-nav rounded border border-white/20 px-2 py-2 text-xs" aria-expanded={mobileNav} onClick={()=>showNav(!mobileNav)}>Menu</button>
              <Commands key={selected+pathname+firmMode} company={selected} firm={firmMode} routes={groups.flatMap(g=>g.items.map(item=>({...item,section:g.title})))}/>
              {selected && <Link prefetch={false} href={'/chat?from='+encodeURIComponent(groups.find(g=>g.items.some(i=>matches(i.href)))?.title||'Accounting')} className="font-semibold text-emerald-200 hover:text-white">AI Assistant</Link>}
              <span className="hidden max-w-[8rem] truncate text-slate-300 xl:inline" title={session?.name}>{session?.name}</span>
              <button type="button" onClick={logout} className="rounded border border-white/20 px-3 py-2 text-xs hover:bg-white/10">Sign out</button>
            </div>
          </div>
          <nav data-expanded={mobileNav} ref={navRef} aria-label="ERP modules" className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 lg:px-6">
            {groups.map(g => {
              const active = g.items.some(i => matches(i.href));
              return <div key={g.title} className="relative">
                {g.items.length === 1 ? <Link prefetch={false} href={g.items[0].href} className={`block border-b-2 px-3 py-3 text-sm ${active ? 'border-[#087c65] font-semibold text-[#087c65]' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>{g.title}</Link> : <>
                  <button type="button" aria-expanded={menu === g.title} onClick={() => setMenu(old => old === g.title ? '' : g.title)} className={`border-b-2 px-3 py-3 text-sm ${active || menu === g.title ? 'border-[#087c65] font-semibold text-[#087c65]' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>{g.title} <span aria-hidden="true" className="ml-1 text-[10px]">▾</span></button>
                  {menu === g.title && <div className={`hd-dropdown absolute top-full z-50 min-w-[12rem] rounded-md border border-slate-200 bg-white p-1.5 shadow-lg ${g.title === 'Setup' || g.title === 'Documents' ? 'right-0' : 'left-0'}`}>
                    {g.items.map(i => <Link key={i.href} href={i.href} prefetch={commonRoutes.has(i.href)} onMouseEnter={() => router.prefetch(i.href)} onFocus={() => router.prefetch(i.href)} onClick={() => setMenu('')} className={`block rounded px-3 py-2 text-sm hover:bg-slate-100 focus:bg-slate-100 ${matches(i.href) ? 'font-medium text-[#087c65]' : 'text-slate-700'}`}>{i.label}</Link>)}
                  </div>}
                </>}
              </div>;
            })}
          </nav>
        </header>
        <div className="border-b border-slate-200 bg-[#edf1f3] px-4 py-2 text-xs text-slate-600 lg:px-7"><span>{firmMode ? 'Firm workspace' : 'Client books'}</span><span className="mx-2 text-slate-400">/</span>{currentItem?.label || (pathname === '/chat' ? 'AI Assistant' : 'Workspace')}</div>
        <main className="mx-auto min-w-0 max-w-[1800px] px-4 py-5 lg:px-7 lg:py-6">
          {pending && !isFirmPage ? <p role="status" className="rounded border bg-white p-4 text-sm text-slate-600">Verifying selected company...</p> :
            <div key={isFirmPage ? 'firm' : `client:${selected}`} className="min-w-0">{children}</div>}
        </main>
      </div>
    </WorkspaceContext.Provider>
  );
}
