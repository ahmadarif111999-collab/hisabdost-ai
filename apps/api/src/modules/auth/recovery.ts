import { createHmac } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';

type Identity = { id: string; email: string; passwordHash: string };
const audience = 'hisabdost:individual-recovery';

// A recovery code is never a bearer session. Changing the credential invalidates
// every outstanding code for this identity without a migration or token store.
function recoveryKey(user: Identity) {
  const key = process.env.JWT_SECRET;
  if (!key) throw new Error('Signing key unavailable.');
  return createHmac('sha256', key).update(JSON.stringify([audience, user.id, user.email, user.passwordHash])).digest('hex');
}

// Called only by the private operator script after out-of-band identity verification.
export function issueRecoveryCode(user: Identity) {
  return new JwtService().sign({sub: user.id}, {
    audience, expiresIn: '15m', algorithm: 'HS256', secret: recoveryKey(user),
  });
}

export function validRecoveryCode(user: Identity, code: string) {
  try {
    const payload = new JwtService().verify(code, {
      audience, subject: user.id, algorithms: ['HS256'], secret: recoveryKey(user), maxAge: '15m',
    });
    return Number.isInteger(payload.exp);
  } catch {
    return false;
  }
}
