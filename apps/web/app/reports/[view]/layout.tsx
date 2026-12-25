import type { ReactNode } from 'react';

// Prebuild the route shells. Data and permissions are loaded after sign-in.
export function generateStaticParams() {
  return ['centres', 'ledger', 'receivables', 'payables', 'statements', 'workpapers'].map(view => ({ view }));
}

export default function ReportLayout({ children }: { children: ReactNode }) {
  return children;
}
