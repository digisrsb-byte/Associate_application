import { describe, expect, it } from 'vitest';
import {
  consumeOtpSendAllowance,
  DEFAULT_OTP_SEND_LIMITS,
  type OtpLimitBuckets,
} from '../../src/auth/otpSendLimits.ts';

describe('otpSendLimits', () => {
  const baseConfig = {
    ...DEFAULT_OTP_SEND_LIMITS,
    ipMax: 5,
    ipWindowMs: 60_000,
    mobileMax: 2,
    mobileWindowMs: 60_000,
    ownerMax: 2,
    ownerWindowMs: 60_000,
    cooldownMs: 10_000,
  };

  it('limits by mobile even when no owner is present (anti-enumeration)', () => {
    const buckets: OtpLimitBuckets = new Map();
    const t0 = 1_000_000;
    expect(
      consumeOtpSendAllowance(
        buckets,
        {
          ip: '1.1.1.1',
          mobileE164: '+919999000001',
          ownerUserId: null,
          purpose: 'password_recovery',
        },
        baseConfig,
        t0
      ).ok
    ).toBe(true);
    // Past cooldown so the second attempt exercises mobileMax, not cooldown.
    expect(
      consumeOtpSendAllowance(
        buckets,
        {
          ip: '2.2.2.2',
          mobileE164: '+919999000001',
          ownerUserId: null,
          purpose: 'password_recovery',
        },
        baseConfig,
        t0 + baseConfig.cooldownMs + 1
      ).ok
    ).toBe(true);
    // Third send same mobile, different IP → blocked (IP bypass protection)
    const blocked = consumeOtpSendAllowance(
      buckets,
      {
        ip: '3.3.3.3',
        mobileE164: '+919999000001',
        ownerUserId: null,
        purpose: 'password_recovery',
      },
      baseConfig,
      t0 + baseConfig.cooldownMs * 2 + 2
    );
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.retryAfterSec).toBeGreaterThan(0);
  });

  it('enforces per-owner and cooldown independently of IP', () => {
    const buckets: OtpLimitBuckets = new Map();
    const t0 = 2_000_000;
    const owner = '00000000-0000-4000-8000-0000000000aa';
    expect(
      consumeOtpSendAllowance(
        buckets,
        {
          ip: '10.0.0.1',
          mobileE164: '+919999000010',
          ownerUserId: owner,
          purpose: 'mobile_verify',
        },
        baseConfig,
        t0
      ).ok
    ).toBe(true);
    // Cooldown on same mobile
    const cool = consumeOtpSendAllowance(
      buckets,
      {
        ip: '10.0.0.2',
        mobileE164: '+919999000010',
        ownerUserId: owner,
        purpose: 'mobile_verify',
      },
      baseConfig,
      t0 + 100
    );
    expect(cool.ok).toBe(false);
    // After cooldown, second mobile send allowed until owner max
    expect(
      consumeOtpSendAllowance(
        buckets,
        {
          ip: '10.0.0.3',
          mobileE164: '+919999000011',
          ownerUserId: owner,
          purpose: 'mobile_verify',
        },
        baseConfig,
        t0 + baseConfig.cooldownMs + 1
      ).ok
    ).toBe(true);
    // Owner max reached
    const ownerBlocked = consumeOtpSendAllowance(
      buckets,
      {
        ip: '10.0.0.4',
        mobileE164: '+919999000012',
        ownerUserId: owner,
        purpose: 'mobile_verify',
      },
      baseConfig,
      t0 + baseConfig.cooldownMs + 2
    );
    expect(ownerBlocked.ok).toBe(false);
  });

  it('keeps recovery and mobile_verify buckets separate', () => {
    const buckets: OtpLimitBuckets = new Map();
    const t0 = 3_000_000;
    const mobile = '+919999000099';
    for (let i = 0; i < 2; i++) {
      expect(
        consumeOtpSendAllowance(
          buckets,
          {
            ip: `8.8.8.${i}`,
            mobileE164: mobile,
            purpose: 'password_recovery',
          },
          baseConfig,
          t0 + i * (baseConfig.cooldownMs + 1)
        ).ok
      ).toBe(true);
    }
    expect(
      consumeOtpSendAllowance(
        buckets,
        {
          ip: '8.8.8.9',
          mobileE164: mobile,
          purpose: 'mobile_verify',
        },
        baseConfig,
        t0
      ).ok
    ).toBe(true);
  });
});
