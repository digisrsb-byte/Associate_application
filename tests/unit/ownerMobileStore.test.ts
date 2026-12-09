import { describe, expect, it, vi } from 'vitest';
import {
  DuplicateMobileError,
  findOwnerByVerifiedMobile,
  getOwnerMobileStatus,
  setVerifiedOwnerMobile,
  updateOwnerLoginEmail,
} from '../../src/db/ownerMobileStore.ts';
import type { DbPool } from '../../src/db/passwordResetStore.ts';

const ORG = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const USER = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

function mockPool(result: { rowCount: number; rows: Record<string, unknown>[] }) {
  const release = vi.fn();
  const query = vi.fn(async () => result);
  const pool = {
    connect: async () => ({ query, release }),
  } as unknown as DbPool;
  return { pool, query, release };
}

describe('ownerMobileStore', () => {
  it('returns null for blank mobile lookup without querying', async () => {
    const connect = vi.fn();
    const pool = { connect } as unknown as DbPool;
    expect(await findOwnerByVerifiedMobile(pool, ORG, '  ')).toBeNull();
    expect(connect).not.toHaveBeenCalled();
  });

  it('finds a verified owner by mobile E.164', async () => {
    const { pool, release } = mockPool({
      rowCount: 1,
      rows: [
        {
          id: USER,
          email: 'Owner@Example.com',
          password_salt: 'salt',
          password_hash: 'hash',
        },
      ],
    });
    const row = await findOwnerByVerifiedMobile(pool, ORG, '+919876543210');
    expect(row).toEqual({
      id: USER,
      email: 'owner@example.com',
      passwordSalt: 'salt',
      passwordHash: 'hash',
    });
    expect(release).toHaveBeenCalled();
  });

  it('reports verified status only when both mobile and verified_at exist', async () => {
    const verified = mockPool({
      rowCount: 1,
      rows: [{ mobile_e164: '+919876543210', mobile_verified_at: '2026-01-01' }],
    });
    expect(await getOwnerMobileStatus(verified.pool, USER)).toEqual({
      mobileE164: '+919876543210',
      verified: true,
    });

    const unverified = mockPool({
      rowCount: 1,
      rows: [{ mobile_e164: '+919876543210', mobile_verified_at: null }],
    });
    expect(await getOwnerMobileStatus(unverified.pool, USER)).toEqual({
      mobileE164: '+919876543210',
      verified: false,
    });
  });

  it('maps unique-violation on mobile set to DuplicateMobileError', async () => {
    const release = vi.fn();
    const pool = {
      connect: async () => ({
        query: async () => {
          const err = Object.assign(new Error('duplicate'), { code: '23505' });
          throw err;
        },
        release,
      }),
    } as unknown as DbPool;
    await expect(
      setVerifiedOwnerMobile(pool, USER, '+919876543210')
    ).rejects.toBeInstanceOf(DuplicateMobileError);
    expect(release).toHaveBeenCalled();
  });

  it('rejects invalid email updates before writing', async () => {
    const connect = vi.fn();
    const pool = { connect } as unknown as DbPool;
    await expect(updateOwnerLoginEmail(pool, USER, 'not-an-email')).rejects.toThrow(
      /valid email/i
    );
    expect(connect).not.toHaveBeenCalled();
  });

  it('updates login email and returns normalized value', async () => {
    const { pool, query } = mockPool({
      rowCount: 1,
      rows: [{ id: USER, email: 'new.owner@example.com' }],
    });
    const out = await updateOwnerLoginEmail(pool, USER, '  New.Owner@Example.com ');
    expect(out).toEqual({ id: USER, email: 'new.owner@example.com' });
    expect(query).toHaveBeenCalled();
  });
});
