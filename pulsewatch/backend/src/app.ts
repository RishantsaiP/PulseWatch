import express from "express";
import { fileURLToPath } from "node:url";
import { checkStats, listMonitors, recentChecks, recentIncidents } from "./database.ts";

export const app = express();

app.get("/api/health", (_request, response) => {
  response.json({ service: "PulseWatch", status: "ok" });
});

// Use the same rolling window across the dashboard's summary and history requests.
app.use(["/api/stats", "/api/checks", "/api/incidents"], (request, response, next) => {
  const range = request.query.range ?? "all";
  const days = new Map([["24h", 1], ["7d", 7], ["30d", 30]]);
  if (typeof range !== "string" || (range !== "all" && !days.has(range))) {
    response.status(400).json({ error: "range must be 24h, 7d, 30d or all" });
    return;
  }
  const duration = days.get(range);
  const asOf = request.query.asOf;
  const until = asOf === undefined ? new Date() : new Date(typeof asOf === "string" ? asOf : NaN);
  if (asOf !== undefined && (!Number.isFinite(until.getTime()) || until.toISOString() !== asOf
      || until.getTime() > Date.now() || until.getTime() < 0)) {
    response.status(400).json({ error: "asOf must be a past ISO timestamp from /api/monitors" });
    return;
  }
  response.locals.until = until;
  response.locals.since = duration ? new Date(until.getTime() - duration * 86400000) : null;
  next();
});

app.get("/api/stats", async (_request, response) => {
  try {
    response.json(await checkStats(response.locals.since, response.locals.until));
  } catch {
    response.status(503).json({ error: "Check statistics are unavailable" });
  }
});

app.get("/api/monitors", async (_request, response) => {
  try {
    const now = new Date();
    const monitors = await listMonitors(now);
    response.json({ monitors, asOf: now.toISOString() });
  } catch {
    response.status(503).json({ error: "Monitor list is unavailable" });
  }
});

function historyLimit(value: unknown = "10") {
  if (typeof value !== "string" || !/^([1-9][0-9]?|100)$/.test(value)) return null;
  return Number(value);
}

app.get("/api/incidents", async (request, response) => {
  const limit = historyLimit(request.query.limit);
  if (limit === null) {
    response.status(400).json({ error: "limit must be an integer from 1 to 100" });
    return;
  }
  try {
    const incidents = await recentIncidents(limit, response.locals.since, response.locals.until);
    response.json({ incidents });
  } catch {
    response.status(503).json({ error: "Incident history is unavailable" });
  }
});

app.get("/api/checks", async (request, response) => {
  const limit = historyLimit(request.query.limit);
  if (limit === null) {
    response.status(400).json({ error: "limit must be an integer from 1 to 100" });
    return;
  }

  try {
    const checks = await recentChecks(limit, response.locals.since, response.locals.until);
    response.json({ checks });
  } catch {
    response.status(503).json({ error: "Check history is unavailable" });
  }
});

app.use(express.static(fileURLToPath(new URL("../../frontend/dist/", import.meta.url))));

app.use((_request, response) => {
  response.status(404).json({ error: "Route not found" });
});
