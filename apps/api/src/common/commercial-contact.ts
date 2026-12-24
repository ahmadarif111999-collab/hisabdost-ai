import { Prisma } from '@prisma/client';
import { ConflictException } from '@nestjs/common';

type Party = {
  id: string; name: string; code: string|null; address: string|null;
  email: string|null; phone: string|null; contactPerson: string|null;
};

export function commercialContact(business: {name:string; legalName:string|null; baseCurrency:string}, party: Party|null) {
  return {
    version: 1,
    company: {name: business.legalName || business.name, currency: business.baseCurrency},
    party: party ? {
      id: party.id, name: party.name, code: party.code, address: party.address,
      email: party.email, phone: party.phone, contactPerson: party.contactPerson,
    } : null,
  };
}

// Absence is expected on older records. An inconsistent stored identity must
// never silently become a different party or be used for delivery.
export function readCommercialContact(data: Prisma.JsonValue | undefined, partyId: string|null) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !('contactAtPosting' in data)) return null;
  const contact = data.contactAtPosting as ReturnType<typeof commercialContact> | null;
  const party = contact?.party;
  if (contact?.version !== 1 || typeof contact.company?.name !== 'string' || typeof contact.company.currency !== 'string' ||
      (partyId === null ? party !== null :
        !party || party.id !== partyId || typeof party.name !== 'string' ||
        [party.code,party.address,party.email,party.phone,party.contactPerson].some(v=>v!==null && typeof v!=='string'))) {
    throw new ConflictException('Stored billing details require review. Contact the accounting firm.');
  }
  return contact;
}
