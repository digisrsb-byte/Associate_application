/**
 * Normalize owner recovery mobile numbers for storage and lookup.
 * Accepts common Indian formats; stores E.164 (+91XXXXXXXXXX) when possible.
 * Never logs the raw input.
 */

export type MobileNormalizeResult =
  | { ok: true; e164: string; last4: string }
  | { ok: false; error: string };

const DIGITS_RE = /\D+/g;

export function normalizeMobileE164(
  input: string,
  defaultCountry = 'IN'
): MobileNormalizeResult {
  const raw = String(input || '').trim();
  if (!raw) {
    return { ok: false, error: 'Mobile number is required.' };
  }

  let digits = raw.replace(DIGITS_RE, '');
  if (raw.startsWith('+')) {
    // keep country code already present in digits
  } else if (defaultCountry === 'IN') {
    if (digits.length === 10) digits = `91${digits}`;
    else if (digits.length === 11 && digits.startsWith('0')) {
      digits = `91${digits.slice(1)}`;
    } else if (digits.length === 12 && digits.startsWith('91')) {
      // already includes 91
    }
  }

  if (defaultCountry === 'IN') {
    if (!/^91[6-9]\d{9}$/.test(digits)) {
      return {
        ok: false,
        error: 'Enter a valid 10-digit Indian mobile number.',
      };
    }
  } else if (digits.length < 10 || digits.length > 15) {
    return { ok: false, error: 'Enter a valid mobile number.' };
  }

  const e164 = `+${digits}`;
  return { ok: true, e164, last4: digits.slice(-4) };
}

export function maskMobileE164(e164: string): string {
  const digits = String(e164 || '').replace(DIGITS_RE, '');
  if (digits.length < 4) return '****';
  return `******${digits.slice(-4)}`;
}
