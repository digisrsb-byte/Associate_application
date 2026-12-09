-- Owner mobile recovery + OTP challenges + auth audit.
-- Additive only. Does not alter existing owner emails, passwords, or ledger tables.
-- Never store raw OTP codes — salt/hash only. Never store SMS provider secrets.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS mobile_e164 TEXT NULL,
  ADD COLUMN IF NOT EXISTS mobile_verified_at TIMESTAMPTZ NULL;

-- One verified mobile per account when set (E.164). Unverified rows may be null.
CREATE UNIQUE INDEX IF NOT EXISTS users_mobile_e164_uidx
  ON users (mobile_e164)
  WHERE mobile_e164 IS NOT NULL AND mobile_verified_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS auth_otp_challenges (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose       TEXT NOT NULL CHECK (purpose IN ('password_recovery', 'mobile_verify')),
  code_salt     TEXT NOT NULL,
  code_hash     TEXT NOT NULL,
  expires_at    TIMESTAMPTZ NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  consumed_at   TIMESTAMPTZ NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts  INTEGER NOT NULL DEFAULT 5
);

-- At most one unconsumed OTP challenge per user+purpose.
CREATE UNIQUE INDEX IF NOT EXISTS auth_otp_challenges_user_purpose_unconsumed_uidx
  ON auth_otp_challenges (user_id, purpose)
  WHERE consumed_at IS NULL;

CREATE INDEX IF NOT EXISTS auth_otp_challenges_user_id_idx
  ON auth_otp_challenges (user_id);

-- Short-lived ticket issued after a successful OTP verify (single-use password reset).
CREATE TABLE IF NOT EXISTS auth_recovery_tickets (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_salt    TEXT NOT NULL,
  token_hash    TEXT NOT NULL,
  expires_at    TIMESTAMPTZ NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  consumed_at   TIMESTAMPTZ NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS auth_recovery_tickets_user_unconsumed_uidx
  ON auth_recovery_tickets (user_id)
  WHERE consumed_at IS NULL;

CREATE TABLE IF NOT EXISTS auth_audit_events (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  UUID NULL REFERENCES organizations(id) ON DELETE SET NULL,
  user_id          UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  actor_email      TEXT NULL,
  event_type       TEXT NOT NULL,
  ip               TEXT NULL,
  detail           TEXT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS auth_audit_events_org_created_idx
  ON auth_audit_events (organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS auth_audit_events_user_created_idx
  ON auth_audit_events (user_id, created_at DESC);
