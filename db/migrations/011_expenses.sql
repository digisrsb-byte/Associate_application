-- Organization expenses (business costs). Separate from IT/GST filing fees.

CREATE TABLE expenses (
  id                TEXT PRIMARY KEY,
  organization_id   UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  particulars       TEXT NOT NULL,
  expense_date      TEXT NOT NULL,
  amount            NUMERIC(14, 2) NOT NULL,
  reason            TEXT NOT NULL DEFAULT '',
  created_at        TIMESTAMPTZ NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL,
  created_by_email  TEXT NOT NULL DEFAULT '',
  updated_by_email  TEXT NOT NULL DEFAULT '',
  CONSTRAINT expenses_org_id_uidx UNIQUE (organization_id, id),
  CONSTRAINT expenses_particulars_nonempty CHECK (char_length(trim(particulars)) > 0),
  CONSTRAINT expenses_amount_positive CHECK (amount > 0),
  CONSTRAINT expenses_date_format CHECK (expense_date ~ '^\d{4}-\d{2}-\d{2}$')
);

CREATE INDEX expenses_organization_id_idx ON expenses (organization_id);
CREATE INDEX expenses_org_date_idx ON expenses (organization_id, expense_date DESC);
CREATE INDEX expenses_org_created_idx ON expenses (organization_id, created_at DESC);
