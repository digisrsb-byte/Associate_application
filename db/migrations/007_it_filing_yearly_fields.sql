-- Yearly IT filling extras: Mob No, Rference, Company Name per assessment year.
ALTER TABLE it_filings
  ADD COLUMN IF NOT EXISTS mobile TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS reference_number TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS company_name TEXT NOT NULL DEFAULT '';
