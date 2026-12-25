import { healthUrl, monitorInterval, nextState, saveCheck } from "./database.ts";
import { discordWebhook, notifyDiscord } from "./discord.ts";
import { policy, type Policy } from "./monitoring.ts";

export interface CheckResult {
  status: "UP" | "DOWN";
  statusCode: number | null;
  responseTime: number;
  timestamp: string;
  error: string | null;
}

const bodyLimit = 64 * 1024;

async function validateJson(response: Response): Promise<string | null> {
  if (!response.body) return "Server returned invalid JSON";
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > bodyLimit) return "JSON response exceeds 64 KiB";
      text += decoder.decode(value, { stream: true });
    }
    JSON.parse(text + decoder.decode());
    return null;
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException)?.code === "ERR_ENCODING_INVALID_ENCODED_DATA") {
      return "Server returned invalid JSON";
    }
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export async function checkHealth(options: Partial<Policy> = {}): Promise<CheckResult> {
  const { timeoutMs, expectedStatus, validateJson: requireJson } = { ...policy, ...options };
  const start = performance.now();
  const signal = AbortSignal.timeout(timeoutMs);
  let response: Response | undefined;
  let errorMessage: string | null = null;
  try {
    response = await fetch(healthUrl, { redirect: "manual", signal });
    const matches = expectedStatus === null ? response.ok : response.status === expectedStatus;
    if (!matches) {
      errorMessage = `HTTP ${response.status}`;
    } else if (requireJson) {
      errorMessage = await validateJson(response);
    }
  } catch (error) {
    errorMessage = signal.aborted || (error instanceof Error && error.name === "TimeoutError")
      ? "Request timed out"
      : "Unable to connect to server";
  } finally {
    // Status-only checks finish at headers. Discard unread data, including oversized streams.
    void response?.body?.cancel().catch(() => {});
  }
  return {
    status: errorMessage === null ? "UP" : "DOWN",
    statusCode: response?.status ?? null,
    responseTime: performance.now() - start,
    timestamp: new Date().toISOString(),
    error: errorMessage
  };
}

let consecutiveFailures = 0;

async function runCheck(store?: typeof saveCheck, webhook?: string) {
  const result = await checkHealth();
  let state = nextState(consecutiveFailures, result.status);
  let saved = false;
  if (store) {
    try {
      state = await store(result);
      saved = true;
    } catch {
      console.error("Database write failed. Using memory for this check.");
    }
  }
  consecutiveFailures = state.failures;
  if (result.status === "UP") console.log(result);
  else console.error(result);
  if (state.opened) console.error("INCIDENT: API is down");
  if (state.recovered) console.log("RECOVERY: API is back online");
  console.log(`Consecutive failures: ${consecutiveFailures}`);
  if (saved && webhook && (state.opened || state.recovered)) {
    await notifyDiscord(webhook, result, state.failures);
  }
}

export async function monitor(store?: typeof saveCheck, webhook?: string, readInterval?: typeof monitorInterval) {
  let seconds = 5;
  try {
    if (policy.paused) return;
    if (readInterval) {
      try {
        seconds = await readInterval();
      } catch {
        console.warn("Monitor interval unavailable. Using five seconds.");
      }
    }
    await runCheck(store, webhook);
  } catch {
    console.error("Unexpected monitoring error. Retrying next cycle.");
  } finally {
    setTimeout(() => monitor(store, webhook, readInterval), seconds * 1000);
  }
}

if (import.meta.main) {
  const webhook = discordWebhook(process.env.DISCORD_WEBHOOK_URL);
  console.log(webhook ? "Discord alerts enabled" : "Discord alerts disabled");
  if (policy.paused) console.log("Monitoring paused. Restart after changing MONITOR_PAUSED.");
  void monitor(saveCheck, webhook, monitorInterval);
}
