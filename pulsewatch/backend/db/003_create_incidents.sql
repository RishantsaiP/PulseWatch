CREATE TABLE public.incidents (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    monitor_id INTEGER NOT NULL REFERENCES public.monitors(id),
    started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- NULL means the incident is still open.
    resolved_at TIMESTAMPTZ,
    reason TEXT NOT NULL,
    CHECK (resolved_at >= started_at)
);
