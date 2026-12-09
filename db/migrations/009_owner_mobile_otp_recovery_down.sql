-- Reverse 009_owner_mobile_otp_recovery.sql (dev/test only).

DROP INDEX IF EXISTS auth_audit_events_user_created_idx;
DROP INDEX IF EXISTS auth_audit_events_org_created_idx;
DROP TABLE IF EXISTS auth_audit_events;

DROP INDEX IF EXISTS auth_recovery_tickets_user_unconsumed_uidx;
DROP TABLE IF EXISTS auth_recovery_tickets;

DROP INDEX IF EXISTS auth_otp_challenges_user_id_idx;
DROP INDEX IF EXISTS auth_otp_challenges_user_purpose_unconsumed_uidx;
DROP TABLE IF EXISTS auth_otp_challenges;

DROP INDEX IF EXISTS users_mobile_e164_uidx;
ALTER TABLE users
  DROP COLUMN IF EXISTS mobile_verified_at,
  DROP COLUMN IF EXISTS mobile_e164;
