import { describe, expect, it, vi } from 'vitest';
import { invalidateUnconsumedOtpChallenges } from '../../src/db/otpChallengeStore.ts';
import { MockSmsProvider } from '../../src/auth/smsProvider.ts';

/**
 * Synthetic contract: a failed SMS send must leave no usable OTP challenge.
 * Uses a mock pool + mock SMS — never touches real owners or providers.
 */
describe('failed SMS delivery cleanup contract', () => {
  it('invalidates unconsumed challenges via store helper', async () => {
    const queries: string[] = [];
    const pool = {
      connect: async () => ({
        query: async (text: string) => {
          queries.push(text);
          return { rowCount: 1, rows: [] };
        },
        release: () => undefined,
      }),
    };
    const n = await invalidateUnconsumedOtpChallenges(
      pool as any,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'password_recovery'
    );
    expect(n).toBe(1);
    expect(queries.some((q) => /consumed_at\s*=\s*NOW\(\)/i.test(q))).toBe(
      true
    );
  });

  it('mock SMS failNext returns SEND_FAILED without claiming success', async () => {
    const mock = new MockSmsProvider();
    mock.failNext = true;
    const failed = await mock.send({
      toE164: '+919999000001',
      purpose: 'mobile_verify',
      body: 'code 999999',
    });
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.code).toBe('SEND_FAILED');
    expect(mock.sent).toHaveLength(0);
  });
});

void vi;
