import type { BusinessMember } from '@prisma/client';
import type { PartyKind } from '../../common/party-master.util';

export const directoryGrants = {
  CUSTOMER_EDIT: 'Create, edit and deactivate customers',
  VENDOR_EDIT: 'Create, edit and deactivate vendors',
  CENTRE_EDIT: 'Manage company cost centres and import selected templates',
};
type Grant = keyof typeof directoryGrants;
type Client = Pick<BusinessMember, 'role' | 'status' | 'extraAccess'>;
export function partyGrant(kind: PartyKind): Grant {
  return kind === 'customer' ? 'CUSTOMER_EDIT' : 'VENDOR_EDIT';
}

// The caller resolves the active company and user again inside the write transaction.
export function clientCanEdit(member: Client | null, grant: Grant) {
  if (!member || member.status !== 'active') return false;
  return member.role === 'CLIENT_OWNER' || member.role === 'CLIENT_MANAGER' ||
    (['CLIENT_STAFF','CLIENT_ASSIGNED'].includes(member.role) && member.extraAccess.includes(grant));
}
