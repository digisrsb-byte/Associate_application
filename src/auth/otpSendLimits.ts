/**
 * Multi-key OTP send limits (IP + mobile + owner + cooldown).
 * Designed so responses stay generic: callers should apply mobile limits
 * even when no owner matches, to avoid account enumeration via 429 timing.
 */

export type OtpLimitBuckets = Map<string, number[]>;

export type OtpSendLimitConfig = {
  ipMax: number;
  ipWindowMs: number;
  mobileMax: number;
  mobileWindowMs: number;
  ownerMax: number;
  ownerWindowMs: number;
  cooldownMs: number;
};

export const DEFAULT_OTP_SEND_LIMITS: OtpSendLimitConfig = {
  ipMax: Math.max(1, Number(process.env.OTP_RATE_IP_MAX) || 8),
  ipWindowMs: Math.max(60_000, Number(process.env.OTP_RATE_IP_WINDOW_MS) || 15 * 60 * 1000),
  mobileMax: Math.max(1, Number(process.env.OTP_RATE_MOBILE_MAX) || 3),
  mobileWindowMs:
    Math.max(60_000, Number(process.env.OTP_RATE_MOBILE_WINDOW_MS) || 15 * 60 * 1000),
  ownerMax: Math.max(1, Number(process.env.OTP_RATE_OWNER_MAX) || 3),
  ownerWindowMs:
    Math.max(60_000, Number(process.env.OTP_RATE_OWNER_WINDOW_MS) || 15 * 60 * 1000),
  cooldownMs: Math.max(15_000, Number(process.env.OTP_SEND_COOLDOWN_MS) || 60 * 1000),
};

function prune(bucket: number[], now: number, windowMs: number): number[] {
  return bucket.filter((t) => now - t < windowMs);
}

function peekLimited(
  buckets: OtpLimitBuckets,
  key: string,
  max: number,
  windowMs: number,
  now: number
): { limited: boolean; retryAfterSec: number } {
  const recent = prune(buckets.get(key) || [], now, windowMs);
  buckets.set(key, recent);
  if (recent.length >= max) {
    const oldest = Math.min(...recent);
    return {
      limited: true,
      retryAfterSec: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
    };
  }
  return { limited: false, retryAfterSec: 0 };
}

function record(
  buckets: OtpLimitBuckets,
  key: string,
  windowMs: number,
  now: number
): void {
  const recent = prune(buckets.get(key) || [], now, windowMs);
  recent.push(now);
  buckets.set(key, recent);
}

export type OtpSendLimitInput = {
  ip: string;
  mobileE164: string;
  ownerUserId?: string | null;
  purpose: 'password_recovery' | 'mobile_verify';
};

export type OtpSendLimitResult =
  | { ok: true }
  | { ok: false; retryAfterSec: number };

/**
 * Check-and-record OTP send attempt across IP, mobile, optional owner, and cooldown.
 * Always records IP + mobile (+ owner when provided) when allowed.
 */
export function consumeOtpSendAllowance(
  buckets: OtpLimitBuckets,
  input: OtpSendLimitInput,
  config: OtpSendLimitConfig = DEFAULT_OTP_SEND_LIMITS,
  now = Date.now()
): OtpSendLimitResult {
  const ipKey = `otp-ip:${input.purpose}:${input.ip || 'unknown'}`;
  const mobileKey = `otp-mobile:${input.purpose}:${input.mobileE164}`;
  const cooldownKey = `otp-cooldown:${input.purpose}:${input.mobileE164}`;
  const ownerKey = input.ownerUserId
    ? `otp-owner:${input.purpose}:${input.ownerUserId}`
    : null;

  const checks = [
    peekLimited(buckets, ipKey, config.ipMax, config.ipWindowMs, now),
    peekLimited(buckets, mobileKey, config.mobileMax, config.mobileWindowMs, now),
    peekLimited(buckets, cooldownKey, 1, config.cooldownMs, now),
  ];
  if (ownerKey) {
    checks.push(
      peekLimited(buckets, ownerKey, config.ownerMax, config.ownerWindowMs, now)
    );
  }

  const blocked = checks.find((c) => c.limited);
  if (blocked) {
    return {
      ok: false,
      retryAfterSec: Math.max(...checks.map((c) => c.retryAfterSec)),
    };
  }

  record(buckets, ipKey, config.ipWindowMs, now);
  record(buckets, mobileKey, config.mobileWindowMs, now);
  record(buckets, cooldownKey, config.cooldownMs, now);
  if (ownerKey) record(buckets, ownerKey, config.ownerWindowMs, now);
  return { ok: true };
}
