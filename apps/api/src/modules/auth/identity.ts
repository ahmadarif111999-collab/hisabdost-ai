import { PrismaClient } from '@prisma/client';

// Pre-beta imports may have retained whitespace or capitalization. Never guess
// between multiple matches or reinterpret literal '_' and '%' as patterns.
export async function matchingIdentities(db: Pick<PrismaClient, '$queryRaw'>, email: string) {
  return db.$queryRaw<Array<{ id: string; email: string; passwordHash: string }>>`
    SELECT "id", "email", "passwordHash" FROM "User"
    WHERE lower(btrim("email")) = lower(btrim(${email}))
    LIMIT 2
  `;
}
