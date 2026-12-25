import { Pool, type PoolClient } from "pg";
import type { CheckResult } from "./checker.ts";
import { freshness } from "./monitoring.ts";
import { approved, defaults, validateSettings, type Settings, type Target } from "./targets.ts";

export const pool = new Pool({ max: 8, connectionTimeoutMillis: 3000, statement_timeout: 5000, allowExitOnIdle: true });
pool.on("error", () => console.error("Idle PostgreSQL connection lost"));

// Keep the earlier dashboard and worker usable while an owner applies 005.
// Cache only a positive result so a running server can detect the upgrade.
let migrated = false;
export async function hasConfiguration(db: Pool | PoolClient = pool) {
  if (!migrated) {
    const result = await db.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='monitors' AND column_name='revision'");
    migrated = result.rowCount === 1;
  }
  return migrated;
}

async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const value = await work(client);
    await client.query("COMMIT");
    return value;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

const columns = `m.id, m.name, m.url, m.method, m.enabled, m.revision,
  m.interval_seconds AS "intervalSeconds", m.timeout_ms AS "timeoutMs",
  m.failure_threshold AS "failureThreshold", m.expected_status AS "expectedStatus",
  m.latency_threshold_ms AS "latencyThresholdMs", m.validate_json AS "validateJson",
  m.consecutive_failures AS "consecutiveFailures", m.created_at AS "createdAt", m.updated_at AS "updatedAt"`;

export async function activeTargets() {
  if (!await hasConfiguration()) {
    const { rows } = await pool.query("SELECT id,name,url,interval_seconds AS \"intervalSeconds\" FROM public.monitors");
    return rows.map(m => ({ ...defaults, ...m, revision: "0" } as Target))
      .filter(m => m.enabled && approved(m.url, m.method));
  }
  const { rows } = await pool.query<Target>(
    `SELECT ${columns} FROM public.monitors m WHERE enabled AND archived_at IS NULL ORDER BY m.id`
  );
  return rows.filter(m => approved(m.url, m.method));
}

function fields(m: Settings) {
  return [m.name, m.url, m.method, m.intervalSeconds, m.timeoutMs, m.expectedStatus,
    m.failureThreshold, m.latencyThresholdMs, m.validateJson, m.enabled];
}

export async function createMonitor(body: unknown) {
  const settings = validateSettings(body);
  return transaction(async client => {
    const { rows } = await client.query(
      `INSERT INTO public.monitors
       (name,url,method,interval_seconds,timeout_ms,expected_status,failure_threshold,
        latency_threshold_ms,validate_json,enabled)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, fields(settings));
    return (await listMonitors(new Date(), client, rows[0].id))[0];
  });
}

export async function updateMonitor(id: number, body: unknown) {
  return transaction(async client => {
    const { rows } = await client.query<Target>(
      `SELECT ${columns} FROM public.monitors m WHERE id=$1 AND archived_at IS NULL FOR UPDATE`, [id]);
    const old = rows[0];
    if (!old) return null;
    const m = validateSettings(body, old);
    const changed = m.url !== old.url || m.method !== old.method || m.expectedStatus !== old.expectedStatus ||
      m.validateJson !== old.validateJson || m.timeoutMs !== old.timeoutMs;
    await client.query(
      `UPDATE public.monitors SET name=$1,url=$2,method=$3,interval_seconds=$4,timeout_ms=$5,
       expected_status=$6,failure_threshold=$7,latency_threshold_ms=$8,validate_json=$9,enabled=$10,
       updated_at=clock_timestamp(),revision=revision+1,
       observations_since=CASE WHEN $11 OR (NOT enabled AND $10) THEN clock_timestamp() ELSE observations_since END,
       consecutive_failures=CASE WHEN $11 THEN 0 ELSE consecutive_failures END
       WHERE id=$12`, [...fields(m), changed, id]);
    return (await listMonitors(new Date(), client, id))[0];
  });
}

export async function archiveMonitor(id: number) {
  const result = await pool.query(
    `UPDATE public.monitors SET enabled=false,archived_at=clock_timestamp(),updated_at=clock_timestamp(),
     revision=revision+1 WHERE id=$1 AND archived_at IS NULL`, [id]);
  return result.rowCount === 1;
}

export async function monitorExists(id: number) {
  return (await pool.query("SELECT 1 FROM public.monitors WHERE id=$1", [id])).rowCount === 1;
}

export function nextState(previous: number, status: CheckResult["status"], threshold = 3, open = previous >= threshold) {
  const failures = status === "UP" ? 0 : previous + 1;
  return { failures, opened: failures >= threshold && !open, recovered: status === "UP" && open };
}

export async function recordCheck(client: PoolClient, result: CheckResult, target: Pick<Target, "id" | "revision">) {
  const { id, revision } = target;
  const legacy = revision === "0";
  if (legacy && await hasConfiguration(client)) return null;
  const { rows } = legacy
    ? await client.query("SELECT consecutive_failures, 3 AS failure_threshold FROM public.monitors WHERE id=$1 FOR UPDATE", [id])
    : await client.query(
    `SELECT consecutive_failures, failure_threshold FROM public.monitors
     WHERE id=$1 AND revision=$2 AND enabled AND archived_at IS NULL FOR UPDATE`, [id, revision]);
  // Discard late results after an edit, pause or archive.
  if (!rows.length) return null;
  const open = await client.query("SELECT 1 FROM public.incidents WHERE monitor_id=$1 AND resolved_at IS NULL", [id]);
  const state = nextState(rows[0].consecutive_failures, result.status, rows[0].failure_threshold, open.rowCount === 1);

  await client.query(
    `INSERT INTO public.checks
       (monitor_id, status, status_code, response_time_ms, checked_at, error)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, result.status, result.statusCode, result.responseTime, result.timestamp, result.error]
  );
  await client.query(
    "UPDATE public.monitors SET consecutive_failures = $1 WHERE id = $2",
    [state.failures, id]
  );
  if (state.opened) {
    await client.query(
      "INSERT INTO public.incidents (monitor_id, started_at, reason) VALUES ($1, $2, $3)",
      [id, result.timestamp, result.error ?? "Health check failed"]
    );
  } else if (state.recovered) {
    await client.query(
      "UPDATE public.incidents SET resolved_at = $1 WHERE monitor_id = $2 AND resolved_at IS NULL",
      [result.timestamp, id]
    );
  }
  return state;
}


export async function saveCheck(result: CheckResult, target: Target) {
  return transaction(client => recordCheck(client, result, target));
}

export async function checkStats(since: Date | null = null, until = new Date(), db: Pool | PoolClient = pool, id: number | null = null) {
  const archive = await hasConfiguration(db) ? "archived_at" : "NULL::timestamptz";
  // Count each monitor's UTC minute once, even if many checks ran in that minute.
  // Include partial minutes at the edges, but never time before registration.
  const result = await db.query(
    `WITH windows AS (
       SELECT id, GREATEST(created_at, $1::timestamptz) AS start_at, LEAST(${archive}, $2::timestamptz) AS end_at
       FROM public.monitors WHERE created_at <= $2 AND ($3::int IS NULL OR id=$3)
         AND ($1 IS NULL OR ${archive} IS NULL OR ${archive} >= $1)
     )
     SELECT (SELECT COUNT(*) FROM public.incidents
             WHERE ($1 IS NULL OR started_at >= $1) AND started_at <= $2 AND ($3 IS NULL OR monitor_id=$3))::float8 AS "incidentCount",
            (SELECT COALESCE(SUM(1 + FLOOR(EXTRACT(EPOCH FROM end_at) / 60)
                                    - FLOOR(EXTRACT(EPOCH FROM start_at) / 60)), 0)
             FROM windows)::float8 AS "monitorMinutes",
            COUNT(DISTINCT (c.monitor_id, date_trunc('minute', c.checked_at, 'UTC')))::float8 AS "observedMinutes",
            COUNT(*)::float8 AS "totalChecks",
            (COUNT(*) FILTER (WHERE status = 'UP'))::float8 AS "successfulChecks",
            (COUNT(*) FILTER (WHERE status = 'DOWN'))::float8 AS "failedChecks",
            ROUND(100 * AVG((status = 'UP')::int), 2)::float8 AS "checkSuccessRate",
            ROUND(AVG(response_time_ms)::numeric, 2)::float8 AS "averageResponseTime",
            ROUND(MIN(response_time_ms)::numeric, 2)::float8 AS "fastestResponse",
            ROUND(MAX(response_time_ms)::numeric, 2)::float8 AS "slowestResponse"
     FROM public.checks c JOIN windows w ON w.id = c.monitor_id
     WHERE c.checked_at BETWEEN w.start_at AND w.end_at`,
    [since, until, id]
  );
  const stats = result.rows[0];
  return {
    ...stats,
    uptimePercentage: stats.checkSuccessRate, // Legacy check-based field for existing clients.
    availabilityPercentage: null,
    coveragePercentage: stats.monitorMinutes
      ? 100 * stats.observedMinutes / stats.monitorMinutes : null,
    unobservedMinutes: stats.monitorMinutes - stats.observedMinutes
  };
}


export async function listMonitors(now = new Date(), db: Pool | PoolClient = pool, id: number | null = null) {
  const configured = await hasConfiguration(db);
  const fields = configured ? columns + ", m.observations_since" :
    `m.id, m.name, m.url, m.interval_seconds AS "intervalSeconds", m.created_at AS "createdAt",
     m.created_at AS "updatedAt", m.consecutive_failures AS "consecutiveFailures"`;
  const result = await db.query(
    `SELECT ${fields}, c.checked_at, c.status, c.response_time_ms
     FROM public.monitors m
     LEFT JOIN LATERAL (
       SELECT checked_at, status, response_time_ms FROM public.checks
       WHERE monitor_id = m.id AND checked_at <= $1
       ORDER BY checked_at DESC, id DESC LIMIT 1
     ) c ON true
     WHERE ${configured ? "archived_at IS NULL AND" : ""} ($2::int IS NULL OR m.id=$2)
     ORDER BY m.id`, [now, id]
  );
  return result.rows.map(({ checked_at, status, response_time_ms, observations_since, ...row }) => {
    const monitor = configured ? row : { ...defaults, ...row, revision: "0" };
    const lastCheck = checked_at ? { timestamp: checked_at, status, responseTime: response_time_ms } : null;
    const paused = !monitor.enabled || !approved(monitor.url, monitor.method);
    const current = observations_since && checked_at < observations_since ? null : lastCheck;
    return { ...monitor, paused, lastCheck,
      ...freshness(current, monitor.intervalSeconds, { ...monitor, paused } as Settings & { paused: boolean }, now.getTime()) };
  });
}

export async function recentIncidents(limit: number, since: Date | null = null, until = new Date(), db: Pool | PoolClient = pool, id: number | null = null) {
  const result = await db.query(
    `SELECT i.id, i.monitor_id AS "monitorId", m.name AS "monitorName", i.reason,
            i.started_at AS "startedAt", i.resolved_at AS "resolvedAt",
            CASE WHEN i.resolved_at IS NULL THEN 'OPEN' ELSE 'RESOLVED' END AS status,
            EXTRACT(EPOCH FROM i.resolved_at - i.started_at)::float8 AS "durationSeconds"
     FROM (SELECT id, monitor_id, reason, started_at,
                  CASE WHEN resolved_at <= $3 THEN resolved_at END AS resolved_at
           FROM public.incidents WHERE started_at <= $3 AND ($4::int IS NULL OR monitor_id=$4)) i
     JOIN public.monitors AS m ON m.id = i.monitor_id
     WHERE $2::timestamptz IS NULL OR i.started_at >= $2
     ORDER BY i.started_at DESC, i.id DESC
     LIMIT $1`,
    [limit, since, until, id]
  );
  return result.rows;
}

export async function recentChecks(limit: number, since: Date | null = null, until = new Date(), id: number | null = null) {
  const result = await pool.query(
    `SELECT id, monitor_id AS "monitorId", status, status_code AS "statusCode",
            response_time_ms AS "responseTime", checked_at AS "timestamp", error
     FROM public.checks
     WHERE ($2::timestamptz IS NULL OR checked_at >= $2) AND checked_at <= $3 AND ($4::int IS NULL OR monitor_id=$4)
     ORDER BY checked_at DESC, id DESC
     LIMIT $1`,
    [limit, since, until, id]
  );
  return result.rows;
}
