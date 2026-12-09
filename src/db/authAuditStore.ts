/**
 * Authentication / owner-action audit trail.
 * Never store passwords, OTP codes, tokens, or full secrets in detail.
 */
import type { DbPool } from './passwordResetStore.ts';

export type AuthAuditEventType =
  | 'login_success'
  | 'login_failure'
  | 'logout'
  | 'password_change'
  | 'password_reset'
  | 'otp_request'
  | 'otp_verify_success'
  | 'otp_verify_failure'
  | 'mobile_verified'
  | 'recovery_offline_issued'
  | 'owner_login_id_update';

export async function recordAuthAuditEvent(
  pool: DbPool,
  input: {
    organizationId?: string | null;
    userId?: string | null;
    actorEmail?: string | null;
    eventType: AuthAuditEventType;
    ip?: string | null;
    detail?: string | null;
  }
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query(
      `INSERT INTO auth_audit_events (
         organization_id, user_id, actor_email, event_type, ip, detail
       ) VALUES (
         $1::uuid, $2::uuid, $3, $4, $5, $6
       )`,
      [
        input.organizationId || null,
        input.userId || null,
        input.actorEmail ? String(input.actorEmail).trim().toLowerCase() : null,
        input.eventType,
        input.ip || null,
        input.detail ? String(input.detail).slice(0, 500) : null,
      ]
    );
  } catch {
    // Audit must not break auth flows (e.g. migration not applied yet).
  } finally {
    client.release();
  }
}
