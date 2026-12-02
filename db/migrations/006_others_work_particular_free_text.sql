-- Allow free-text Particular values on others_works (no fixed GST/Shot/Con enum).
ALTER TABLE others_works
  DROP CONSTRAINT IF EXISTS others_works_particular_check;
