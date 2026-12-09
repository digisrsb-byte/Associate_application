/**
 * Synthetic fixture-cleanup tests (no live database).
 * Verifies optional-table teardown does not abort a transaction, and that
 * unrelated query failures still propagate.
 */
import { describe, expect, it, vi } from 'vitest';
import type pg from 'pg';
import {
  cleanupTwoOwnerOrganization,
  deleteScopedIfTableExists,
  publicTableExists,
  type DbClient,
  type DbPool,
  type PgAuthTwoOwnerFixture,
} from '../pg-auth/helpers/pgAuthFixtures.ts';

function queryResult(
  rows: Record<string, unknown>[] = [],
  rowCount?: number
): pg.QueryResult<Record<string, unknown>> {
  return {
    rows,
    rowCount: rowCount ?? rows.length,
    command: '',
    oid: 0,
    fields: [],
  };
}

function makeMockPool(options: {
  presentTables: Set<string>;
  failOnDeleteTables?: Set<string>;
}): {
  pool: DbPool;
  client: DbClient & { release: () => void; query: ReturnType<typeof vi.fn> };
  queries: { text: string; values?: unknown[] }[];
} {
  const queries: { text: string; values?: unknown[] }[] = [];

  const queryImpl = async (
    text: string,
    values?: unknown[]
  ): Promise<pg.QueryResult<Record<string, unknown>>> => {
    queries.push({ text, values });
    const t = text.replace(/\s+/g, ' ').trim();

    if (/to_regclass/i.test(t)) {
      const qualified = String(values?.[0] || '');
      const name = qualified.replace(/^public\./i, '');
      return queryResult([{ present: options.presentTables.has(name) }], 1);
    }

    if (/^DELETE FROM/i.test(t)) {
      const m = /^DELETE FROM\s+([a-z0-9_]+)/i.exec(t);
      const table = m?.[1] || '';
      if (options.failOnDeleteTables?.has(table)) {
        const err = new Error(`synthetic failure deleting ${table}`);
        (err as { code?: string }).code = 'XX000';
        throw err;
      }
      return queryResult([], 1);
    }

    if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(t)) {
      return queryResult([], 0);
    }

    throw new Error(`Unexpected query in fixture cleanup test: ${t}`);
  };

  const query = vi.fn(queryImpl);
  const client: DbClient & { release: () => void; query: typeof query } = {
    query,
    release: vi.fn(),
  };

  const pool: DbPool = {
    connect: async () => client,
  };

  return { pool, client, queries };
}

const fixture: PgAuthTwoOwnerFixture = {
  organizationId: '11111111-1111-4111-8111-111111111111',
  organizationName: 'Synthetic Fixture Org',
  ownerA: {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    email: 'owner-a@example.invalid',
    password: 'Synthetic-OwnerA-Pass!99',
  },
  ownerB: {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    email: 'owner-b@example.invalid',
    password: 'Synthetic-OwnerB-Pass!99',
  },
};

describe('pgAuthFixtures optional-table cleanup', () => {
  it('publicTableExists uses to_regclass and rejects unsafe names', async () => {
    const client: DbClient = {
      query: vi.fn(async (_text: string, values?: unknown[]) =>
        queryResult(
          [{ present: String(values?.[0]) === 'public.auth_otp_challenges' }],
          1
        )
      ),
    };
    await expect(publicTableExists(client, 'auth_otp_challenges')).resolves.toBe(
      true
    );
    await expect(publicTableExists(client, 'users;drop')).rejects.toThrow(
      /unsafe table name/i
    );
  });

  it('deleteScopedIfTableExists skips missing tables without running DELETE', async () => {
    const calls: string[] = [];
    const client: DbClient = {
      query: vi.fn(async (text: string, values?: unknown[]) => {
        calls.push(text);
        if (/to_regclass/i.test(text)) {
          return queryResult([{ present: false }], 1);
        }
        throw new Error('DELETE must not run when table is missing');
      }),
    };
    await expect(
      deleteScopedIfTableExists(
        client,
        'auth_otp_challenges',
        'DELETE FROM auth_otp_challenges WHERE user_id = ANY($1::uuid[])',
        [['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']]
      )
    ).resolves.toBe('skipped_missing');
    expect(calls.some((c) => /DELETE FROM auth_otp_challenges/i.test(c))).toBe(
      false
    );
  });

  it('deleteScopedIfTableExists runs DELETE when table exists and propagates errors', async () => {
    const clientOk: DbClient = {
      query: vi.fn(async (text: string) => {
        if (/to_regclass/i.test(text)) {
          return queryResult([{ present: true }], 1);
        }
        return queryResult([], 2);
      }),
    };
    await expect(
      deleteScopedIfTableExists(
        clientOk,
        'auth_otp_challenges',
        'DELETE FROM auth_otp_challenges WHERE user_id = ANY($1::uuid[])',
        [['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']]
      )
    ).resolves.toBe('deleted');

    const clientFail: DbClient = {
      query: vi.fn(async (text: string) => {
        if (/to_regclass/i.test(text)) {
          return queryResult([{ present: true }], 1);
        }
        throw Object.assign(new Error('permission denied'), { code: '42501' });
      }),
    };
    await expect(
      deleteScopedIfTableExists(
        clientFail,
        'auth_otp_challenges',
        'DELETE FROM auth_otp_challenges WHERE user_id = ANY($1::uuid[])',
        [['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']]
      )
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('cleanup skips optional auth tables when absent and still deletes core rows', async () => {
    const { pool, queries } = makeMockPool({
      presentTables: new Set([
        // Core tables always "present" for DELETE path — existence not checked.
      ]),
    });

    await cleanupTwoOwnerOrganization(pool, fixture);

    const deletes = queries
      .filter((q) => /^DELETE FROM/i.test(q.text.trim()))
      .map((q) => /^DELETE FROM\s+([a-z0-9_]+)/i.exec(q.text.trim())?.[1]);

    expect(deletes).toContain('gst_filings');
    expect(deletes).toContain('password_reset_challenges');
    expect(deletes).toContain('sessions');
    expect(deletes).toContain('users');
    expect(deletes).toContain('organizations');
    expect(deletes).not.toContain('auth_otp_challenges');
    expect(deletes).not.toContain('auth_recovery_tickets');
    expect(deletes).not.toContain('auth_audit_events');
    expect(deletes).not.toContain('custom_field_values');
    expect(deletes).not.toContain('others_works');

    // Scoped to fixture owner ids / org id only.
    const userDelete = queries.find((q) =>
      /DELETE FROM users WHERE id = ANY/i.test(q.text)
    );
    expect(userDelete?.values?.[0]).toEqual([
      fixture.ownerA.id,
      fixture.ownerB.id,
    ]);
  });

  it('cleanup deletes optional auth tables when present', async () => {
    const { pool, queries } = makeMockPool({
      presentTables: new Set([
        'auth_otp_challenges',
        'auth_recovery_tickets',
        'auth_audit_events',
        'others_works',
        'custom_field_values',
        'custom_record_state',
        'custom_field_periods',
        'custom_field_definitions',
      ]),
    });

    await cleanupTwoOwnerOrganization(pool, fixture);

    const deletes = queries
      .filter((q) => /^DELETE FROM/i.test(q.text.trim()))
      .map((q) => /^DELETE FROM\s+([a-z0-9_]+)/i.exec(q.text.trim())?.[1]);

    expect(deletes).toContain('auth_otp_challenges');
    expect(deletes).toContain('auth_recovery_tickets');
    expect(deletes).toContain('auth_audit_events');
    expect(deletes).toContain('others_works');
    expect(deletes).toContain('custom_field_definitions');
  });

  it('cleanup does not swallow unrelated DELETE failures', async () => {
    const { pool } = makeMockPool({
      presentTables: new Set(['auth_otp_challenges']),
      failOnDeleteTables: new Set(['sessions']),
    });

    await expect(cleanupTwoOwnerOrganization(pool, fixture)).rejects.toThrow(
      /synthetic failure deleting sessions/i
    );
  });
});

void vi;
