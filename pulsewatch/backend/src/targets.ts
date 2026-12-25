import { policy } from "./monitoring.ts";

export interface Settings {
  name: string;
  url: string;
  method: "GET" | "HEAD";
  intervalSeconds: number;
  timeoutMs: number;
  expectedStatus: number | null;
  failureThreshold: number;
  latencyThresholdMs: number;
  validateJson: boolean;
  enabled: boolean;
}

export interface Target extends Settings {
  id: number;
  revision: string;
  consecutiveFailures: number;
}

const base = "http://127.0.0.1:" + Number(process.env.PORT || 3000);
export const destinations = process.env.NODE_ENV === "production" ? [] : [
  { name: "PulseWatch health", url: base + "/api/health" },
  { name: "Slow response (1.5 s)", url: base + "/api/demo/slow" },
  { name: "Unavailable (503)", url: base + "/api/demo/unavailable" },
  { name: "Empty response (204)", url: base + "/api/demo/empty" },
  { name: "Plain text", url: base + "/api/demo/text" }
];

export function approved(url: string, method: string) {
  return (method === "GET" || method === "HEAD") && destinations.some(d => d.url === url);
}

export const defaults: Settings = {
  name: "", url: "", method: "GET", intervalSeconds: 5, failureThreshold: 3,
  timeoutMs: policy.timeoutMs, expectedStatus: policy.expectedStatus,
  latencyThresholdMs: policy.latencyThresholdMs, validateJson: policy.validateJson,
  enabled: !policy.paused
};

export class InvalidMonitor extends Error {}

export function validateSettings(body: unknown, previous: Settings = defaults): Settings {
  if (!body || typeof body !== "object" || Array.isArray(body) || !Object.keys(body).length)
    throw new InvalidMonitor("Provide a nonempty JSON object");
  if (Object.keys(body).some(key => !Object.hasOwn(defaults, key)))
    throw new InvalidMonitor("Unknown monitor field");
  const m = { ...previous, ...body };
  if (typeof m.name !== "string" || !m.name.trim() || m.name.trim().length > 100 || /[\x00-\x1f]/.test(m.name))
    throw new InvalidMonitor("Name must contain 1 to 100 printable characters");
  if (!approved(m.url, m.method)) throw new InvalidMonitor("Select an approved destination and GET or HEAD");
  if (typeof m.validateJson !== "boolean" || typeof m.enabled !== "boolean")
    throw new InvalidMonitor("enabled and validateJson must be booleans");
  if (m.method === "HEAD" && m.validateJson) throw new InvalidMonitor("HEAD cannot validate a response body");
  for (const [field, min, max] of [
    ["intervalSeconds", 1, 2147483647], ["timeoutMs", 1, 120000], ["failureThreshold", 1, 100],
    ["latencyThresholdMs", 1, 120000], ["expectedStatus", 200, 599]
  ] as const) {
    const value = m[field];
    if (field === "expectedStatus" && value === null) continue;
    if (value === null || !Number.isInteger(value) || value < min || value > max)
      throw new InvalidMonitor(`${field} must be an integer between ${min} and ${max}`);
  }
  return { ...m, name: m.name.trim() };
}
