import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import test from "node:test";
import { chromium } from "playwright-core";

// These tests commit and archive fixtures to prove restart persistence.
// Never point them at the development database.
if (process.env.PGDATABASE !== "pulsewatch_test") throw new Error("Requires a dedicated pulsewatch_test database");
process.env.PORT ||= "3307";
process.env.DISCORD_WEBHOOK_URL = "";
const { destinations } = await import("../src/targets.ts");
const { activeTargets, saveCheck, pool } = await import("../src/database.ts");
const { checkHealth, runCheck } = await import("../src/checker.ts");
const base = "http://127.0.0.1:" + process.env.PORT;
const api = base + "/api/monitors";

async function start() {
  const child = spawn(process.execPath, ["backend/src/server.ts"], { windowsHide: true });
  const [line] = await Promise.race([
    once(child.stdout, "data"),
    once(child, "exit").then(() => { throw new Error("Cannot start test server"); })
  ]);
  assert.match(String(line), /dashboard running/);
  return async () => {
    const exited = once(child, "close");
    child.kill();
    await exited;
  };
}

async function request(path: string, method = "GET", body?: object, code = 200) {
  const res = await fetch(api + path, { method, headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body) });
  assert.equal(res.status, code, method + " " + path);
  if (code === 204) return;
  const value = await res.json();
  if (code >= 400) assert.equal(typeof value.error, "string");
  return value;
}

test("CRUD, parallel checks, independent incidents, restart persistence and archive", async t => {
  let stop = await start();
  const ids: number[] = [];
  t.after(async () => {
    try { for (const id of ids) await fetch(api + "/" + id, { method: "DELETE" }); }
    finally { await stop(); await pool.end(); }
  });
  const [health, slow, down, empty] = destinations;
  for (const bad of [{ name: "" }, { url: "https://example.org" }, { url: health.url + "?redirect=x" },
    { intervalSeconds: 0 }, { timeoutMs: 1.5 }, { expectedStatus: 600 }, { failureThreshold: 0 },
    { enabled: "false" }, { method: "POST" }, { method: "HEAD", validateJson: true }, { id: 42 }]) {
    await request("", "POST", { ...health, ...bad }, 400);
  }
  await request("/-1", "GET", undefined, 400);
  await request("/2147483647/stats", "GET", undefined, 404);
  for (const [index, demo] of [down, down, slow, empty].entries()) {
    const { monitor } = await request("", "POST", { ...demo, name: "Service " + index,
      failureThreshold: index + 1, intervalSeconds: 1, method: index === 3 ? "HEAD" : "GET" }, 201);
    ids.push(monitor.id);
    assert.equal(monitor.status, "UNKNOWN");
  }
  const [a,b,c,d] = ids.map(id => "/" + id);
  const target = async (i: number) => (await activeTargets()).find(m => m.id === ids[i])!;
  const first = await target(0);
  const second = await target(1);
  await Promise.all([first, second, await target(2), await target(3)].map(m => runCheck(m)));
  assert.equal((await request(a + "/incidents")).incidents[0].status, "OPEN");
  assert.equal((await request(b + "/incidents")).incidents.length, 0);
  assert.equal((await request(c)).monitor.status, "DEGRADED");
  assert.equal((await request(d)).monitor.lastCheck.status, "UP");
  assert.equal((await request(d + "/checks")).checks[0].statusCode, 204);
  await Promise.all([runCheck(second), runCheck(second)]);
  assert.equal((await request(b + "/incidents")).incidents.length, 1);
  assert.equal((await request(b)).monitor.consecutiveFailures, 3);
  assert.equal((await request(a)).monitor.consecutiveFailures, 1);
  await request(a, "PATCH", {url: "http://127.0.0.1:9999/"}, 400);
  const pending = await checkHealth(first);
  await request(a, "PATCH", {enabled:false});
  assert.equal((await request(a)).monitor.status, "PAUSED");
  assert.equal(await target(0), undefined);
  assert.equal(await saveCheck(pending, first), null);
  await request(a, "PATCH", { enabled: true, name: "Recovered", url: health.url, failureThreshold: 4 });
  assert.equal((await request(a)).monitor.status, "UNKNOWN");
  await runCheck(await target(0));
  await stop();
  stop = await start();
  assert.equal((await request(a)).monitor.name, "Recovered");
  assert.equal((await request(a + "/incidents")).incidents[0].status, "RESOLVED");
  assert.equal((await request(b + "/incidents")).incidents[0].status, "OPEN");
  assert.equal((await request(b)).monitor.consecutiveFailures, 3);
  assert.equal((await request(a + "/stats?range=24h")).checkSuccessRate, 50);
  assert.equal((await request(b + "/stats")).failedChecks, 3);
  assert.equal((await request(a + "/checks?limit=1")).checks[0].monitorId, ids[0]);
  // A frequently checked service must not hide a slower monitor's current result.
  await pool.query(`INSERT INTO public.checks(monitor_id,status,response_time_ms,checked_at)
    SELECT $1,'UP',2,clock_timestamp() FROM generate_series(1,101)`, [ids[3]]);
  const current = (await request("")).monitors.find((m: { id: number }) => m.id === ids[0]);
  assert.equal(current.lastCheck.status, "UP");
  assert.equal((await request(a + "/checks")).checks.length, 2);
  assert.equal((await request(d + "/stats")).totalChecks, 102);
  await request(a, "DELETE", undefined, 204);
  await request(a, "GET", undefined, 404);
  await request(a, "PATCH", {enabled:true}, 404);
  assert.ok(!(await request("")).monitors.some((m: { id: number }) => m.id === ids[0]));
  assert.equal(await saveCheck(pending, first), null);
  assert.equal((await request(a + "/checks")).checks.length, 2);
  assert.equal((await request(a + "/incidents")).incidents.length, 1);
});

test("real browser creates, filters, edits, pauses, resumes and confirms archive", async t => {
  const stop = await start();
  t.after(stop);
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 375, height: 820 } });
  page.setDefaultTimeout(5000);
  const name = "Browser " + Date.now();
  const click = (name: string) => page.getByRole("button", {name, exact:true}).click();
  await page.goto(base + "/#monitors");
  await click("Add Monitor");
  await page.getByLabel("Name", {exact:true}).fill(name);
  await click("Create monitor");
  await page.getByRole("searchbox").fill(name);
  const row = page.locator(".monitor-row.clickable").filter({hasText:name});
  await row.click();
  await page.getByText("Monitor statistics", {exact:false}).waitFor();
  await click("Pause");
  await page.locator("dialog .badge").filter({hasText:"Paused"}).waitFor();
  await click("Resume");
  await page.getByRole("button", {name:"Pause", exact:true}).waitFor();
  await click("Edit monitor");
  await page.getByLabel("Name", {exact:true}).fill(name + " edited");
  await click("Save changes");
  await page.getByRole("heading", {name:name + " edited"}).waitFor();
  await page.keyboard.press("Escape");
  await click("Monitor status, All statuses");
  await click("Unknown");
  await row.click();
  await click("Archive");
  await click("Cancel");
  await click("Archive");
  await click("Confirm archive");
  await row.waitFor({state:"hidden"});
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});
