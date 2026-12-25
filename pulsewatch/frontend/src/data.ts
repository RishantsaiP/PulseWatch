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
export interface Monitor {
  id: number;
  name: string;
  url: string;
  intervalSeconds: number;
  consecutiveFailures: number;
  createdAt: string;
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
  uptimePercentage: number | null;
  averageResponseTime: number | null;
  fastestResponse: number | null;
  slowestResponse: number | null;
  incidentCount: number;
}
export interface Dashboard {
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

async function read<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch("/api/" + path, { signal, cache: "no-store" });
  if (!response.ok) throw new Error("Cannot load " + path.split("?")[0]);
  return response.json();
}

export function useDashboard(range: string, seconds: number) {
  const [snapshot, setSnapshot] = useState<Dashboard>();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let timer: number;
    const controller = new AbortController();
    async function load() {
      setBusy(true);
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
      const query = "?range=" + encodeURIComponent(range);
      try {
        const [stats, { monitors }, { checks }, { incidents }] = await Promise.all([
          read<Stats>("stats" + query, signal),
          read<{ monitors: Monitor[] }>("monitors", signal),
          read<{ checks: Check[] }>("checks" + query + "&limit=100", signal),
          read<{ incidents: Incident[] }>("incidents" + query + "&limit=100", signal),
        ]);
        if (controller.signal.aborted) return;
        setSnapshot({ stats, monitors, checks, incidents, synced: Date.now(), range });
        setError(false);
      } catch {
        if (!controller.signal.aborted) setError(true);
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
  return {
    data: snapshot?.range === range ? snapshot : undefined,
    busy,
    error,
    refresh: () => setRevision((n) => n + 1),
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
