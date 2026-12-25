import { healthUrl, nextState, saveCheck } from "./database.ts";
import { discordWebhook, notifyDiscord } from "./discord.ts";

export interface CheckResult {
  status: "UP" | "DOWN";
  statusCode: number | null;
  responseTime: number;
  timestamp: string;
  error: string | null;
}

export async function checkHealth(): Promise<CheckResult> {
  const start = performance.now();
  let statusCode: number | null = null;
  let errorMessage: string | null = null;
  let data: unknown;

  try {
    const response = await fetch(healthUrl, {
      redirect: "error",
      signal: AbortSignal.timeout(5000)
    });
    statusCode = response.status;
    data = await response.json();
    if (!response.ok) {
      errorMessage = response.statusText || `HTTP ${statusCode}`;
    }
  } catch (error) {
    if (error instanceof SyntaxError) {
      errorMessage = "Server returned invalid JSON";
    } else if (error instanceof Error && error.name === "TimeoutError") {
      errorMessage = "Request timed out";
    } else {
      errorMessage = "Unable to connect to server";
    }
    process.exitCode = 1;
  }

  const result: CheckResult = {
    status: errorMessage === null ? "UP" : "DOWN",
    statusCode,
    responseTime: performance.now() - start,
    timestamp: new Date().toISOString(),
    error: errorMessage
  };
  if (data !== undefined) {
    console.log("Response:", data);
  }
  return result;
}

let consecutiveFailures = 0;

export async function monitor(store?: typeof saveCheck, webhook?: string) {
  const result = await checkHealth();
  let state = nextState(consecutiveFailures, result.status);
  let saved = false;
  if (store) {
    try {
      state = await store(result);
      saved = true;
    } catch (error) {
      console.error("Database write failed. Using memory for this check.",
        error instanceof Error ? error.message : "Database unavailable");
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
  setTimeout(() => monitor(store, webhook), 5000);
}

if (import.meta.main) {
  const webhook = discordWebhook(process.env.DISCORD_WEBHOOK_URL);
  console.log(webhook ? "Discord alerts enabled" : "Discord alerts disabled");
  monitor(saveCheck, webhook);
}
