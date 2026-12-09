-- Reverse 010_otp_pending_mobile.sql (dev/test only).

ALTER TABLE auth_otp_challenges
  DROP COLUMN IF EXISTS pending_mobile_e164;
