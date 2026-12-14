import { describe, expect, it } from 'vitest';
import { UNKNOWN_ACCOUNT_HASH, hashPassword, needsRehash, verifyPassword } from './password.js';

describe('password hashing', () => {
  it('verifies the right password and refuses a wrong one', async () => {
    const hash = await hashPassword('correct horse battery');
    await expect(verifyPassword('correct horse battery', hash)).resolves.toBe(true);
    await expect(verifyPassword('correct horse battery!', hash)).resolves.toBe(false);
  });

  it('salts every hash', async () => {
    expect(await hashPassword('same')).not.toBe(await hashPassword('same'));
  });

  it('treats differently composed but equal Unicode as the same password', async () => {
    const hash = await hashPassword('café');
    await expect(verifyPassword('café', hash)).resolves.toBe(true);
  });

  it('refuses malformed hashes and the placeholder for unknown accounts', async () => {
    await expect(verifyPassword('anything', 'not-a-hash')).resolves.toBe(false);
    await expect(verifyPassword('anything', UNKNOWN_ACCOUNT_HASH)).resolves.toBe(false);
  });

  it('asks for a rehash only when the cost changed', async () => {
    expect(needsRehash(await hashPassword('x'))).toBe(false);
    expect(needsRehash('scrypt$1024$8$1$salt$hash')).toBe(true);
  });
});
