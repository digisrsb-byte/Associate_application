import { afterEach, describe, expect, it, vi } from 'vitest';
import dotenv from 'dotenv';
import {
  assertE2eHasNoDatabase,
  buildE2eServerEnv,
  findE2eDatabaseViolations,
  findExplicitPostgresBackends,
  isE2eIsolation,
} from '../../scripts/e2e-db-guard.mjs';
import { getPool } from '../../src/db/pool.ts';

// Fake, obviously non-real connection string used only to prove it is never echoed.
const FAKE_URL = 'postgresql://fake_user:fake-secret-pw@db.invalid:5432/fake_db';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('E2E database guard — detection', () => {
  it('recognises E2E_ISOLATION=1/true only', () => {
    expect(isE2eIsolation({ E2E_ISOLATION: '1' })).toBe(true);
    expect(isE2eIsolation({ E2E_ISOLATION: 'TRUE' })).toBe(true);
    expect(isE2eIsolation({ E2E_ISOLATION: '' })).toBe(false);
    expect(isE2eIsolation({ E2E_ISOLATION: '0' })).toBe(false);
    expect(isE2eIsolation({})).toBe(false);
  });

  it('flags PostgreSQL for AUTH_BACKEND and BUSINESS_DATA_BACKEND', () => {
    expect(findExplicitPostgresBackends({ AUTH_BACKEND: 'postgres' })).toEqual([
      'AUTH_BACKEND is PostgreSQL',
    ]);
    expect(
      findExplicitPostgresBackends({ BUSINESS_DATA_BACKEND: ' PostgreSQL ' })
    ).toEqual(['BUSINESS_DATA_BACKEND is PostgreSQL']);
    expect(
      findExplicitPostgresBackends({
        AUTH_BACKEND: 'postgres',
        BUSINESS_DATA_BACKEND: 'postgres',
      })
    ).toHaveLength(2);
  });

  it('accepts json / unset backends', () => {
    expect(
      findExplicitPostgresBackends({
        AUTH_BACKEND: 'json',
        BUSINESS_DATA_BACKEND: '',
      })
    ).toEqual([]);
    expect(findExplicitPostgresBackends({})).toEqual([]);
  });

  it('treats any non-blank DATABASE_URL as a violation', () => {
    expect(findE2eDatabaseViolations({ DATABASE_URL: FAKE_URL })).toEqual([
      'DATABASE_URL is set',
    ]);
    expect(findE2eDatabaseViolations({ DATABASE_URL: '   ' })).toEqual([]);
    expect(findE2eDatabaseViolations({ DATABASE_URL: '' })).toEqual([]);
  });
});

describe('E2E database guard — assertE2eHasNoDatabase', () => {
  it('is a no-op outside E2E isolation (normal dev/prod keep PostgreSQL)', () => {
    expect(() =>
      assertE2eHasNoDatabase({
        AUTH_BACKEND: 'postgres',
        BUSINESS_DATA_BACKEND: 'postgres',
        DATABASE_URL: FAKE_URL,
      })
    ).not.toThrow();
  });

  it.each([
    [{ AUTH_BACKEND: 'postgres' }, /AUTH_BACKEND is PostgreSQL/],
    [{ BUSINESS_DATA_BACKEND: 'postgres' }, /BUSINESS_DATA_BACKEND is PostgreSQL/],
    [{ DATABASE_URL: FAKE_URL }, /DATABASE_URL is set/],
  ])('refuses under E2E isolation: %o', (extra, message) => {
    expect(() =>
      assertE2eHasNoDatabase({ E2E_ISOLATION: '1', ...extra })
    ).toThrow(message);
  });

  it('never echoes connection strings or passwords in the error', () => {
    try {
      assertE2eHasNoDatabase({ E2E_ISOLATION: '1', DATABASE_URL: FAKE_URL });
      throw new Error('should have thrown');
    } catch (err) {
      const text = String((err as Error).message);
      expect(text).not.toContain('fake-secret-pw');
      expect(text).not.toContain('fake_user');
      expect(text).not.toContain('db.invalid');
    }
  });

  it('passes for an isolated JSON configuration', () => {
    expect(() =>
      assertE2eHasNoDatabase({
        E2E_ISOLATION: '1',
        AUTH_BACKEND: 'json',
        BUSINESS_DATA_BACKEND: 'json',
        DATABASE_URL: '',
      })
    ).not.toThrow();
  });
});

describe('E2E database guard — launcher environment', () => {
  it('refuses to build an environment when PostgreSQL is explicitly selected', () => {
    expect(() =>
      buildE2eServerEnv({ AUTH_BACKEND: 'postgres' }, { dataDir: 'x/data-e2e' })
    ).toThrow(/refuses to start/);
    expect(() =>
      buildE2eServerEnv(
        { BUSINESS_DATA_BACKEND: 'postgresql' },
        { dataDir: 'x/data-e2e' }
      )
    ).toThrow(/refuses to start/);
  });

  it('pins JSON backends, blanks every database variable and keeps isolation on', () => {
    const env = buildE2eServerEnv(
      {
        PATH: '/bin',
        DATABASE_URL: FAKE_URL,
        AUTH_ORGANIZATION_ID: 'org-id',
        PG_AUTH_TEST_DATABASE_URL: FAKE_URL,
        PG_AUTH_TEST_ADMIN_URL: FAKE_URL,
      },
      { dataDir: 'C:/repo/data-e2e' }
    );
    expect(env.AUTH_BACKEND).toBe('json');
    expect(env.BUSINESS_DATA_BACKEND).toBe('json');
    expect(env.DATABASE_URL).toBe('');
    expect(env.AUTH_ORGANIZATION_ID).toBe('');
    expect(env.PG_AUTH_TEST_DATABASE_URL).toBe('');
    expect(env.PG_AUTH_TEST_ADMIN_URL).toBe('');
    expect(env.E2E_ISOLATION).toBe('1');
    expect(env.DATA_DIR).toBe('C:/repo/data-e2e');
    expect(env.PATH).toBe('/bin');
    // The environment the server will see is itself guard-clean.
    expect(findE2eDatabaseViolations(env)).toEqual([]);
  });

  it('a defined-but-empty DATABASE_URL is NOT overridden by a dev .env (dotenv semantics)', () => {
    const childEnv: Record<string, string> = buildE2eServerEnv(
      { DATABASE_URL: FAKE_URL },
      { dataDir: 'x/data-e2e' }
    ) as Record<string, string>;
    // Simulate `import 'dotenv/config'` reading a dev .env that points at a database.
    const devDotenv = dotenv.parse(
      `DATABASE_URL=${FAKE_URL}\nAUTH_BACKEND=postgres\nBUSINESS_DATA_BACKEND=postgres\n`
    );
    dotenv.populate(childEnv, devDotenv, { override: false });
    expect(childEnv.DATABASE_URL).toBe('');
    expect(childEnv.AUTH_BACKEND).toBe('json');
    expect(childEnv.BUSINESS_DATA_BACKEND).toBe('json');
    expect(findE2eDatabaseViolations(childEnv)).toEqual([]);
  });
});

describe('E2E database guard — connection pool', () => {
  it('getPool() throws under E2E isolation even when DATABASE_URL is set', () => {
    vi.stubEnv('E2E_ISOLATION', '1');
    vi.stubEnv('DATABASE_URL', FAKE_URL);
    expect(() => getPool()).toThrow(/forbids PostgreSQL connections/);
    try {
      getPool();
    } catch (err) {
      expect(String((err as Error).message)).not.toContain('fake-secret-pw');
    }
  });
});
