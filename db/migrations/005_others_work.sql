-- Others Work ledger rows (org-scoped).

CREATE TABLE others_works (
  id              TEXT PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  particular      TEXT NOT NULL,
  phone           TEXT NOT NULL DEFAULT '',
  email           TEXT NOT NULL DEFAULT '',
  work_date       TEXT NOT NULL DEFAULT '',
  work_time       TEXT NOT NULL DEFAULT '',
  payment_paid    NUMERIC(14, 2) NOT NULL DEFAULT 0,
  pending         NUMERIC(14, 2) NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL,
  CONSTRAINT others_works_org_id_uidx UNIQUE (organization_id, id),
  CONSTRAINT others_works_particular_check CHECK (particular IN ('GST', 'Shot', 'Con')),
  CONSTRAINT others_works_payment_paid_nonneg CHECK (payment_paid >= 0),
  CONSTRAINT others_works_pending_nonneg CHECK (pending >= 0)
);

CREATE INDEX others_works_organization_id_idx ON others_works (organization_id);
CREATE INDEX others_works_org_created_idx ON others_works (organization_id, created_at DESC);
