import type { TenantDbProvider } from '@nit/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUDIT_WAIT_MS, SignInAudit } from './sign-in-audit.service.js';

const officer = { id: 'acc_1', municipalityId: 'mun_1' };
const auditWith = (forMunicipality: () => Promise<unknown>) => {
  const spy = vi.fn(forMunicipality);
  return { audit: new SignInAudit({ forMunicipality: spy } as unknown as TenantDbProvider), spy };
};

describe('SignInAudit', () => {
  afterEach(() => vi.useRealTimers());

  it('lets the sign-in go on when the municipality database is down', async () => {
    const { audit } = auditWith(() => Promise.reject(new Error('database down')));
    await expect(audit.record(officer, 'staff.signed_in')).resolves.toBeUndefined();
  });

  it('stops waiting when the municipality database hangs', async () => {
    vi.useFakeTimers();
    const { audit } = auditWith(() => new Promise(() => undefined));
    let done = false;
    const recording = audit.record(officer, 'staff.signed_in').then(() => (done = true));
    await vi.advanceTimersByTimeAsync(AUDIT_WAIT_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await recording;
    expect(done).toBe(true);
  });

  it('writes nothing for the platform admin, who has no municipality', async () => {
    const { audit, spy } = auditWith(() => Promise.reject(new Error('not reached')));
    await audit.record({ id: 'acc_2', municipalityId: null }, 'staff.signed_in');
    expect(spy).not.toHaveBeenCalled();
  });
});
