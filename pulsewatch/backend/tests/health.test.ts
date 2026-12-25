import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { app } from "../src/app.ts";
import { checkHealth, runCheck, Scheduler } from "../src/checker.ts";
import { discordWebhook } from "../src/discord.ts";
import { nextState } from "../src/database.ts";
import { freshness, readPolicy } from "../src/monitoring.ts";

import { defaults, destinations, type Target } from "../src/targets.ts";

const target: Target = { ...defaults, name: "Test", url: destinations[0].url,
  id: 42, revision: "1", consecutiveFailures: 0 };

test("Discord is optional and rejects unrelated destinations without logging secrets", (t) => {
  const warnings = t.mock.method(console, "warn", () => {});
  assert.equal(discordWebhook(""), undefined);
  assert.equal(discordWebhook("https://example.com/api/webhooks/123/private"), undefined);
  assert.equal(discordWebhook("https://discord.com.example.com/api/webhooks/123/private"), undefined);
  assert.equal(warnings.mock.callCount(), 2);
  assert.doesNotMatch(JSON.stringify(warnings.mock.calls), /private/);
});

test("Discord sends only committed transitions and failures never stop scheduling", async (t) => {
  const webhook = discordWebhook("https://discord.com/api/webhooks/123/fake-token");
  assert.ok(webhook);
  const warnings: string[] = [];
  t.mock.method(console, "warn", (message: string) => warnings.push(message));
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "error", () => {});

  const posts: RequestInit[] = [];
  let status = 500;
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    if (url.endsWith("/api/health")) return Response.json({}, { status });
    assert.equal(url, webhook + "?wait=true");
    posts.push(options);
    if (posts.length === 1) return new Response(null, { status: 429 });
    throw new Error(webhook);
  });

  let failures = 0;
  const statuses = [500, 500, 500, 500, 500, 200, 200];
  for (const [index, code] of statuses.entries()) {
    status = code;
    await runCheck(target, async result => {
      if (index === 2) throw new Error("Database offline");
      const state = nextState(failures, result.status);
      failures = state.failures;
      return state;
    }, webhook).catch(error => { assert.equal(error.message, "Database offline"); });
    assert.equal(posts.length, index < 3 ? 0 : index < 5 ? 1 : 2);
  }
  assert.match(String(posts[0].body), /#42 Test/);
  assert.equal(posts[0].method, "POST");
  assert.equal(posts[0].redirect, "error");
  const incident = JSON.parse(String(posts[0].body));
  assert.deepEqual(incident.allowed_mentions.parse, []);
  assert.match(incident.embeds[0].description, /3 consecutive failures/);
  assert.match(JSON.parse(String(posts[1].body)).embeds[0].title, /recovered/);
  assert.match(warnings.join(" "), /429/);
  assert.doesNotMatch(warnings.join(" "), /fake-token/);
});

test("a second server reports a busy port without claiming success", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const entry = fileURLToPath(new URL("../src/server.ts", import.meta.url));
  const child = spawn(process.execPath, [entry], {
    env: { ...process.env, PORT: String(address.port) },
    timeout: 10000,
    windowsHide: true
  });
  let output = "";
  child.stdout.on("data", chunk => output += chunk);
  child.stderr.on("data", chunk => output += chunk);
  const [code] = await once(child, "close");
  assert.equal(code, 1);
  assert.match(output, /already in use/);
  assert.doesNotMatch(output, /PulseWatch dashboard running/);
});

test("health endpoint and unknown routes", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = "http://127.0.0.1:" + address.port;
  const health = await fetch(base + "/api/health");
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { service: "PulseWatch", status: "ok" });
  const missing = await fetch(base + "/missing");
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: "Route not found" });
  for (const route of ["stats", "incidents", "checks"]) {
    const invalid = await fetch(base + "/api/" + route + "?range=invalid");
    assert.equal(invalid.status, 400);
    assert.match((await invalid.json()).error, /range/);
    for (const asOf of ["bad", "2999-01-01T00:00:00.000Z", "1&asOf=2"]) {
      const invalidTime = await fetch(`${base}/api/${route}?asOf=${asOf}`);
      assert.equal(invalidTime.status, 400);
    }
  }
  for (const query of ["0", "-1", "101", "1.5", "abc", "", "1&limit=2"]) {
    const invalid = await fetch(base + "/api/checks?limit=" + query);
    assert.equal(invalid.status, 400);
    assert.deepEqual(await invalid.json(), { error: "limit must be an integer from 1 to 100" });
  }
});

test("checkHealth returns a result for HTTP and request failures", async (t) => {
  const previousExitCode = process.exitCode;
  t.after(() => { process.exitCode = previousExitCode; });

  const cases = [
    [Response.json({}), 200, null],
    [Response.json({}, { status: 500 }), 500, "HTTP 500"],
    [new Response("invalid"), 200, "Server returned invalid JSON"],
    [new DOMException("timeout", "TimeoutError"), null, "Request timed out"],
    [new TypeError("fetch failed"), null, "Unable to connect to server"]
  ] as const;

  for (const [outcome, statusCode, error] of cases) {
    t.mock.method(globalThis, "fetch", async () => {
      if (outcome instanceof Response) return outcome;
      throw outcome;
    });
    const result = await checkHealth({ ...target, validateJson: true });
    t.mock.restoreAll();
    assert.equal(result.status, error === null ? "UP" : "DOWN");
    assert.equal(result.statusCode, statusCode);
    assert.equal(result.error, error);
    assert.ok(result.responseTime >= 0);
    assert.equal(new Date(result.timestamp).toISOString(), result.timestamp);
  }
});

test("freshness uses completion, interval and timeout, with pause and expiry taking precedence", () => {
  const config = { ...readPolicy({}), timeoutMs: 2000, latencyThresholdMs: 90 };
  const last = { status: "UP" as const, timestamp: new Date(1000), responseTime: 90 };
  const down = { ...last, status: "DOWN" as const };
  const slow = { ...last, responseTime: 91 };
  assert.equal(freshness(null, 5, config, 1000).status, "UNKNOWN");
  assert.equal(freshness(last, 5, config, 999).status, "UNKNOWN");
  assert.equal(freshness(last, 5, config, 8999).status, "UP");
  assert.equal(freshness(slow, 5, config, 8999).status, "DEGRADED");
  assert.equal(freshness(down, 5, config, 8999).status, "DOWN");
  for (const sample of [last, slow, down]) {
    assert.equal(freshness(sample, 5, config, 9000).status, "STALE");
    assert.equal(freshness(sample, 5, { ...config, paused: true }, 9000).status, "PAUSED");
  }
  assert.equal(freshness(last, 6, config, 9000).status, "UP");
  assert.equal(freshness(last, 5, { ...config, timeoutMs: 3000 }, 9000).status, "UP");
  assert.equal(nextState(3, slow.status).recovered, true);
});

test("monitor settings are explicit and reject invalid input", () => {
  assert.deepEqual(readPolicy({
    MONITOR_EXPECTED_STATUS: "204", MONITOR_TIMEOUT_MS: "900", MONITOR_LATENCY_THRESHOLD_MS: "50",
    MONITOR_VALIDATE_JSON: "true", MONITOR_PAUSED: "true"
  }), { expectedStatus: 204, timeoutMs: 900, latencyThresholdMs: 50, validateJson: true, paused: true });
  assert.throws(() => readPolicy({ MONITOR_TIMEOUT_MS: "-2" }));
  assert.throws(() => readPolicy({ MONITOR_LATENCY_THRESHOLD_MS: "0" }));
  assert.throws(() => readPolicy({ MONITOR_EXPECTED_STATUS: "600" }));
  assert.throws(() => readPolicy({ MONITOR_VALIDATE_JSON: "maybe" }));
});

test("status-only checks accept empty, text, HTML and JSON without reading or logging bodies", async (t) => {
  const logs = t.mock.method(console, "log", () => {});
  let response = new Response();
  t.mock.method(globalThis, "fetch", async () => response);
  for (const body of [null, "private", "<p>private</p>", '{"token":"private"}']) {
    response = new Response(body, { status: body === null ? 204 : 200 });
    const result = await checkHealth(target);
    assert.equal(result.status, "UP");
    assert.doesNotMatch(JSON.stringify(result), /private/);
  }
  let cancelled = false;
  response = new Response(new ReadableStream({ cancel() { cancelled = true; } }));
  assert.equal((await checkHealth(target)).status, "UP");
  assert.ok(cancelled);
  response = new Response(null, { status: 204 });
  assert.equal((await checkHealth({ ...target, expectedStatus: 200 })).error, "HTTP 204");
  response = new Response(null, { status: 204 });
  assert.equal((await checkHealth({ ...target, expectedStatus: 204 })).status, "UP");
  response = new Response(null, { status: 204 });
  assert.equal((await checkHealth({ ...target, validateJson: true })).status, "DOWN");
  response = new Response("private", { status: 500, statusText: "private" });
  assert.equal((await checkHealth({ ...target, validateJson: true })).error, "HTTP 500");
  assert.equal(logs.mock.callCount(), 0);
});

test("JSON validation limits streamed bytes and never returns the response body", async (t) => {
  const encoder = new TextEncoder();
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('"' + "a".repeat(65534)));
      controller.enqueue(encoder.encode('b"'));
    },
    cancel() { cancelled = true; }
  });
  let response = new Response(stream);
  t.mock.method(globalThis, "fetch", async () => response);
  assert.equal((await checkHealth({ ...target, validateJson: true })).error, "JSON response exceeds 64 KiB");
  assert.ok(cancelled);
  response = Response.json({ token: "private" });
  const valid = await checkHealth({ ...target, validateJson: true });
  assert.equal(valid.status, "UP");
  assert.doesNotMatch(JSON.stringify(valid), /private/);
});

test("the configured timeout covers both headers and JSON streaming", async (t) => {
  const server = createServer((req, res) => {
    if (req.url === "/body") res.write("{");
  }).listen(0, "127.0.0.1");
  t.after(() => { server.close(); server.closeAllConnections(); });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const realFetch = fetch;
  let path = "/headers";
  t.mock.method(globalThis, "fetch", (_url: string, options: RequestInit) =>
    realFetch(`http://127.0.0.1:${address.port}${path}`, options));
  for (const code of [null, 200]) {
    const result = await checkHealth({ ...target, timeoutMs: 200, validateJson: true });
    assert.equal(result.statusCode, code);
    assert.equal(result.error, "Request timed out");
    path = "/body";
  }
});


test("only exact approved GET or HEAD targets can reach fetch", async t => {
  const request = t.mock.method(globalThis, "fetch", async () => new Response(null, {status: 204}));
  for (const url of ["https://example.org", target.url + "?next=elsewhere", target.url + "/../health"]) {
    await assert.rejects(checkHealth({ ...target, url }));
  }
  await assert.rejects(checkHealth({ ...target, method: "POST" as "GET" }));
  await assert.rejects(checkHealth({ ...target, enabled: false }));
  assert.equal(request.mock.callCount(), 0);
  assert.equal((await checkHealth({ ...target, method: "HEAD" })).status, "UP");
  assert.equal(request.mock.calls[0].arguments[1]?.method, "HEAD");
  assert.equal(request.mock.calls[0].arguments[1]?.redirect, "manual");
});

test("independent jobs survive failures, respect long intervals and never overlap", async t => {
  t.mock.method(console, "error", () => {});
  const scheduler = new Scheduler();
  let now = 100;
  const calls: number[] = [];
  let release!: () => void;
  const slow = new Promise<void>(resolve => { release = resolve; });
  const targets = [target, { ...target, id: 2, intervalSeconds: 2592000 }, { ...target, id: 3, enabled: false }];
  const tick = async () => {
    scheduler.tick(targets, async m => {
      calls.push(m.id);
      if (m.id === 2) return slow;
      throw new Error("storage failure");
    }, () => now);
    await new Promise(resolve => setImmediate(resolve));
  };
  await tick();
  now += 5000;
  await tick();
  assert.deepEqual(calls, [42, 2, 42]);
  release();
  await new Promise(resolve => setImmediate(resolve));
  now += 6000;
  await tick();
  assert.deepEqual(calls, [42, 2, 42, 42]);
  targets[1].revision = "2";
  await tick();
  assert.deepEqual(calls, [42, 2, 42, 42, 2]);
});
