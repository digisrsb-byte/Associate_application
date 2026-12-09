-- Durable pending mobile for OTP mobile_verify challenges.
-- Additive only. Does not alter owner emails, passwords, or ledger tables.
-- Never store raw OTP codes here — only the intended E.164 pending confirmation.

ALTER TABLE auth_otp_challenges
  ADD COLUMN IF NOT EXISTS pending_mobile_e164 TEXT NULL;

COMMENT ON COLUMN auth_otp_challenges.pending_mobile_e164 IS
  'Intended recovery mobile (E.164) for purpose=mobile_verify until OTP is confirmed. Null for password_recovery.';
