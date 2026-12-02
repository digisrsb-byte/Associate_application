-- Re-impose fixed Particular values. Fails if non-enum rows already exist.
ALTER TABLE others_works
  DROP CONSTRAINT IF EXISTS others_works_particular_check;

ALTER TABLE others_works
  ADD CONSTRAINT others_works_particular_check
  CHECK (particular IN ('GST', 'Shot', 'Con'));
