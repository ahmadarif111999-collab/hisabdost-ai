import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

type Account = { id: string; code: string; name: string; type: string; parentAccountId: string | null; isActive: boolean; requiresReview: boolean };
export function accountChain(accounts: Account[], id: string, firm: boolean) {
  return resolveChain(new Map(accounts.map(a => [a.id, a])), id, firm);
}

function resolveChain(map: ReadonlyMap<string, Account>, id: string, firm: boolean) {
  const first = map.get(id);
  const chain: Account[] = [];
  const seen = new Set<string>();
  let cursor = first;
  while (cursor) {
    if (seen.has(cursor.id) || !cursor.isActive || cursor.type !== first?.type) throw new BadRequestException('Choose an active company account with a valid hierarchy.');
    if (cursor.requiresReview && !firm) throw new ForbiddenException('A firm accountant must post accounts flagged for review.');
    seen.add(cursor.id);
    chain.push(cursor);
    if (!cursor.parentAccountId) return chain;
    cursor = map.get(cursor.parentAccountId);
  }
  throw new BadRequestException('Choose an active company account with a valid hierarchy.');
}
// Use the same eligibility rules for the read-only picker and for posting.
function eligibility(chain: Account[]) {
  const type = chain[0].type;
  const root = chain[chain.length - 1].code;
  return {
    purchase: type === 'EXPENSE' || (type === 'ASSET' && ['1200', '1500', '1600'].includes(root)),
    expense: type === 'EXPENSE',
    payable: type === 'LIABILITY' && root === '2000',
    paid: type === 'ASSET' && ['1000', '1010', '1020'].includes(root),
  };
}

export function purchaseOptions(accounts: Account[], firm: boolean) {
  const byId = new Map(accounts.map(a => [a.id, a]));
  return accounts.filter(a => a.isActive).map(({id, name, code, type, isActive, requiresReview}) => {
    let flags;
    try {
      flags = eligibility(resolveChain(byId, id, firm));
    } catch (error) {
      if (!(error instanceof BadRequestException || error instanceof ForbiddenException)) throw error;
      flags = { purchase: false, expense: false, payable: false, paid: false };
    }
    return { id, name, code, type, isActive, requiresReview, ...flags };
  });
}

export function purchaseCostAccount(accounts: Account[], id: string, kind: 'purchase' | 'expense', firm: boolean) {
  const chain = accountChain(accounts, id, firm), a = chain[0];
  if (!eligibility(chain)[kind]) {
    throw new BadRequestException('Choose an expense account or, for purchases, an approved inventory or fixed asset account.');
  }
  return a;
}
export function purchasePaymentAccount(accounts: Account[], id: string, mode: 'payable' | 'paid', firm: boolean) {
  const chain = accountChain(accounts, id, firm), a = chain[0];
  if (!eligibility(chain)[mode]) {
    throw new BadRequestException('Select a payable control account or a cash, bank or wallet account matching the payment mode.');
  }
  return a;
}
export function commercialAccountLabel(value: Prisma.JsonValue | null | undefined): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1 || !Array.isArray(value.lines)) return;
  const names = new Set<string>();
  for (const line of value.lines) {
    if (line && typeof line === 'object' && !Array.isArray(line) && typeof line.accountName === 'string') names.add(line.accountName);
  }
  return names.size ? [...names].join('; ') : undefined;
}
export function commercialReferenceKey(raw: string) { return raw.trim().normalize('NFKC').replace(/\s+/g,' ').toUpperCase(); }
