import { describe, expect, it } from 'vitest';
import {
  maskMobileE164,
  normalizeMobileE164,
} from '../../src/auth/mobileNormalize.ts';

describe('normalizeMobileE164', () => {
  it('normalizes 10-digit Indian mobiles', () => {
    const r = normalizeMobileE164('9876543210');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.e164).toBe('+919876543210');
      expect(r.last4).toBe('3210');
    }
  });

  it('accepts +91 and 0-prefixed forms', () => {
    expect(normalizeMobileE164('+91 98765 43210').ok).toBe(true);
    expect(normalizeMobileE164('09876543210').ok).toBe(true);
  });

  it('rejects invalid numbers', () => {
    expect(normalizeMobileE164('12345').ok).toBe(false);
    expect(normalizeMobileE164('').ok).toBe(false);
  });

  it('masks without revealing the full number', () => {
    expect(maskMobileE164('+919876543210')).toBe('******3210');
  });
});
