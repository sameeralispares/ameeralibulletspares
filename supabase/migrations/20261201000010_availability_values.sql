-- Migration: add on_order and discontinued to the product_availability enum
-- Additive only — no existing rows are changed, no columns are removed.
-- Safe to apply to a live database; existing products keep their current values.

-- Add 'on_order' if not already present
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_enum
    WHERE enumlabel = 'on_order'
      AND enumtypid = 'public.product_availability'::regtype
  ) THEN
    ALTER TYPE public.product_availability ADD VALUE 'on_order';
  END IF;
END;
$$;

-- Add 'discontinued' if not already present
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_enum
    WHERE enumlabel = 'discontinued'
      AND enumtypid = 'public.product_availability'::regtype
  ) THEN
    ALTER TYPE public.product_availability ADD VALUE 'discontinued';
  END IF;
END;
$$;
