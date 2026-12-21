-- Keep inventory arithmetic exact to one gram. No historical movements are rewritten.
DO $inventory_precision$
DECLARE
  previous_timeout text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '2s', true);
  LOCK TABLE public.inventory IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (
    SELECT 1 FROM public.inventory AS i
    CROSS JOIN LATERAL (VALUES (i.physical_quantity), (i.available_quantity), (i.reserved_quantity)) AS q(kg)
    WHERE kg::text::numeric IS DISTINCT FROM kg::numeric(18,3)
  ) THEN
    RAISE EXCEPTION 'Inventory contains sub-gram values. Investigate before converting.';
  END IF;

  ALTER TABLE public.inventory
    ALTER COLUMN physical_quantity TYPE numeric(18,3) USING physical_quantity::text::numeric,
    ALTER COLUMN reserved_quantity TYPE numeric(18,3) USING reserved_quantity::text::numeric,
    ALTER COLUMN available_quantity TYPE numeric(18,3) USING available_quantity::text::numeric;

  IF EXISTS (
    SELECT 1 FROM public.inventory
    WHERE physical_quantity IS DISTINCT FROM available_quantity + reserved_quantity
  ) THEN
    RAISE EXCEPTION 'Inventory does not balance. Rolling back precision change.';
  END IF;
  PERFORM set_config('lock_timeout', previous_timeout, true);
END
$inventory_precision$;
