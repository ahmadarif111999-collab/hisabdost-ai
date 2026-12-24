type TreasuryAccount = { id: string; code: string; type: string; parentAccountId: string | null };
export type TreasuryKind = 'cash' | 'bank' | 'wallet';
// Classify by approved chart hierarchy, never by arbitrary name matching for posting.
export function treasuryKind(accounts: TreasuryAccount[], id: string,
  byId: ReadonlyMap<string, TreasuryAccount> = new Map(accounts.map(a => [a.id,a]))): TreasuryKind | null {
  const seen = new Set<string>();
  let current = byId.get(id);
  while (current && current.type === 'ASSET' && !seen.has(current.id)) {
    if (current.code === '1000') return 'cash';
    if (current.code === '1010') return 'bank';
    if (current.code === '1020') return 'wallet';
    seen.add(current.id);
    current = current.parentAccountId ? byId.get(current.parentAccountId) : undefined;
  }
  return null;
}
