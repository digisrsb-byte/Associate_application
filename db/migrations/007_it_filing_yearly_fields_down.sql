ALTER TABLE it_filings
  DROP COLUMN IF EXISTS mobile,
  DROP COLUMN IF EXISTS reference_number,
  DROP COLUMN IF EXISTS company_name;
