import type { CheckResult } from "./checker.ts";

export function discordWebhook(value?: string): string | undefined {
  const url = value?.trim();
  if (!url) return;
  if (!/^https:\/\/discord\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w.-]+$/.test(url)) {
    console.warn("Invalid DISCORD_WEBHOOK_URL. Discord alerts are disabled.");
    return;
  }
  return url;
}

export async function notifyDiscord(webhook: string, result: CheckResult, failures: number, monitor: { id: number; name: string }) {
  const down = result.status === "DOWN";
  const description = down
    ? `${failures} consecutive failures. ${result.error ?? "Health check failed"}`
    : `Health check passed in ${result.responseTime.toFixed(2)} ms.`;

  try {
    const response = await fetch(webhook + "?wait=true", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify({
        allowed_mentions: { parse: [] },
        embeds: [{
          title: down ? "PulseWatch • Incident opened" : "PulseWatch • Service recovered",
          description: description.slice(0, 1000),
          color: down ? 0xdc2626 : 0x16a34a,
          timestamp: result.timestamp,
          fields: [{ name: "Monitor", value: `#${monitor.id} ${monitor.name}` },
            { name: "HTTP status", value: String(result.statusCode ?? "No response") }]
        }]
      })
    });
    if (!response.ok) console.warn(`Discord alert failed (HTTP ${response.status}).`);
    await response.body?.cancel();
  } catch {
    // Network errors may contain the private webhook URL.
    console.warn("Discord alert could not be delivered.");
  }
}
