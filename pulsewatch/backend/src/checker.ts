import { activeTargets, saveCheck } from "./database.ts";
import { discordWebhook, notifyDiscord } from "./discord.ts";
import { approved, type Target } from "./targets.ts";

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

export async function checkHealth(target: Target): Promise<CheckResult> {
  const { url, method, timeoutMs, expectedStatus, validateJson: requireJson } = target;
  if (!target.enabled || !approved(url, method)) throw new Error("Monitor is disabled or unapproved");
  const start = performance.now();
  const signal = AbortSignal.timeout(timeoutMs);
  let response: Response | undefined;
  let errorMessage: string | null = null;
  try {
    response = await fetch(url, { method, redirect: "manual", signal });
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


export async function runCheck(target: Target, store = saveCheck, webhook?: string) {
  const result = await checkHealth(target);
  console.log(`Monitor #${target.id}`, result);
  const state = await store(result, target);
  if (!state) return;
  if (state.opened) console.error(`INCIDENT: Monitor #${target.id} is down`);
  if (state.recovered) console.log(`RECOVERY: Monitor #${target.id} is back online`);
  if (webhook && (state.opened || state.recovered)) {
    await notifyDiscord(webhook, result, state.failures, target);
  }
}

// One in-flight promise per ID. Completion sets the next due time without
// making fast targets wait for slow requests or Discord deliveries.
export class Scheduler {
  private jobs = new Map<number, { revision: string; due: number; running: boolean }>();

  tick(targets: Target[], check: (target: Target) => Promise<void>, now = Date.now) {
    const active = new Set<number>();
    for (const target of targets) {
      if (!target.enabled || !approved(target.url, target.method)) continue;
      active.add(target.id);
      const job = this.jobs.get(target.id) ?? { revision: target.revision, due: 0, running: false };
      if (job.running || (job.revision === target.revision && now() < job.due)) continue;
      job.revision = target.revision;
      job.running = true;
      this.jobs.set(target.id, job);
      void check(target).catch(() => {
        console.error(`Monitor #${target.id} cycle failed. Retrying next interval.`);
      }).finally(() => {
        job.running = false;
        job.due = now() + target.intervalSeconds * 1000;
      });
    }
    for (const [id, job] of this.jobs) {
      if (!active.has(id) && !job.running) this.jobs.delete(id);
    }
  }
}

if (import.meta.main) {
  const webhook = discordWebhook(process.env.DISCORD_WEBHOOK_URL);
  console.log(webhook ? "Discord alerts enabled" : "Discord alerts disabled");
  const scheduler = new Scheduler();
  async function poll() {
    try {
      scheduler.tick(await activeTargets(), target => runCheck(target, saveCheck, webhook));
    } catch {
      console.warn("Could not load approved monitors. Retrying.");
    } finally {
      setTimeout(poll, 1000);
    }
  }
  void poll();
}
