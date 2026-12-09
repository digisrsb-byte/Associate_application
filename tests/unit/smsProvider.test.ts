import { describe, expect, it, beforeEach } from 'vitest';
import {
  resolveSmsProvider,
  resetSmsProviderForTests,
  smsRecoveryStatus,
  MockSmsProvider,
} from '../../src/auth/smsProvider.ts';

describe('smsProvider', () => {
  beforeEach(() => {
    resetSmsProviderForTests();
  });

  it('defaults to not configured and does not pretend to send', async () => {
    const p = resolveSmsProvider({ SMS_PROVIDER: 'none' });
    expect(p.configured).toBe(false);
    const result = await p.send({
      toE164: '+919876543210',
      purpose: 'password_recovery',
      body: 'code 123456',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_CONFIGURED');
  });

  it('mock provider records sends without exposing OTP in metadata', async () => {
    const p = resolveSmsProvider({
      NODE_ENV: 'test',
      SMS_PROVIDER: 'mock',
    });
    expect(p).toBeInstanceOf(MockSmsProvider);
    const result = await p.send({
      toE164: '+919876543210',
      purpose: 'password_recovery',
      body: 'ASSOCIATE recovery code: 654321',
    });
    expect(result.ok).toBe(true);
    const mock = p as MockSmsProvider;
    expect(mock.sent).toHaveLength(1);
    expect(mock.sent[0]).not.toHaveProperty('body');
    expect(Object.keys(mock.sent[0]).sort()).toEqual(['at', 'purpose', 'toE164']);
  });

  it('reports recovery status honestly', () => {
    expect(smsRecoveryStatus({ SMS_PROVIDER: 'none' }).smsConfigured).toBe(
      false
    );
    expect(
      smsRecoveryStatus({ NODE_ENV: 'test', SMS_PROVIDER: 'mock' })
        .smsConfigured
    ).toBe(true);
    expect(
      smsRecoveryStatus({ NODE_ENV: 'production', SMS_PROVIDER: 'mock' })
        .smsConfigured
    ).toBe(false);
    expect(
      smsRecoveryStatus({ SMS_PROVIDER: 'msg91' }).smsConfigured
    ).toBe(false);
  });
});
