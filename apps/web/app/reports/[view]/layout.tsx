import type { ReactNode } from 'react';

// Prebuild the five route shells. Data and permissions are loaded after sign-in.
export function generateStaticParams() {
  return ['centres', 'ledger', 'receivables', 'payables', 'statements'].map(view => ({ view }));
}

export default function ReportLayout({ children }: { children: ReactNode }) {
  return children;
}
