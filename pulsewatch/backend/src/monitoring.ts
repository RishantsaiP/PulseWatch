// The API and worker read the same policy for the one approved local target.
export function readPolicy(env: NodeJS.ProcessEnv) {
  function integer(key: string, fallback: number, min: number, max: number) {
    const value = env[key]?.trim();
    if (!value) return fallback;
    if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) {
      throw new Error(`${key} must be an integer between ${min} and ${max}`);
    }
    return Number(value);
  }
  function flag(key: string) {
    const value = env[key]?.trim().toLowerCase();
    if (!value || value === "false") return false;
    if (value === "true") return true;
    throw new Error(`${key} must be true or false`);
  }
  return {
    expectedStatus: integer("MONITOR_EXPECTED_STATUS", 0, 200, 599) || null,
    timeoutMs: integer("MONITOR_TIMEOUT_MS", 5000, 1, 120000),
    latencyThresholdMs: integer("MONITOR_LATENCY_THRESHOLD_MS", 1000, 1, 120000),
    validateJson: flag("MONITOR_VALIDATE_JSON"),
    paused: flag("MONITOR_PAUSED")
  };
}

export type Policy = ReturnType<typeof readPolicy>;
export const policy = readPolicy(process.env);

interface LatestCheck {
  status: "UP" | "DOWN";
  responseTime: number;
  timestamp: Date;
}

// A check is scheduled after completion. Allow one request timeout plus a
// second for scheduling and persistence before treating a result as expired.
export function freshness(last: LatestCheck | null, intervalSeconds: number, config: Policy, now: number) {
  if (config.paused) return { status: "PAUSED", staleAt: null };
  if (!last || last.timestamp.getTime() > now) return { status: "UNKNOWN", staleAt: null };
  const staleAt = new Date(last.timestamp.getTime() + intervalSeconds * 1000 + config.timeoutMs + 1000);
  if (now >= staleAt.getTime()) return { status: "STALE", staleAt };
  if (last.status === "DOWN") return { status: "DOWN", staleAt };
  return { status: last.responseTime > config.latencyThresholdMs ? "DEGRADED" : "UP", staleAt };
}
