BEGIN;

CREATE SCHEMA IF NOT EXISTS pondfish_auth;
REVOKE ALL ON SCHEMA pondfish_auth FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS pondfish_auth.staff_login_limits (
  key text PRIMARY KEY,
  failure_count integer NOT NULL CHECK (failure_count > 0),
  last_failed_at timestamptz NOT NULL,
  locked_until timestamptz
);

ALTER TABLE public.admins ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;

COMMIT;
