BEGIN;

CREATE SCHEMA IF NOT EXISTS pondfish_auth;
REVOKE ALL ON SCHEMA pondfish_auth FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS pondfish_auth.customer_otps (
  mobile_number text PRIMARY KEY,
  challenge_id uuid NOT NULL,
  otp_hash text NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS pondfish_auth.otp_limits (
  key text PRIMARY KEY,
  started_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  last_attempt_at timestamptz
);

ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS customers_one_demo ON public.customers (is_demo) WHERE is_demo;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false;

COMMIT;
