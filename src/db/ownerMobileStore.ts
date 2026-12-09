/**
 * Owner mobile recovery number lookup and verified registration.
 * Never log full mobile numbers or OTP material.
 */
import type { DbPool } from './passwordResetStore.ts';
import type { AuthUserRow } from './authUsers.ts';

export type OwnerMobileRow = AuthUserRow & {
  mobileE164: string | null;
  mobileVerifiedAt: string | null;
};

export async function findOwnerByVerifiedMobile(
  pool: DbPool,
  organizationId: string,
  mobileE164: string
): Promise<AuthUserRow | null> {
  const mobile = String(mobileE164 || '').trim();
  if (!mobile) return null;

  const client = await pool.connect();
  try {
    const res = await client.query(
      `SELECT u.id, u.email, u.password_salt, u.password_hash
       FROM users u
       INNER JOIN organization_members m
         ON m.user_id = u.id
        AND m.organization_id = $1::uuid
        AND m.role = 'owner'
       WHERE u.mobile_e164 = $2
         AND u.mobile_verified_at IS NOT NULL
       LIMIT 1`,
      [organizationId, mobile]
    );
    if (!res.rowCount) return null;
    const row = res.rows[0];
    return {
      id: String(row.id),
      email: String(row.email).trim().toLowerCase(),
      passwordSalt: String(row.password_salt),
      passwordHash: String(row.password_hash),
    };
  } finally {
    client.release();
  }
}

export async function getOwnerMobileStatus(
  pool: DbPool,
  userId: string
): Promise<{ mobileE164: string | null; verified: boolean }> {
  const client = await pool.connect();
  try {
    const res = await client.query(
      `SELECT mobile_e164, mobile_verified_at
       FROM users WHERE id = $1::uuid LIMIT 1`,
      [userId]
    );
    if (!res.rowCount) return { mobileE164: null, verified: false };
    const row = res.rows[0];
    const mobile = row.mobile_e164 ? String(row.mobile_e164) : null;
    return {
      mobileE164: mobile,
      verified: !!(mobile && row.mobile_verified_at),
    };
  } finally {
    client.release();
  }
}

export class DuplicateMobileError extends Error {
  constructor() {
    super('duplicate_mobile');
    this.name = 'DuplicateMobileError';
  }
}

/** Set a verified mobile for an owner (after OTP verify). */
export async function setVerifiedOwnerMobile(
  pool: DbPool,
  userId: string,
  mobileE164: string
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query(
      `UPDATE users
       SET mobile_e164 = $1,
           mobile_verified_at = NOW(),
           updated_at = NOW()
       WHERE id = $2::uuid`,
      [mobileE164, userId]
    );
  } catch (err: unknown) {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: string }).code)
        : '';
    if (code === '23505') {
      throw new DuplicateMobileError();
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Change login email for an owner without touching membership or business data.
 * Caller must enforce uniqueness and approval. Does not change password.
 */
export async function updateOwnerLoginEmail(
  pool: DbPool,
  userId: string,
  newEmail: string
): Promise<{ id: string; email: string }> {
  const email = String(newEmail || '')
    .trim()
    .toLowerCase();
  if (!email || !email.includes('@')) {
    throw new Error('A valid email login identifier is required.');
  }
  const client = await pool.connect();
  try {
    const res = await client.query(
      `UPDATE users
       SET email = $1, updated_at = NOW()
       WHERE id = $2::uuid
       RETURNING id, email`,
      [email, userId]
    );
    if (!res.rowCount) throw new Error('Owner not found.');
    return {
      id: String(res.rows[0].id),
      email: String(res.rows[0].email).trim().toLowerCase(),
    };
  } finally {
    client.release();
  }
}
