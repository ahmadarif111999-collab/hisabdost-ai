'use client';

import { useId, useMemo, useState } from 'react';
import { Input, Select } from '@/components/Card';

type AccountOption = { id: string; code: string; name: string; type?: string };
export function AccountSelector({ accounts, value, onChange, valueField = 'id', emptyLabel, disabled = false, label = 'Account head' }: {
  accounts: AccountOption[]; value: string; onChange: (value: string) => void;
  valueField?: 'id' | 'code'; emptyLabel?: string; disabled?: boolean; label?: string;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const matches = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return accounts.filter(a => terms.every(term => `${a.code} ${a.name} ${a.type || ''}`.toLowerCase().includes(term)));
  }, [accounts, query]);
  const selected = useMemo(() => accounts.find(a => a[valueField] === value), [accounts, value, valueField]);
  const choices = useMemo(() => {
    const visible = selected && !matches.includes(selected) ? [selected, ...matches] : matches;
    return visible.map(a => <option key={a.id} value={a[valueField]}>{a.code} — {a.name}{a.type ? ` (${a.type})` : ''}</option>);
  }, [matches, selected, valueField]);
  return <div className="min-w-0 space-y-1.5">
    <label htmlFor={`${id}-search`} className="block text-xs font-medium text-slate-600">Search {label.toLowerCase()}</label>
    <Input id={`${id}-search`} type="search" autoComplete="off" placeholder="Type account name or code..." value={query} onChange={e => setQuery(e.target.value)} disabled={disabled} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); if(query.trim() && matches.length === 1){onChange(matches[0][valueField]); setQuery('');} } }} />
    <Select aria-label={label} value={value} disabled={disabled || (!accounts.length && emptyLabel === undefined)} onChange={e => { onChange(e.target.value); setQuery(''); }}>
      {emptyLabel !== undefined ? <option value="">{emptyLabel}</option> : !selected ? <option value="" disabled>Select an account</option> : null}
      {choices}
    </Select>
    {query.trim() && <p role="status" className="text-xs text-slate-500">{matches.length ? `${matches.length} matching account${matches.length === 1 ? '' : 's'}` : 'No matching accounts. Clear the search to see all heads.'}{selected && !matches.includes(selected) ? ' Current selection retained.' : ''}</p>}
  </div>;
}
