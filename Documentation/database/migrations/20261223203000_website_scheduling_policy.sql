-- Additive; apply only after staged QA and explicit release approval.
-- NULL keeps legacy confirmed-window behavior. No data backfill or booking edits.
BEGIN;
ALTER TABLE public.sales_controls ADD COLUMN scheduling jsonb;
ALTER TABLE public.sales_controls ADD CONSTRAINT sales_controls_scheduling_object CHECK (
  scheduling IS NULL OR (
    jsonb_typeof(scheduling) = 'object'
    AND scheduling ? 'enabled' AND scheduling ? 'eligibleFishIds'
    AND jsonb_typeof(scheduling->'enabled') = 'boolean'
    AND jsonb_typeof(scheduling->'eligibleFishIds') = 'array'
  )
);
COMMIT;
