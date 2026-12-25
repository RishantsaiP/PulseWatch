import { Pool, type PoolClient } from "pg";
import type { CheckResult } from "./checker.ts";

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

export async function checkStats(since: Date | null = null) {
  const result = await pool.query(
    `SELECT (SELECT COUNT(*) FROM public.incidents
             WHERE $1::timestamptz IS NULL OR started_at >= $1)::float8 AS "incidentCount",
            COUNT(*)::float8 AS "totalChecks",
            (COUNT(*) FILTER (WHERE status = 'UP'))::float8 AS "successfulChecks",
            (COUNT(*) FILTER (WHERE status = 'DOWN'))::float8 AS "failedChecks",
            ROUND(100 * AVG((status = 'UP')::int), 2)::float8 AS "uptimePercentage",
            ROUND(AVG(response_time_ms)::numeric, 2)::float8 AS "averageResponseTime",
            ROUND(MIN(response_time_ms)::numeric, 2)::float8 AS "fastestResponse",
            ROUND(MAX(response_time_ms)::numeric, 2)::float8 AS "slowestResponse"
     FROM public.checks WHERE $1::timestamptz IS NULL OR checked_at >= $1`,
    [since]
  );
  return result.rows[0];
}

export async function listMonitors() {
  const result = await pool.query(
    `SELECT id, name, url, interval_seconds AS "intervalSeconds",
            consecutive_failures AS "consecutiveFailures", created_at AS "createdAt"
     FROM public.monitors
     ORDER BY id`
  );
  return result.rows;
}

export async function recentIncidents(limit: number, since: Date | null = null, db: Pool | PoolClient = pool) {
  const result = await db.query(
    `SELECT i.id, i.monitor_id AS "monitorId", m.name AS "monitorName", i.reason,
            i.started_at AS "startedAt", i.resolved_at AS "resolvedAt",
            CASE WHEN i.resolved_at IS NULL THEN 'OPEN' ELSE 'RESOLVED' END AS status,
            EXTRACT(EPOCH FROM i.resolved_at - i.started_at)::float8 AS "durationSeconds"
     FROM public.incidents AS i
     JOIN public.monitors AS m ON m.id = i.monitor_id
     WHERE $2::timestamptz IS NULL OR i.started_at >= $2
     ORDER BY i.started_at DESC, i.id DESC
     LIMIT $1`,
    [limit, since]
  );
  return result.rows;
}

export async function recentChecks(limit: number, since: Date | null = null) {
  const result = await pool.query(
    `SELECT id, monitor_id AS "monitorId", status, status_code AS "statusCode",
            response_time_ms AS "responseTime", checked_at AS "timestamp", error
     FROM public.checks
     WHERE $2::timestamptz IS NULL OR checked_at >= $2
     ORDER BY id DESC
     LIMIT $1`,
    [limit, since]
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
