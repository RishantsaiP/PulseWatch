ALTER TABLE public.monitors
    ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0
    CHECK (consecutive_failures >= 0);

CREATE UNIQUE INDEX one_open_incident_per_monitor
    ON public.incidents (monitor_id) WHERE resolved_at IS NULL;

INSERT INTO public.monitors (name, url)
SELECT 'PulseWatch', 'http://127.0.0.1:3000/api/health'
WHERE NOT EXISTS (
    SELECT 1 FROM public.monitors WHERE url = 'http://127.0.0.1:3000/api/health'
);

-- Create the login separately so its password never enters this migration.
GRANT CONNECT ON DATABASE pulsewatch TO pulsewatch_app;
GRANT USAGE ON SCHEMA public TO pulsewatch_app;
GRANT SELECT ON public.monitors, public.checks, public.incidents TO pulsewatch_app;
GRANT UPDATE (consecutive_failures) ON public.monitors TO pulsewatch_app;
GRANT INSERT ON public.checks, public.incidents TO pulsewatch_app;
GRANT UPDATE (resolved_at) ON public.incidents TO pulsewatch_app;
