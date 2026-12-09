import { describe, expect, it, vi } from 'vitest';
import { hashSecret, verifySecret } from '../../authCrypto.ts';
import {
  OTP_MAX_ATTEMPTS,
  OtpStoreError,
} from '../../src/db/otpChallengeStore.ts';

describe('OTP challenge crypto contract', () => {
  it('hashes and verifies six-digit codes with existing scrypt helpers', () => {
    const otp = '482913';
    const { salt, hash } = hashSecret(otp);
    expect(verifySecret(otp, salt, hash)).toBe(true);
    expect(verifySecret('000000', salt, hash)).toBe(false);
  });

  it('exposes max attempts constant', () => {
    expect(OTP_MAX_ATTEMPTS).toBe(5);
  });

  it('OtpStoreError carries a stable code', () => {
    const err = new OtpStoreError('expired');
    expect(err.code).toBe('expired');
    expect(err.name).toBe('OtpStoreError');
  });
});

describe('change password error mapping', () => {
  it('keeps policy validation independent of storage', async () => {
    const { validatePasswordPolicy } = await import(
      '../../passwordPolicy.ts'
    );
    expect(validatePasswordPolicy('short').ok).toBe(false);
    expect(
      validatePasswordPolicy('Vivid-Lake-Orbit-42!', {
        email: 'owner@example.com',
      }).ok
    ).toBe(true);
  });
});

// silence unused in case of tree-shaking noise
void vi;
