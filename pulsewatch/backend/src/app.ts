import express, { type ErrorRequestHandler } from "express";
import { fileURLToPath } from "node:url";
import { archiveMonitor, checkStats, createMonitor, hasConfiguration, listMonitors, monitorExists,
  recentChecks, recentIncidents, updateMonitor } from "./database.ts";
import { defaults, destinations, InvalidMonitor } from "./targets.ts";

export const app = express();

app.get("/api/health", (_request, response) => {
  response.json({ service: "PulseWatch", status: "ok" });
});


if (process.env.NODE_ENV !== "production") {
  app.get("/api/demo/slow", (_req, res) => {
    const timer = setTimeout(() => res.json({ status: "slow" }), 1500);
    res.once("close", () => clearTimeout(timer));
  });
  app.get("/api/demo/unavailable", (_req, res) => res.status(503).json({ status: "unavailable" }));
  app.get("/api/demo/empty", (_req, res) => res.status(204).end());
  app.get("/api/demo/text", (_req, res) => res.type("text").send("OK"));
}

app.use("/api/monitors", async (req, res, next) => {
  if (["POST", "PATCH", "DELETE"].includes(req.method)) {
    const origin = req.get("origin");
    if (origin && origin !== "http://" + req.get("host")) {
      res.status(403).json({ error: "Cross-origin writes are disabled" });
      return;
    }
    if (!await hasConfiguration()) {
      res.status(503).json({ error: "Monitor management requires migration 005" });
      return;
    }
    if (req.method !== "DELETE" && !req.is("application/json")) {
      res.status(415).json({ error: "Send application/json" });
      return;
    }
  }
  next();
}, express.json({ limit: "8kb" }));

app.param("id", (_req, res, next, value) => {
  if (!/^[1-9]\d*$/.test(value) || Number(value) > 2147483647) {
    res.status(400).json({ error: "Invalid monitor ID" });
    return;
  }
  res.locals.id = Number(value);
  next();
});

const missing = { error: "Monitor not found" };

app.get("/api/monitors", async (_req, res) => {
  const now = new Date();
  const configured = await hasConfiguration();
  res.json({ monitors: await listMonitors(now), asOf: now,
    destinations: configured ? destinations : [], defaults, migrationRequired: !configured });
});

app.post("/api/monitors", async (req, res) => {
  const monitor = await createMonitor(req.body);
  res.status(201).location("/api/monitors/" + monitor.id).json({ monitor });
});

app.get("/api/monitors/:id", async (_req, res) => {
  const now = new Date();
  const [monitor] = await listMonitors(now, undefined, res.locals.id);
  if (!monitor) res.status(404).json(missing);
  else res.json({ monitor, asOf: now });
});

app.patch("/api/monitors/:id", async (req, res) => {
  const monitor = await updateMonitor(res.locals.id, req.body);
  if (!monitor) res.status(404).json(missing);
  else res.json({ monitor });
});

app.delete("/api/monitors/:id", async (_req, res) => {
  if (await archiveMonitor(res.locals.id)) res.status(204).end();
  else res.status(404).json(missing);
});

function historyLimit(value: unknown = "10") {
  if (typeof value !== "string" || !/^([1-9][0-9]?|100)$/.test(value)) return null;
  return Number(value);
}


// Both global and per-monitor histories use the same cutoff and limit validation.
app.get(["/api/:kind", "/api/monitors/:id/:kind"], async (request, response, next) => {
  const { kind } = request.params;
  if (typeof kind !== "string" || !["stats", "checks", "incidents"].includes(kind)) return next();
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
  const since = duration ? new Date(until.getTime() - duration * 86400000) : null;
  const id = response.locals.id ?? null;
  if (id && !await monitorExists(id)) {
    response.status(404).json(missing);
    return;
  }
  if (kind === "stats") {
    response.json(await checkStats(since, until, undefined, id));
    return;
  }
  const limit = historyLimit(request.query.limit);
  if (limit === null) {
    response.status(400).json({ error: "limit must be an integer from 1 to 100" });
    return;
  }
  if (kind === "checks") response.json({ checks: await recentChecks(limit, since, until, id) });
  else response.json({ incidents: await recentIncidents(limit, since, until, undefined, id) });
});

const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof InvalidMonitor) res.status(400).json({ error: error.message });
  else if (error.status === 413) res.status(413).json({ error: "Request too large" });
  else if (error.status === 400 || error.status === 415) res.status(error.status).json({ error: "Invalid request" });
  else res.status(503).json({ error: "Monitoring data unavailable" });
};
app.use(handleError);

app.use(express.static(fileURLToPath(new URL("../../frontend/dist/", import.meta.url))));

app.use((_request, response) => {
  response.status(404).json({ error: "Route not found" });
});
