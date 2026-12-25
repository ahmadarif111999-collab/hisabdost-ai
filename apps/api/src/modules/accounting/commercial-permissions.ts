import {assignedGrant} from '../../common/auth/action-access';
import type {BusinessesService} from '../businesses/businesses.service';

const firmRoles = ['OWNER','ADMIN','ACCOUNTANT','FIRM_OWNER','FIRM_PARTNER','FIRM_MANAGER','FIRM_ACCOUNTANT','SUPER_ADMIN'];
export function commercialPermissions(access: Pick<Awaited<ReturnType<BusinessesService['getVoucherAccess']>>, 'firmMembership' | 'clientMembership'>,kind?:string) {
  const firm = !!access.firmMembership && firmRoles.includes(access.firmMembership.role);
  const codes=kind?[kind==='purchase'?'BUY':'EXPENSE']:['BUY','EXPENSE'];
  return { firm, canPost: firm || codes.some(k=>assignedGrant(access.clientMembership,k)) || !!access.clientMembership && ['CLIENT_OWNER','CLIENT_MANAGER'].includes(access.clientMembership.role) };
}
