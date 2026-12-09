import { describe, expect, it, vi, beforeEach } from 'vitest';
import { hashSecret } from '../../authCrypto.ts';
import {
  OTP_MAX_ATTEMPTS,
  OtpStoreError,
  createOtpChallenge,
  createRecoveryTicket,
  getPendingMobileForChallenge,
  invalidateUnconsumedOtpChallenges,
  resetPendingMobileColumnProbeForTests,
  verifyOtpChallenge,
} from '../../src/db/otpChallengeStore.ts';
import type { DbPool } from '../../src/db/passwordResetStore.ts';

type QueryCall = { text: string; values?: unknown[] };

function createMockPool(handler: (call: QueryCall) => {
  rowCount: number;
  rows: Record<string, unknown>[];
}): { pool: DbPool; calls: QueryCall[]; release: ReturnType<typeof vi.fn> } {
  const calls: QueryCall[] = [];
  const release = vi.fn();
  const client = {
    query: vi.fn(async (text: string, values?: unknown[]) => {
      const call = { text, values };
      calls.push(call);
      if (/^\s*(BEGIN|COMMIT|ROLLBACK)\s*$/i.test(text)) {
        return { rowCount: 0, rows: [] };
      }
      return handler(call);
    }),
    release,
  };
  return {
    pool: { connect: async () => client } as unknown as DbPool,
    calls,
    release,
  };
}

const USER = '11111111-1111-1111-1111-111111111111';

describe('otpChallengeStore (mocked DB)', () => {
  beforeEach(() => {
    resetPendingMobileColumnProbeForTests();
  });

  it('createOtpChallenge inserts salted hash and returns six-digit OTP', async () => {
    const { pool, calls } = createMockPool((call) => {
      if (/INSERT INTO auth_otp_challenges/i.test(call.text)) {
        return {
          rowCount: 1,
          rows: [
            {
              id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
              expires_at: new Date(Date.now() + 60_000).toISOString(),
            },
          ],
        };
      }
      return { rowCount: 1, rows: [] };
    });

    const result = await createOtpChallenge(pool, USER, 'password_recovery');
    expect(result.otp).toMatch(/^\d{6}$/);
    expect(result.challengeId).toBeTruthy();
    const insert = calls.find((c) => /INSERT INTO auth_otp_challenges/i.test(c.text));
    expect(insert?.values?.[2]).toBeTruthy(); // salt
    expect(insert?.values?.[3]).toBeTruthy(); // hash
    expect(insert?.values).not.toContain(result.otp);
  });

  it('createOtpChallenge falls back when pending_mobile column is missing', async () => {
    let attempts = 0;
    const { pool, calls } = createMockPool((call) => {
      if (/pending_mobile_e164/i.test(call.text) && /INSERT/i.test(call.text)) {
        attempts++;
        const err = Object.assign(new Error('undefined_column'), { code: '42703' });
        throw err;
      }
      if (/INSERT INTO auth_otp_challenges/i.test(call.text)) {
        return {
          rowCount: 1,
          rows: [
            {
              id: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
              expires_at: new Date(Date.now() + 60_000).toISOString(),
            },
          ],
        };
      }
      return { rowCount: 1, rows: [] };
    });

    const result = await createOtpChallenge(
      pool,
      USER,
      'mobile_verify',
      '+919876543210'
    );
    expect(result.otp).toMatch(/^\d{6}$/);
    expect(attempts).toBeGreaterThanOrEqual(1);
    expect(
      calls.some(
        (c) =>
          /INSERT INTO auth_otp_challenges/i.test(c.text) &&
          !/pending_mobile_e164/i.test(c.text)
      )
    ).toBe(true);
  });

  it('verifyOtpChallenge accepts a valid code and consumes the challenge', async () => {
    const otp = '482913';
    const { salt, hash } = hashSecret(otp);
    const { pool, calls } = createMockPool((call) => {
      if (/FROM auth_otp_challenges/i.test(call.text)) {
        return {
          rowCount: 1,
          rows: [
            {
              id: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
              code_salt: salt,
              code_hash: hash,
              expires_at: new Date(Date.now() + 60_000).toISOString(),
              attempt_count: 0,
              max_attempts: OTP_MAX_ATTEMPTS,
            },
          ],
        };
      }
      return { rowCount: 1, rows: [] };
    });

    await verifyOtpChallenge(pool, USER, 'password_recovery', otp);
    expect(
      calls.some(
        (c) =>
          /UPDATE auth_otp_challenges SET consumed_at/i.test(c.text)
      )
    ).toBe(true);
  });

  it('verifyOtpChallenge rejects non-six-digit input without DB work', async () => {
    const connect = vi.fn();
    const pool = { connect } as unknown as DbPool;
    await expect(
      verifyOtpChallenge(pool, USER, 'password_recovery', '12')
    ).rejects.toMatchObject({ code: 'invalid' });
    expect(connect).not.toHaveBeenCalled();
  });

  it('verifyOtpChallenge marks expired challenges and throws expired', async () => {
    const otp = '123456';
    const { salt, hash } = hashSecret(otp);
    const { pool } = createMockPool((call) => {
      if (/FROM auth_otp_challenges/i.test(call.text)) {
        return {
          rowCount: 1,
          rows: [
            {
              id: 'ffffffff-ffff-ffff-ffff-ffffffffffff',
              code_salt: salt,
              code_hash: hash,
              expires_at: new Date(Date.now() - 1000).toISOString(),
              attempt_count: 0,
              max_attempts: OTP_MAX_ATTEMPTS,
            },
          ],
        };
      }
      return { rowCount: 1, rows: [] };
    });
    await expect(
      verifyOtpChallenge(pool, USER, 'password_recovery', otp)
    ).rejects.toBeInstanceOf(OtpStoreError);
  });

  it('invalidateUnconsumedOtpChallenges returns updated row count', async () => {
    const { pool } = createMockPool(() => ({ rowCount: 2, rows: [] }));
    await expect(
      invalidateUnconsumedOtpChallenges(pool, USER, 'password_recovery')
    ).resolves.toBe(2);
  });

  it('getPendingMobileForChallenge returns null when expired or missing column', async () => {
    const missingCol = createMockPool(() => {
      throw Object.assign(new Error('undefined_column'), { code: '42703' });
    });
    expect(await getPendingMobileForChallenge(missingCol.pool, USER)).toBeNull();

    resetPendingMobileColumnProbeForTests();
    const expired = createMockPool(() => ({
      rowCount: 1,
      rows: [
        {
          pending_mobile_e164: '+919876543210',
          expires_at: new Date(Date.now() - 1000).toISOString(),
        },
      ],
    }));
    expect(await getPendingMobileForChallenge(expired.pool, USER)).toBeNull();
  });

  it('createRecoveryTicket stores only salt/hash of the raw ticket', async () => {
    const { pool, calls } = createMockPool(() => ({ rowCount: 1, rows: [] }));
    const ticket = await createRecoveryTicket(pool, USER);
    expect(ticket.rawTicket.length).toBeGreaterThan(20);
    const insert = calls.find((c) => /INSERT INTO auth_recovery_tickets/i.test(c.text));
    expect(insert?.values).not.toContain(ticket.rawTicket);
  });
});
