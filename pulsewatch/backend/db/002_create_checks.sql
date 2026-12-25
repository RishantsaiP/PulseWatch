-- Each row records one completed check of an existing monitor.
CREATE TABLE public.checks (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    monitor_id INTEGER NOT NULL REFERENCES public.monitors(id),
    status VARCHAR(4) NOT NULL CHECK (status IN ('UP', 'DOWN')),
    -- A connection failure can occur before any HTTP response arrives.
    status_code SMALLINT CHECK (status_code BETWEEN 100 AND 599),
    response_time_ms DOUBLE PRECISION NOT NULL CHECK (response_time_ms >= 0),
    checked_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    error TEXT
);
