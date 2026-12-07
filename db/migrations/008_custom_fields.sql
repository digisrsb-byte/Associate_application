-- Custom fields storage foundation (Phase 1). Purely additive.
--
-- Deliberately NO foreign keys to ledger tables (clients, gst_clients,
-- it_filings, gst_filings, others_works): saveLedgerForOrganization replaces
-- every ledger row on each save (and regenerates filing UUIDs), so such FKs
-- would break or cascade-delete custom data. Records are referenced by their
-- stable business ids; removal is tracked with a per-key generation counter
-- bumped inside the same transaction as the ledger save.
--
-- Values are informational only and never feed financial calculations.

CREATE TABLE custom_field_definitions (
  id              TEXT NOT NULL,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  entity_type     TEXT NOT NULL,
  field_key       TEXT NOT NULL,
  label           TEXT NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  field_type      TEXT NOT NULL,
  config          JSONB NOT NULL DEFAULT '{}'::jsonb,
  status          TEXT NOT NULL DEFAULT 'active',
  sort_order      INTEGER NOT NULL DEFAULT 0,
  row_version     INTEGER NOT NULL DEFAULT 1,
  created_at      TIMESTAMPTZ NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL,
  archived_at     TIMESTAMPTZ,
  PRIMARY KEY (organization_id, id),
  CONSTRAINT custom_field_definitions_entity_check CHECK (
    entity_type IN ('it_client', 'it_filing', 'gst_company', 'gst_filing', 'others_work')
  ),
  CONSTRAINT custom_field_definitions_type_check CHECK (
    field_type IN (
      'text', 'number', 'decimal', 'currency', 'date', 'dropdown',
      'checkbox', 'percentage', 'longText', 'email', 'phone', 'url'
    )
  ),
  CONSTRAINT custom_field_definitions_status_check CHECK (status IN ('active', 'archived')),
  CONSTRAINT custom_field_definitions_key_check CHECK (field_key ~ '^[a-z][a-z0-9_]{0,39}$'),
  CONSTRAINT custom_field_definitions_label_check CHECK (char_length(label) BETWEEN 1 AND 80),
  CONSTRAINT custom_field_definitions_row_version_check CHECK (row_version >= 1),
  CONSTRAINT custom_field_definitions_key_uidx UNIQUE (organization_id, entity_type, field_key)
);

CREATE UNIQUE INDEX custom_field_definitions_label_uidx
  ON custom_field_definitions (organization_id, entity_type, lower(label));

CREATE TABLE custom_field_periods (
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL,
  id              TEXT NOT NULL,
  label           TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (organization_id, kind, id),
  CONSTRAINT custom_field_periods_kind_check CHECK (kind IN ('assessment_year', 'gst_month')),
  CONSTRAINT custom_field_periods_label_check CHECK (char_length(label) BETWEEN 1 AND 64),
  CONSTRAINT custom_field_periods_label_uidx UNIQUE (organization_id, kind, label)
);

CREATE TABLE custom_record_state (
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  entity_type     TEXT NOT NULL,
  parent_key      TEXT NOT NULL,
  period_id       TEXT NOT NULL DEFAULT '',
  generation      INTEGER NOT NULL DEFAULT 1,
  witness         TEXT NOT NULL DEFAULT '',
  updated_at      TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (organization_id, entity_type, parent_key, period_id),
  CONSTRAINT custom_record_state_entity_check CHECK (
    entity_type IN ('it_client', 'it_filing', 'gst_company', 'gst_filing', 'others_work')
  ),
  CONSTRAINT custom_record_state_generation_check CHECK (generation >= 1),
  CONSTRAINT custom_record_state_parent_check CHECK (char_length(parent_key) BETWEEN 1 AND 200)
);

CREATE TABLE custom_field_values (
  organization_id UUID NOT NULL,
  definition_id   TEXT NOT NULL,
  entity_type     TEXT NOT NULL,
  parent_key      TEXT NOT NULL,
  period_id       TEXT NOT NULL DEFAULT '',
  generation      INTEGER NOT NULL DEFAULT 1,
  value_text      TEXT,
  value_number    NUMERIC(24, 6),
  value_bool      BOOLEAN,
  value_date      DATE,
  created_at      TIMESTAMPTZ NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (organization_id, definition_id, entity_type, parent_key, period_id),
  CONSTRAINT custom_field_values_definition_fk
    FOREIGN KEY (organization_id, definition_id)
    REFERENCES custom_field_definitions (organization_id, id),
  CONSTRAINT custom_field_values_entity_check CHECK (
    entity_type IN ('it_client', 'it_filing', 'gst_company', 'gst_filing', 'others_work')
  ),
  CONSTRAINT custom_field_values_generation_check CHECK (generation >= 1),
  CONSTRAINT custom_field_values_one_column_check CHECK (
    num_nonnulls(value_text, value_number, value_bool, value_date) = 1
  )
);

CREATE INDEX custom_field_values_record_idx
  ON custom_field_values (organization_id, entity_type, parent_key, period_id);
CREATE INDEX custom_field_values_definition_idx
  ON custom_field_values (organization_id, definition_id);
