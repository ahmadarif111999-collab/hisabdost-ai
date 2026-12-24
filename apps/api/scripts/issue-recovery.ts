import { PrismaClient } from '@prisma/client';
import { writeFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { matchingIdentities } from '../src/modules/auth/identity';
import { issueRecoveryCode } from '../src/modules/auth/recovery';

// Never invoke automatically, from a request, or in CI. No user data is updated.
async function main() {
  const email = process.env.VERIFIED_RECOVERY_EMAIL?.trim().toLowerCase();
  const dest = process.env.PRIVATE_RECOVERY_FILE;
  if (process.env.CI || process.env.VERCEL || !email || !dest || !isAbsolute(dest) ||
      !relative(resolve(__dirname, '../../..'), dest).startsWith('..' + require('node:path').sep)) {
    throw new Error();
  }
  const prisma = new PrismaClient();
  try {
    const [user, duplicate] = await matchingIdentities(prisma, email);
    if (!user || duplicate) throw new Error();
    await writeFile(dest,issueRecoveryCode(user),{flag:'wx',mode:0o600});
    console.log('One private code created. It expires in 15 minutes.');
  } finally {
    await prisma.$disconnect();
  }
}
main().catch(() => {
  console.error('Code not issued. Check identity, private destination and operator configuration.');
  process.exitCode = 1;
});
