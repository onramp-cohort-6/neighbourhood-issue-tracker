import { Logger } from '@nestjs/common';
import { DrizzleQueryError, type MainDb, type TenantDbProvider } from '@nit/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MunicipalitiesRepository } from './municipalities.repository.js';

const WORDS = 'the hole is in front of my house';

describe('MunicipalitiesRepository.forEachActive', () => {
  afterEach(() => vi.restoreAllMocks());

  it('logs what the database said about a failed query, never its values, and goes on', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const active = [{ id: 'mun_a' }, { id: 'mun_b' }];
    const mainDb = { select: () => ({ from: () => ({ where: async () => active }) }) };
    const tenants = { forMunicipality: async () => ({}) };
    const repository = new MunicipalitiesRepository(
      mainDb as unknown as MainDb,
      tenants as unknown as TenantDbProvider,
    );

    const outcome = await repository.forEachActive(async (_db, id) => {
      if (id === 'mun_b') return 'done';
      throw new DrizzleQueryError(
        'update "issue" set "description_en" = $1',
        [WORDS],
        new Error('connection terminated'),
      );
    });

    expect(outcome).toEqual({
      results: [{ municipalityId: 'mun_b', value: 'done' }],
      failed: ['mun_a'],
    });
    const line = String(warn.mock.calls[0]?.[0]);
    expect(line).toContain('mun_a: skipped');
    expect(line).toContain('connection terminated');
    expect(line).not.toContain(WORDS);
  });
});
