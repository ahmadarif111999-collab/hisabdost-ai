'use client';

import Link from 'next/link';
import { useWorkspace } from '@/components/AppShell';
import { ClientRequired } from '@/components/ClientRequired';

const groups = [
  {
    title: 'Invoices and vouchers',
    rows: [
      ['/orders', 'SO', 'Orders and drafts', 'Review, approve and convert commercial documents'],
      ['/invoices', 'CN', 'Sales return', 'Open the original invoice to review or post a credit note'],
      ['/purchases', 'DN', 'Purchase return', 'Open the original bill to review or post a debit note'],
      ['/invoices/new', 'SI', 'New sales invoice', 'Bill a customer'],
      ['/transactions/paid-sale', 'JE', 'Paid sale', 'Record cash, bank or wallet income without a credit invoice'],
      ['/purchases/new', 'PI', 'New supplier invoice', 'Record a purchase or supplier bill'],
      ['/expenses/new', 'EX', 'New expense voucher', 'Record a paid or payable expense'],
      ['/journal-voucher', 'JV', 'New journal voucher', 'Enter debits and credits directly'],
    ],
  },
  {
    title: 'Cash and bank',
    rows: [
      ['/treasury-voucher?type=BRV', 'BRV', 'Bank receipt', 'Receive money into a bank account'],
      ['/treasury-voucher?type=BPV', 'BPV', 'Bank payment', 'Pay a supplier or another account'],
      ['/treasury-voucher?type=CRV', 'CRV', 'Cash receipt', 'Receive cash'],
      ['/treasury-voucher?type=CPV', 'CPV', 'Cash payment', 'Pay in cash'],
      ['/treasury-voucher?type=CV', 'CV', 'Contra voucher', 'Transfer between cash and bank accounts'],
    ],
  },
  {
    title: 'Registers and documents',
    rows: [
      ['/invoices', 'SI', 'Sales invoices', 'Customer invoices and print copies'],
      ['/purchases', 'PI', 'Purchase register', 'Supplier bills and references'],
      ['/expenses', 'EX', 'Expense register', 'Expenses and supporting documents'],
      ['/journals', 'JE', 'Journal register', 'Review posted entries'],
      ['/cash-bank', 'CB', 'Cash and bank register', 'Review receipts and payments'],
      ['/documents', 'DOC', 'Document vault', 'Upload receipts and invoices'],
    ],
  },
];

export default function TransactionCentre() {
  const { selectedBusiness } = useWorkspace();
  return (
    <ClientRequired>
      <div className="space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Transaction centre</h1>
            <p className="mt-1 text-sm text-slate-600">Choose a voucher or open a register for {selectedBusiness?.name}.</p>
          </div>
          <Link href="/documents?missing=true" prefetch={false} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:border-emerald-600">
            Missing documents
          </Link>
        </header>
        <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
          {groups.map(({ title, rows }, section) => (
            <section key={title} className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
              <h2 className="border-b bg-slate-50 px-4 py-3 text-sm font-semibold text-slate-800">{title}</h2>
              <div className="divide-y divide-slate-100">
                {rows.map(([href, code, label, hint]) => (
                  <Link key={href} href={href} prefetch={section === 0 ? undefined : false}
                    className="group flex items-center gap-3 px-4 py-3 hover:bg-emerald-50 focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-emerald-700">
                    <span aria-hidden="true" className={section === 2
                      ? 'grid h-10 w-10 shrink-0 place-items-center rounded-md bg-slate-100 text-xs font-bold text-slate-600'
                      : 'grid h-10 w-10 shrink-0 place-items-center rounded-md bg-emerald-50 text-xs font-bold text-emerald-800'}>
                      {code}
                    </span>
                    <span className="min-w-0 grow">
                      <span className="block text-sm font-semibold group-hover:text-emerald-800">{label}</span>
                      <span className="mt-0.5 block text-xs text-slate-500">{hint}</span>
                    </span>
                    <span aria-hidden="true" className="text-slate-400 group-hover:text-emerald-700">→</span>
                  </Link>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </ClientRequired>
  );
}
