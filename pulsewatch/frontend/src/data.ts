import { useEffect, useState } from "react";

export interface Check {
  id: string;
  monitorId: number;
  status: "UP" | "DOWN";
  statusCode: number | null;
  responseTime: number;
  timestamp: string;
  error: string | null;
}
export interface Settings {
  method: "GET" | "HEAD";
  failureThreshold: number;
  enabled: boolean;
  timeoutMs: number;
  latencyThresholdMs: number;
  expectedStatus: number | null;
  validateJson: boolean;
  name: string;
  url: string;
  intervalSeconds: number;
}

export interface Monitor extends Settings {
  id: number;
  updatedAt: string;
  consecutiveFailures: number;
  createdAt: string;
  status: "UP" | "DOWN" | "DEGRADED" | "STALE" | "UNKNOWN" | "PAUSED";
  staleAt: string | null;
  lastCheck: Pick<Check, "timestamp" | "responseTime" | "status"> | null;
}

export interface Incident {
  id: string;
  monitorId: number;
  monitorName: string;
  status: "OPEN" | "RESOLVED";
  startedAt: string;
  resolvedAt: string | null;
  durationSeconds: number | null;
  reason: string;
}
export interface Stats {
  totalChecks: number;
  successfulChecks: number;
  failedChecks: number;
  checkSuccessRate: number | null;
  monitorMinutes: number;
  observedMinutes: number;
  unobservedMinutes: number;
  coveragePercentage: number | null;
  averageResponseTime: number | null;
  fastestResponse: number | null;
  slowestResponse: number | null;
  incidentCount: number;
}
interface Management {
  migrationRequired: boolean;
  destinations: { name: string; url: string }[];
  defaults: Settings;
}

export interface Dashboard extends Management {
  refresh: () => void;
  asOf: string;
  checks: Check[];
  monitors: Monitor[];
  incidents: Incident[];
  stats: Stats;
  synced: number;
  range: string;
}
export const ranges = {
  all: "All time",
  "24h": "Last 24 hours",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
};
export function period(range: string) {
  return ranges[range as keyof typeof ranges];
}
export const speeds = {
  "0": "Manual",
  "5": "Every 5 seconds",
  "15": "Every 15 seconds",
  "30": "Every 30 seconds",
  "60": "Every minute",
};

export function usePreference(key: string, fallback: string) {
  const [value, set] = useState(() => {
    try {
      return localStorage.getItem("pulsewatch." + key) ?? fallback;
    } catch {
      return fallback;
    }
  });
  return [
    value,
    (next: string) => {
      set(next);
      try {
        localStorage.setItem("pulsewatch." + key, next);
      } catch {
        /* Preferences still work for this session. */
      }
    },
  ] as const;
}

export async function read<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch("/api/" + path, { signal, cache: "no-store" });
  if (!response.ok) throw new Error("Cannot load " + path.split("?")[0]);
  return response.json();
}

async function readMonitors(signal: AbortSignal) {
  const requested = Date.now();
  const { monitors, asOf, migrationRequired, destinations, defaults } = await read<Management & { monitors: Monitor[]; asOf: string }>("monitors", signal);
  // Use the server's clock for expiry, conservatively including time in flight.
  return { monitors, asOf, migrationRequired, destinations, defaults, serverOffset: Date.parse(asOf) - requested };
}

function deadline(m: Monitor) {
  return m.staleAt && m.status !== "STALE" ? Date.parse(m.staleAt) : Infinity;
}

// Recheck the remaining time after long waits or a system clock adjustment.
function atDeadline(time: number, callback: () => void) {
  let timer: number;
  function wait() {
    const remaining = time - Date.now();
    if (remaining <= 0) callback();
    else timer = window.setTimeout(wait, Math.min(remaining, 2_147_483_647));
  }
  wait();
  return () => clearTimeout(timer);
}

export function useDashboard(range: string, seconds: number) {
  const [snapshot, setSnapshot] = useState<Omit<Dashboard, "monitors" | "refresh">>();
  const [health, setHealth] = useState<Awaited<ReturnType<typeof readMonitors>>>();
  const [error, setError] = useState<"API offline" | "Sync failed" | null>(null);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [, expire] = useState(0);
  useEffect(() => {
    let timer: number;
    const controller = new AbortController();
    async function load() {
      setBusy(true);
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
      let gotMonitors = false;
      try {
        const current = await readMonitors(signal);
        if (controller.signal.aborted) return;
        gotMonitors = true;
        setHealth(current);
        const query = "?" + new URLSearchParams({ range, asOf: current.asOf });
        const [stats, { checks }, { incidents }] = await Promise.all([
          read<Stats>("stats" + query, signal),
          read<{ checks: Check[] }>("checks" + query + "&limit=100", signal),
          read<{ incidents: Incident[] }>("incidents" + query + "&limit=100", signal),
        ]);
        if (controller.signal.aborted) return;
        setSnapshot({ stats, checks, incidents, asOf: current.asOf, migrationRequired: current.migrationRequired, destinations: current.destinations, defaults: current.defaults, synced: Date.now(), range });
        setError(null);
      } catch {
        if (!controller.signal.aborted) setError(gotMonitors ? "Sync failed" : "API offline");
      } finally {
        if (!controller.signal.aborted) {
          setBusy(false);
          if (seconds > 0) timer = window.setTimeout(load, seconds * 1000);
        }
      }
    }
    load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [range, seconds, revision]);
  // A saved view must also expire between polls, in manual mode, and during an outage.
  useEffect(() => {
    if (!health) return;
    const deadlines = health.monitors.map(deadline).filter(Number.isFinite);
    if (!deadlines.length) return;
    const controller = new AbortController();
    const timers = [...new Set(deadlines)].map((time) => atDeadline(time - health.serverOffset, async () => {
      expire(n => n + 1);
      if (!seconds || controller.signal.aborted) return;
      try {
        const current = await readMonitors(AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]));
        // Never overwrite a newer full sync with a late freshness request.
        setHealth(previous => previous === health ? current : previous);
      } catch {
        if (!controller.signal.aborted) setError("API offline");
      }
    }));
    const wake = () => expire(n => n + 1);
    document.addEventListener("visibilitychange", wake);
    return () => {
      document.removeEventListener("visibilitychange", wake);
      timers.forEach(cancel => cancel());
      controller.abort();
    };
  }, [health, seconds]);
  const data = snapshot?.range === range ? snapshot : undefined;
  const now = Date.now() + (health?.serverOffset ?? 0);
  const monitors = health?.monitors.map(m =>
    deadline(m) <= now ? { ...m, status: "STALE" as const } : m
  ) ?? [];
  const refresh = () => setRevision(n => n + 1);
  return {
    data: data && { ...data, monitors, refresh },
    // Expire the badge immediately. In automatic mode wait for verification
    // before announcing a worker outage to screen readers on every poll.
    stale: (seconds && !error ? health?.monitors : monitors)?.some(m => m.status === "STALE"),
    unknown: monitors.some(m => m.status === "UNKNOWN"),
    lastSync: snapshot?.synced,
    lastCheck: health?.monitors.reduce((latest, monitor) =>
      Math.max(latest, monitor.lastCheck ? Date.parse(monitor.lastCheck.timestamp) : 0), 0),
    busy,
    error,
    refresh,
  };
}

export function format(value: number | null, digits = 2) {
  return value === null ? "—" : value.toLocaleString("en-US", { maximumFractionDigits: digits });
}

export function duration(seconds: number | null) {
  if (seconds === null) return "Ongoing";
  const whole = Math.floor(seconds);
  if (whole >= 3600) return Math.floor(whole / 3600) + "h " + Math.floor((whole % 3600) / 60) + "m";
  return whole >= 60 ? Math.floor(whole / 60) + "m " + (whole % 60) + "s" : format(seconds, 1) + "s";
}

export function makeClock(utc: boolean) {
  const timeZone = utc ? "UTC" : undefined;
  const time = new Intl.DateTimeFormat("en-GB", { timeZone, timeStyle: "medium" });
  const day = new Intl.DateTimeFormat("en-GB", { timeZone, month: "short", day: "numeric" });
  return (when: string | number, includeDay = false) => {
    const date = new Date(when);
    return (includeDay ? day.format(date) + ", " : "") + time.format(date);
  };
}
export type Clock = ReturnType<typeof makeClock>;
