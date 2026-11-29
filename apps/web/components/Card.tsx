import clsx from 'clsx';

export function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={clsx('rounded-lg border border-slate-200 bg-white p-5 shadow-sm', className)}>{children}</div>;
}

export function Button({ children, className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button className={clsx('rounded-md bg-brand-600 px-4 py-2.5 font-medium text-white hover:bg-brand-700 disabled:opacity-50', className)} {...props}>{children}</button>;
}

export function Input({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className={clsx('w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 outline-none focus:border-brand-600', className)} {...props} />;
}

export function Select({ className, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={clsx('w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 outline-none focus:border-brand-600', className)} {...props} />;
}
