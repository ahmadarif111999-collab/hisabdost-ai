import { Prisma } from '@prisma/client';

// System carry-forwards are snapshots of earlier posted history, not new movements.
// Manual opening journals and genuine year-end closing entries remain in the books.
export const balanceJournalFilter: Prisma.JournalEntryWhereInput = {
  status: 'POSTED',
  NOT: { sourceType: 'opening_balance', isSystemGenerated: true },
};
