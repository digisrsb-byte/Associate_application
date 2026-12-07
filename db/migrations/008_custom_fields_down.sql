-- Manual, guarded rollback for 008_custom_fields.sql. NOT run by any script.
--
-- Refuses to drop while any custom-field data exists, unless the operator
-- explicitly opts in for the session:
--   SET custom_fields.allow_destroy = 'yes';
-- Back up the database first: this permanently deletes custom field data.

DO $$
DECLARE
  n BIGINT;
BEGIN
  SELECT (SELECT count(*) FROM custom_field_values)
       + (SELECT count(*) FROM custom_field_definitions)
    INTO n;
  IF n > 0 AND COALESCE(current_setting('custom_fields.allow_destroy', true), '') <> 'yes' THEN
    RAISE EXCEPTION 'Refusing to drop custom field tables: % row(s) exist. Set custom_fields.allow_destroy = ''yes'' to confirm.', n;
  END IF;
END
$$;

DROP TABLE IF EXISTS custom_field_values;
DROP TABLE IF EXISTS custom_record_state;
DROP TABLE IF EXISTS custom_field_periods;
DROP TABLE IF EXISTS custom_field_definitions;
