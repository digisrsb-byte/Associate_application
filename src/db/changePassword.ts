/**
 * Authenticated password change for PostgreSQL owners.
 * Keeps the current session; revokes all other sessions for that user.
 */
import { hashSecret, verifySecret } from '../../authCrypto.ts';
import { validatePasswordPolicy } from '../../passwordPolicy.ts';
import type { DbPool } from './passwordResetStore.ts';
import { hashSessionToken } from './sessionToken.ts';

export class ChangePasswordError extends Error {
  constructor(
    readonly code: 'invalid_current' | 'policy' | 'mismatch' | 'not_found'
  ) {
    super(code);
    this.name = 'ChangePasswordError';
  }
}

export async function changeOwnerPassword(
  pool: DbPool,
  input: {
    userId: string;
    email: string;
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
    /** Raw cookie token for the session that should survive. */
    keepRawSessionToken?: string;
  }
): Promise<void> {
  if (input.newPassword !== input.confirmPassword) {
    throw new ChangePasswordError('mismatch');
  }
  const policy = validatePasswordPolicy(input.newPassword, {
    email: input.email,
  });
  if (!policy.ok) {
    throw new ChangePasswordError('policy');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const userRes = await client.query(
      `SELECT id, password_salt, password_hash
       FROM users WHERE id = $1::uuid FOR UPDATE`,
      [input.userId]
    );
    if (!userRes.rowCount) {
      await client.query('ROLLBACK');
      throw new ChangePasswordError('not_found');
    }
    const row = userRes.rows[0];
    const currentOk = verifySecret(
      input.currentPassword,
      String(row.password_salt),
      String(row.password_hash)
    );
    if (!currentOk) {
      await client.query('ROLLBACK');
      throw new ChangePasswordError('invalid_current');
    }

    const next = hashSecret(input.newPassword);
    await client.query(
      `UPDATE users
       SET password_salt = $1, password_hash = $2, updated_at = NOW()
       WHERE id = $3::uuid`,
      [next.salt, next.hash, input.userId]
    );

    if (input.keepRawSessionToken) {
      const keepHash = hashSessionToken(input.keepRawSessionToken);
      await client.query(
        `UPDATE sessions
         SET revoked_at = NOW()
         WHERE user_id = $1::uuid
           AND revoked_at IS NULL
           AND token_hash <> $2`,
        [input.userId, keepHash]
      );
    } else {
      await client.query(
        `UPDATE sessions
         SET revoked_at = NOW()
         WHERE user_id = $1::uuid AND revoked_at IS NULL`,
        [input.userId]
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  } finally {
    client.release();
  }
}
