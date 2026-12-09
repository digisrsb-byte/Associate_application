/**
 * OTP challenges + post-OTP recovery tickets for owner password recovery.
 * Stores only salted hashes. Never log OTP codes or raw tickets.
 */
import crypto from 'crypto';
import { hashSecret, verifySecret } from '../../authCrypto.ts';
import type { DbPool } from './passwordResetStore.ts';

export const OTP_TTL_MS = 10 * 60 * 1000;
export const RECOVERY_TICKET_TTL_MS = 10 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;

export type OtpPurpose = 'password_recovery' | 'mobile_verify';

export class OtpStoreError extends Error {
  constructor(readonly code: 'invalid' | 'expired' | 'exhausted' | 'not_found') {
    super(code);
    this.name = 'OtpStoreError';
  }
}

function sixDigitOtp(): string {
  // 100000–999999 (no leading zero) — crypto-strong.
  return String(crypto.randomInt(100000, 1000000));
}

async function withTransaction<T>(
  pool: DbPool,
  fn: (client: {
    query: (text: string, values?: unknown[]) => Promise<{ rowCount: number | null; rows: any[] }>;
  }) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    try {
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  } finally {
    client.release();
  }
}

export type CreateOtpResult = {
  otp: string;
  expiresAt: Date;
  challengeId: string;
};

/** Cached probe: migration 010 may not be applied yet. */
let pendingMobileColumnAvailable: boolean | null = null;

function isUndefinedColumnError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as { code?: string }).code) : '';
  return code === '42703';
}

/** Create a new OTP challenge; supersedes any prior unconsumed challenge for user+purpose. */
export async function createOtpChallenge(
  pool: DbPool,
  userId: string,
  purpose: OtpPurpose,
  pendingMobileE164?: string | null
): Promise<CreateOtpResult> {
  const otp = sixDigitOtp();
  const { salt, hash } = hashSecret(otp);
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);
  const pending =
    purpose === 'mobile_verify' && pendingMobileE164
      ? String(pendingMobileE164).trim()
      : null;

  return withTransaction(pool, async (client) => {
    await client.query(
      `UPDATE auth_otp_challenges
       SET consumed_at = NOW()
       WHERE user_id = $1::uuid
         AND purpose = $2
         AND consumed_at IS NULL`,
      [userId, purpose]
    );

    const insertWithoutPending = () =>
      client.query(
        `INSERT INTO auth_otp_challenges (
           user_id, purpose, code_salt, code_hash, expires_at, max_attempts
         ) VALUES ($1::uuid, $2, $3, $4, $5::timestamptz, $6)
         RETURNING id, expires_at`,
        [
          userId,
          purpose,
          salt,
          hash,
          expiresAt.toISOString(),
          OTP_MAX_ATTEMPTS,
        ]
      );

    let inserted;
    if (pendingMobileColumnAvailable === false) {
      inserted = await insertWithoutPending();
    } else {
      try {
        inserted = await client.query(
          `INSERT INTO auth_otp_challenges (
             user_id, purpose, code_salt, code_hash, expires_at, max_attempts,
             pending_mobile_e164
           ) VALUES ($1::uuid, $2, $3, $4, $5::timestamptz, $6, $7)
           RETURNING id, expires_at`,
          [
            userId,
            purpose,
            salt,
            hash,
            expiresAt.toISOString(),
            OTP_MAX_ATTEMPTS,
            pending,
          ]
        );
        pendingMobileColumnAvailable = true;
      } catch (err) {
        if (isUndefinedColumnError(err)) {
          pendingMobileColumnAvailable = false;
          inserted = await insertWithoutPending();
        } else {
          throw err;
        }
      }
    }

    const row = inserted.rows[0];
    return {
      otp,
      expiresAt: new Date(String(row.expires_at)),
      challengeId: String(row.id),
    };
  });
}

/** Consume/invalidate all unconsumed challenges for user+purpose (e.g. SMS send failed). */
export async function invalidateUnconsumedOtpChallenges(
  pool: DbPool,
  userId: string,
  purpose: OtpPurpose
): Promise<number> {
  const client = await pool.connect();
  try {
    const res = await client.query(
      `UPDATE auth_otp_challenges
       SET consumed_at = NOW()
       WHERE user_id = $1::uuid
         AND purpose = $2
         AND consumed_at IS NULL`,
      [userId, purpose]
    );
    return res.rowCount || 0;
  } finally {
    client.release();
  }
}

/** Read durable pending mobile for an unconsumed mobile_verify challenge. */
export async function getPendingMobileForChallenge(
  pool: DbPool,
  userId: string
): Promise<string | null> {
  if (pendingMobileColumnAvailable === false) return null;
  const client = await pool.connect();
  try {
    const res = await client.query(
      `SELECT pending_mobile_e164, expires_at
       FROM auth_otp_challenges
       WHERE user_id = $1::uuid
         AND purpose = 'mobile_verify'
         AND consumed_at IS NULL
       ORDER BY created_at DESC
       LIMIT 1`,
      [userId]
    );
    if (!res.rowCount) return null;
    const row = res.rows[0];
    if (new Date(String(row.expires_at)).getTime() <= Date.now()) return null;
    const mobile = row.pending_mobile_e164
      ? String(row.pending_mobile_e164).trim()
      : '';
    return mobile || null;
  } catch (err) {
    if (isUndefinedColumnError(err)) {
      pendingMobileColumnAvailable = false;
      return null;
    }
    throw err;
  } finally {
    client.release();
  }
}

/** Test helper — reset column-availability probe. */
export function resetPendingMobileColumnProbeForTests(): void {
  pendingMobileColumnAvailable = null;
}

/**
 * Verify OTP. On success consumes the challenge and returns nothing.
 * Callers then issue a recovery ticket.
 */
export async function verifyOtpChallenge(
  pool: DbPool,
  userId: string,
  purpose: OtpPurpose,
  rawOtp: string
): Promise<void> {
  const otp = String(rawOtp || '').trim();
  if (!/^\d{6}$/.test(otp)) {
    throw new OtpStoreError('invalid');
  }

  await withTransaction(pool, async (client) => {
    const res = await client.query(
      `SELECT id, code_salt, code_hash, expires_at, attempt_count, max_attempts
       FROM auth_otp_challenges
       WHERE user_id = $1::uuid
         AND purpose = $2
         AND consumed_at IS NULL
       ORDER BY created_at DESC
       LIMIT 1
       FOR UPDATE`,
      [userId, purpose]
    );
    if (!res.rowCount) throw new OtpStoreError('not_found');
    const row = res.rows[0];
    if (new Date(String(row.expires_at)).getTime() <= Date.now()) {
      await client.query(
        `UPDATE auth_otp_challenges SET consumed_at = NOW() WHERE id = $1::uuid`,
        [row.id]
      );
      throw new OtpStoreError('expired');
    }
    const attempts = Number(row.attempt_count) || 0;
    const maxAttempts = Number(row.max_attempts) || OTP_MAX_ATTEMPTS;
    if (attempts >= maxAttempts) {
      throw new OtpStoreError('exhausted');
    }

    const ok = verifySecret(otp, String(row.code_salt), String(row.code_hash));
    if (!ok) {
      await client.query(
        `UPDATE auth_otp_challenges
         SET attempt_count = attempt_count + 1
         WHERE id = $1::uuid`,
        [row.id]
      );
      const next = attempts + 1;
      if (next >= maxAttempts) {
        await client.query(
          `UPDATE auth_otp_challenges SET consumed_at = NOW() WHERE id = $1::uuid`,
          [row.id]
        );
        throw new OtpStoreError('exhausted');
      }
      throw new OtpStoreError('invalid');
    }

    await client.query(
      `UPDATE auth_otp_challenges SET consumed_at = NOW() WHERE id = $1::uuid`,
      [row.id]
    );
  });
}

export type RecoveryTicketResult = {
  rawTicket: string;
  expiresAt: Date;
};

/** Issue a single-use recovery ticket after OTP success. Supersedes prior tickets. */
export async function createRecoveryTicket(
  pool: DbPool,
  userId: string
): Promise<RecoveryTicketResult> {
  const rawTicket = crypto.randomBytes(32).toString('base64url');
  const { salt, hash } = hashSecret(rawTicket);
  const expiresAt = new Date(Date.now() + RECOVERY_TICKET_TTL_MS);

  return withTransaction(pool, async (client) => {
    await client.query(
      `UPDATE auth_recovery_tickets
       SET consumed_at = NOW()
       WHERE user_id = $1::uuid AND consumed_at IS NULL`,
      [userId]
    );
    await client.query(
      `INSERT INTO auth_recovery_tickets (
         user_id, token_salt, token_hash, expires_at
       ) VALUES ($1::uuid, $2, $3, $4::timestamptz)`,
      [userId, salt, hash, expiresAt.toISOString()]
    );
    return { rawTicket, expiresAt };
  });
}

/**
 * Consume recovery ticket and set a new password. Revokes all sessions for the user.
 */
export async function consumeRecoveryTicket(
  pool: DbPool,
  userId: string,
  rawTicket: string,
  newPasswordHash: { salt: string; hash: string }
): Promise<void> {
  await withTransaction(pool, async (client) => {
    const res = await client.query(
      `SELECT id, token_salt, token_hash, expires_at
       FROM auth_recovery_tickets
       WHERE user_id = $1::uuid AND consumed_at IS NULL
       ORDER BY created_at DESC
       LIMIT 1
       FOR UPDATE`,
      [userId]
    );
    if (!res.rowCount) throw new OtpStoreError('not_found');
    const row = res.rows[0];
    if (new Date(String(row.expires_at)).getTime() <= Date.now()) {
      await client.query(
        `UPDATE auth_recovery_tickets SET consumed_at = NOW() WHERE id = $1::uuid`,
        [row.id]
      );
      throw new OtpStoreError('expired');
    }
    const ok = verifySecret(
      String(rawTicket || '').trim(),
      String(row.token_salt),
      String(row.token_hash)
    );
    if (!ok) throw new OtpStoreError('invalid');

    await client.query(
      `UPDATE users
       SET password_salt = $1, password_hash = $2, updated_at = NOW()
       WHERE id = $3::uuid`,
      [newPasswordHash.salt, newPasswordHash.hash, userId]
    );
    await client.query(
      `UPDATE auth_recovery_tickets SET consumed_at = NOW() WHERE id = $1::uuid`,
      [row.id]
    );
    await client.query(
      `UPDATE sessions SET revoked_at = NOW()
       WHERE user_id = $1::uuid AND revoked_at IS NULL`,
      [userId]
    );
  });
}
