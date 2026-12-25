BEGIN;
ALTER TABLE public.monitors
  ADD COLUMN method text NOT NULL DEFAULT 'GET' CHECK (method IN ('GET','HEAD')),
  ADD COLUMN timeout_ms integer NOT NULL DEFAULT 5000 CHECK (timeout_ms BETWEEN 1 AND 120000),
  ADD COLUMN expected_status smallint CHECK (expected_status BETWEEN 200 AND 599),
  ADD COLUMN failure_threshold integer NOT NULL DEFAULT 3 CHECK (failure_threshold BETWEEN 1 AND 100),
  ADD COLUMN latency_threshold_ms integer NOT NULL DEFAULT 1000 CHECK (latency_threshold_ms BETWEEN 1 AND 120000),
  ADD COLUMN validate_json boolean NOT NULL DEFAULT false CHECK (NOT validate_json OR method = 'GET'),
  ADD COLUMN enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN archived_at timestamptz,
  ADD COLUMN revision bigint NOT NULL DEFAULT 1,
  ADD COLUMN observations_since timestamptz;

CREATE INDEX checks_by_monitor_time ON public.checks (monitor_id, checked_at DESC, id DESC);
CREATE INDEX incidents_by_monitor_time ON public.incidents (monitor_id, started_at DESC, id DESC);

GRANT INSERT (name, url, interval_seconds, method, timeout_ms, expected_status, failure_threshold,
              latency_threshold_ms, validate_json, enabled) ON public.monitors TO pulsewatch_app;
GRANT UPDATE (name, url, interval_seconds, method, timeout_ms, expected_status, failure_threshold,
              latency_threshold_ms, validate_json, enabled, updated_at, archived_at, revision,
              observations_since) ON public.monitors TO pulsewatch_app;
COMMIT;
