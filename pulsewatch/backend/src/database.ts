import { Pool, type PoolClient } from "pg";
import type { CheckResult } from "./checker.ts";
import { freshness, policy } from "./monitoring.ts";

export const healthUrl = "http://127.0.0.1:3000/api/health";
const failureThreshold = 3;

export function nextState(previous: number, status: CheckResult["status"]) {
  const failures = status === "UP" ? 0 : previous + 1;
  const opened = failures === failureThreshold;
  const recovered = status === "UP" && previous >= failureThreshold;
  return { failures, opened, recovered };
}

// Keep all statements on one connection so the caller can commit them together.
export async function recordCheck(client: PoolClient, result: CheckResult) {
  const monitor = await client.query<{ id: number; consecutive_failures: number }>(
    "SELECT id, consecutive_failures FROM public.monitors WHERE url = $1 FOR UPDATE",
    [healthUrl]
  );
  if (monitor.rowCount !== 1) throw new Error("Expected exactly one local health monitor");
  const { id, consecutive_failures } = monitor.rows[0];
  const state = nextState(consecutive_failures, result.status);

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

const pool = new Pool({ max: 2, connectionTimeoutMillis: 3000, statement_timeout: 5000, allowExitOnIdle: true });
pool.on("error", () => console.error("Idle PostgreSQL connection lost"));

export async function monitorInterval() {
  const { rows } = await pool.query(
    "SELECT interval_seconds FROM public.monitors WHERE url = $1", [healthUrl]
  );
  if (rows.length !== 1) throw new Error("Expected exactly one local monitor");
  return rows[0].interval_seconds as number;
}

export async function checkStats(since: Date | null = null, until = new Date(), db: Pool | PoolClient = pool) {
  // Count each monitor's UTC minute once, even if many checks ran in that minute.
  // Include partial minutes at the edges, but never time before registration.
  const result = await db.query(
    `WITH windows AS (
       SELECT id, GREATEST(created_at, $1::timestamptz) AS start_at
       FROM public.monitors WHERE created_at <= $2
     )
     SELECT (SELECT COUNT(*) FROM public.incidents
             WHERE ($1 IS NULL OR started_at >= $1) AND started_at <= $2)::float8 AS "incidentCount",
            (SELECT COALESCE(SUM(1 + FLOOR(EXTRACT(EPOCH FROM $2::timestamptz) / 60)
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
     WHERE c.checked_at BETWEEN w.start_at AND $2`,
    [since, until]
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

export async function listMonitors(now = new Date(), db: Pool | PoolClient = pool) {
  const result = await db.query(
    `SELECT m.id, m.name, m.url, m.interval_seconds AS "intervalSeconds",
            m.consecutive_failures AS "consecutiveFailures", m.created_at AS "createdAt",
            c.checked_at, c.status, c.response_time_ms
     FROM public.monitors m
     LEFT JOIN LATERAL (
       SELECT checked_at, status, response_time_ms FROM public.checks
       WHERE monitor_id = m.id AND checked_at <= $1
       ORDER BY checked_at DESC, id DESC LIMIT 1
     ) c ON true
     ORDER BY m.id`, [now]
  );
  return result.rows.map(({ checked_at, status, response_time_ms, ...monitor }) => {
    const lastCheck = checked_at
      ? { timestamp: checked_at, status, responseTime: response_time_ms } : null;
    return {
      ...monitor, ...policy, lastCheck,
      ...freshness(lastCheck, monitor.intervalSeconds, policy, now.getTime())
    };
  });
}

export async function recentIncidents(limit: number, since: Date | null = null, until = new Date(), db: Pool | PoolClient = pool) {
  const result = await db.query(
    `SELECT i.id, i.monitor_id AS "monitorId", m.name AS "monitorName", i.reason,
            i.started_at AS "startedAt", i.resolved_at AS "resolvedAt",
            CASE WHEN i.resolved_at IS NULL THEN 'OPEN' ELSE 'RESOLVED' END AS status,
            EXTRACT(EPOCH FROM i.resolved_at - i.started_at)::float8 AS "durationSeconds"
     FROM (SELECT id, monitor_id, reason, started_at,
                  CASE WHEN resolved_at <= $3 THEN resolved_at END AS resolved_at
           FROM public.incidents WHERE started_at <= $3) i
     JOIN public.monitors AS m ON m.id = i.monitor_id
     WHERE $2::timestamptz IS NULL OR i.started_at >= $2
     ORDER BY i.started_at DESC, i.id DESC
     LIMIT $1`,
    [limit, since, until]
  );
  return result.rows;
}

export async function recentChecks(limit: number, since: Date | null = null, until = new Date()) {
  const result = await pool.query(
    `SELECT id, monitor_id AS "monitorId", status, status_code AS "statusCode",
            response_time_ms AS "responseTime", checked_at AS "timestamp", error
     FROM public.checks
     WHERE ($2::timestamptz IS NULL OR checked_at >= $2) AND checked_at <= $3
     ORDER BY checked_at DESC, id DESC
     LIMIT $1`,
    [limit, since, until]
  );
  return result.rows;
}

export async function saveCheck(result: CheckResult) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const state = await recordCheck(client, result);
    await client.query("COMMIT");
    return state;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
