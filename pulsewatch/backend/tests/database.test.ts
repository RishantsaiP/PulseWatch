import assert from "node:assert/strict";
import test from "node:test";
import { Pool, type PoolClient } from "pg";
import { checkStats, hasConfiguration, listMonitors, recentIncidents, recordCheck } from "../src/database.ts";
import { defaults, destinations } from "../src/targets.ts";
import { app } from "../src/app.ts";
import { once } from "node:events";

async function testTarget(client: PoolClient) {
  if (!await hasConfiguration(client)) {
    return (await client.query("SELECT id, '0' AS revision FROM public.monitors ORDER BY id LIMIT 1")).rows[0];
  }
  return (await client.query(
    "INSERT INTO public.monitors(name,url) VALUES ('Temporary test',$1) RETURNING id,revision",
    [destinations[0].url])).rows[0];
}

test("GET /api/stats returns numeric counts, check success percentage and latency", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const response = await fetch(`http://127.0.0.1:${address.port}/api/stats`);
  assert.equal(response.status, 200);
  const stats = await response.json();
  const { totalChecks, successfulChecks, failedChecks, uptimePercentage } = stats;
  assert.equal(stats.checkSuccessRate, uptimePercentage);
  assert.equal(stats.availabilityPercentage, null);
  assert.equal(stats.monitorMinutes, stats.observedMinutes + stats.unobservedMinutes);
  assert.ok([totalChecks, successfulChecks, failedChecks].every(Number.isSafeInteger));
  assert.equal(totalChecks, successfulChecks + failedChecks);
  if (totalChecks === 0) {
    assert.equal(uptimePercentage, null);
    assert.equal(stats.averageResponseTime, null);
    assert.equal(stats.fastestResponse, null);
    assert.equal(stats.slowestResponse, null);
  } else {
    assert.equal(uptimePercentage, Math.round(10000 * successfulChecks / totalChecks) / 100);
    assert.ok([stats.fastestResponse, stats.averageResponseTime, stats.slowestResponse].every(Number.isFinite));
    assert.ok(stats.fastestResponse <= stats.averageResponseTime);
    assert.ok(stats.averageResponseTime <= stats.slowestResponse);
  }
});

test("GET /api/monitors lists configured targets in ID order", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const response = await fetch(`http://127.0.0.1:${address.port}/api/monitors`);
  assert.equal(response.status, 200);
  const pool = new Pool();
  t.after(() => pool.end());
  const { monitors, asOf } = await response.json();
  const { rows } = await pool.query(await hasConfiguration(pool)
    ? "SELECT * FROM public.monitors WHERE archived_at IS NULL ORDER BY id"
    : "SELECT * FROM public.monitors ORDER BY id");
  for (const monitor of monitors) {
    const last = await pool.query(`SELECT checked_at, response_time_ms, status FROM public.checks
      WHERE monitor_id=$1 AND checked_at <= $2 ORDER BY checked_at DESC, id DESC LIMIT 1`, [monitor.id, asOf]);
    const check = last.rows[0];
    assert.deepEqual(monitor.lastCheck, check ? {
      timestamp: check.checked_at.toISOString(), status: check.status, responseTime: check.response_time_ms
    } : null);
    assert.ok(["UP","DOWN","UNKNOWN","DEGRADED","PAUSED","STALE"].includes(monitor.status));
    assert.equal(monitor.timeoutMs, rows.find(r => r.id === monitor.id).timeout_ms ?? defaults.timeoutMs);
  }
  assert.deepEqual(monitors.map(({ id, name, url, intervalSeconds, consecutiveFailures, createdAt }: typeof rows[number]) =>
    ({ id, name, url, intervalSeconds, consecutiveFailures, createdAt })), rows.map(row => ({
    id: row.id, name: row.name, url: row.url,
    intervalSeconds: row.interval_seconds,
    consecutiveFailures: row.consecutive_failures,
    createdAt: row.created_at.toISOString()
  })));
});

test("the dashboard accepts its time windows and counts incidents", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const api = `http://127.0.0.1:${address.port}/api`;
  const asOf = "1970-01-01T00:00:00.000Z";
  for (const path of ["stats", "checks", "incidents"]) {
    const response = await fetch(`${api}/${path}?range=24h&asOf=${asOf}`);
    assert.equal(response.status, 200);
    const value = await response.json();
    if (path === "stats") {
      assert.equal(value.totalChecks, 0);
      assert.equal(value.incidentCount, 0);
    } else assert.deepEqual(value[path], []);
  }
  for (const [range, days] of [["24h", 1], ["7d", 7], ["30d", 30]] as const) {
    const cutoff = Date.now() - days * 86400000;
    const [summary, history, events] = await Promise.all(
      ["stats", "checks", "incidents"].map(path => fetch(`${api}/${path}?range=${range}`))
    );
    for (const response of [summary, history, events]) assert.equal(response.status, 200);
    const stats = await summary.json();
    assert.ok(Number.isInteger(stats.incidentCount) && stats.incidentCount >= 0);
    for (const row of (await history.json()).checks) assert.ok(Date.parse(row.timestamp) >= cutoff);
    for (const row of (await events.json()).incidents) assert.ok(Date.parse(row.startedAt) >= cutoff);
  }
});

test("GET /api/checks returns recent rows by completion time and ID", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}/api/checks`;
  const pool = new Pool();
  t.after(() => pool.end());
  for (const limit of [10, 2]) {
    const response = await fetch(limit === 10 ? url : url + "?limit=2");
    assert.equal(response.status, 200);
    const { checks } = await response.json();
    // The worker may insert another row between the HTTP request and this query.
    const expected = await pool.query(
      "SELECT id FROM public.checks WHERE $1::bigint IS NULL OR id <= $1 ORDER BY checked_at DESC, id DESC LIMIT $2",
      [checks[0]?.id ?? null, limit]
    );
    assert.deepEqual(checks.map((row: { id: string }) => row.id), expected.rows.map(row => row.id));
  }
});

test("coverage distinguishes missing minutes, repeated checks and failures without inferring availability", async () => {
  const pool = new Pool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const target = await testTarget(client);
    const start = Math.ceil(Date.now() / 60000) * 60000 + 60000;
    const since = new Date(start);
    const until = new Date(start + 179999);
    const empty = await checkStats(since, until, client);
    assert.equal(empty.totalChecks, 0);
    assert.equal(empty.checkSuccessRate, null);
    assert.equal(empty.coveragePercentage, 0);
    assert.equal(empty.unobservedMinutes, empty.monitorMinutes);
    assert.equal(empty.monitorMinutes, 3 * (await listMonitors(until, client)).length);
    for (const ms of [0, 1000, 120000, 180000]) {
      await recordCheck(client, {
        status: ms === 120000 ? "DOWN" : "UP", statusCode: ms === 120000 ? 500 : 200,
        timestamp: new Date(start + ms).toISOString(), responseTime: 10, error: null
      }, target);
    }
    const stats = await checkStats(since, until, client);
    assert.equal(stats.checkSuccessRate, 66.67);
    assert.equal(stats.observedMinutes, 2);
    assert.equal(stats.unobservedMinutes, stats.monitorMinutes - 2);
    assert.equal(stats.coveragePercentage, 200 / stats.monitorMinutes);
    assert.equal(stats.availabilityPercentage, null);
    const before = await checkStats(null, new Date(0), client);
    assert.equal(before.coveragePercentage, null);
    assert.equal(before.monitorMinutes, 0);
  } finally {
    await client.query("ROLLBACK");
    client.release();
    await pool.end();
  }
});

test("GET /api/incidents limits history and rejects invalid limits", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}/api/incidents`;
  const response = await fetch(url + "?limit=1");
  assert.equal(response.status, 200);
  const { incidents } = await response.json();
  assert.ok(Array.isArray(incidents) && incidents.length <= 1);
  assert.equal((await fetch(url + "?limit=0")).status, 400);
});

test("PostgreSQL stores checks and one incident through recovery", async () => {
  const pool = new Pool({ connectionTimeoutMillis: 3000 });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const target = await testTarget(client);
    const initial = await client.query("SELECT count(*)::int AS total FROM public.checks");
    const states = [];
    const statuses = ["UP", "DOWN", "DOWN", "DOWN", "DOWN", "UP", "UP"] as const;
    const start = Date.now();
    for (const [i, status] of statuses.entries()) {
      states.push(await recordCheck(client, {
        status,
        statusCode: status === "UP" ? 200 : null,
        responseTime: 12.5,
        timestamp: new Date(start + i * 5000).toISOString(),
        error: status === "UP" ? null : "Test server didn't respond"
      }, target));
      if (i === 3 || i === 5) {
        const [incident] = await recentIncidents(1, null, new Date(start + i * 5000), client);
        assert.equal(incident.reason, "Test server didn't respond");
        assert.ok(incident.monitorName);
        assert.equal(incident.status, i === 3 ? "OPEN" : "RESOLVED");
        assert.equal(incident.durationSeconds, i === 3 ? null : 10);
      }
    }
    assert.deepEqual(states.map(s => s?.failures), [0, 1, 2, 3, 4, 0, 0]);
    const checks = await client.query("SELECT count(*)::int AS total FROM public.checks");
    assert.equal(checks.rows[0].total, initial.rows[0].total + statuses.length);
    const incidents = await client.query(
      "SELECT reason, resolved_at FROM public.incidents WHERE started_at = $1",
      [new Date(start + 15000)]
    );
    assert.equal(incidents.rowCount, 1);
    assert.equal(incidents.rows[0].reason, "Test server didn't respond");
    assert.equal(incidents.rows[0].resolved_at.getTime(), start + 25000);
    const [during] = await recentIncidents(1, null, new Date(start + 20000), client);
    assert.equal(during.status, "OPEN");
    assert.equal(during.resolvedAt, null);
  } finally {
    await client.query("ROLLBACK");
    client.release();
    await pool.end();
  }
});
