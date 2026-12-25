import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { app } from "../../backend/src/app.ts";

// The browser uses the built app and deterministic responses, without modifying history.
test("dashboard navigation, controls and recovery from connection errors", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const checks = Array.from({ length: 15 }, (_, n) => ({
    id: String(20 - n),
    monitorId: 1,
    status: n < 3 ? "DOWN" : "UP",
    statusCode: n < 3 ? 500 : 200,
    responseTime: n + 5,
    timestamp: new Date(Date.now() - n * 5000).toISOString(),
    error: n < 3 ? "HTTP 500" : null,
  }));
  const responses = {
    stats: {
      totalChecks: 15,
      successfulChecks: 12,
      failedChecks: 3,
      incidentCount: 1,
      checkSuccessRate: 80,
      observedMinutes: 2,
      unobservedMinutes: 2,
      monitorMinutes: 4,
      coveragePercentage: 50,
      averageResponseTime: 12,
      fastestResponse: 5,
      slowestResponse: 19,
    },
    monitors: {
      asOf: new Date().toISOString(),
      monitors: [
        {
          id: 1,
          name: "PulseWatch",
          url: "http://127.0.0.1:3000/api/health",
          method: "GET", enabled: true, failureThreshold: 3, updatedAt: checks[14].timestamp,
          intervalSeconds: 5,
          status: "DOWN",
          timeoutMs: 5000,
          latencyThresholdMs: 1000,
          lastCheck: checks[0],
          staleAt: new Date(Date.now() + 11000).toISOString(),
          consecutiveFailures: 3,
          createdAt: checks[14].timestamp,
        },
      ],
    },
    checks: { checks },
    incidents: {
      incidents: [
        {
          id: "1",
          monitorId: 1,
          monitorName: "PulseWatch",
          startedAt: checks[0].timestamp,
          resolvedAt: null,
          status: "OPEN",
          durationSeconds: null,
          reason: "HTTP 500",
        },
      ],
    },
  };
  let offline = false;
  const ranges = new Set();
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    ranges.add(url.searchParams.get("range"));
    if (url.pathname !== "/api/monitors") {
      assert.equal(url.searchParams.get("asOf"), responses.monitors.asOf);
    }
    return offline
      ? route.fulfill({ status: 503 })
      : route.fulfill({ json: responses[url.pathname.split("/").at(-1)] });
  });
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  const go = (name) => page.getByRole("link", { name, exact: true }).click();
  const escape = () => page.keyboard.press("Escape");
  await page.goto("http://127.0.0.1:" + server.address().port);
  await page.getByText("80%", { exact: true }).waitFor();
  await page.getByText("API online").waitFor();
  await page.getByText("Check Success Rate").waitFor();
  await page.locator(".monitor-row .badge", { hasText: "Down" }).waitFor();
  await click("Time range, All time");
  await click("Last 7 days");
  await page.getByText("80%", { exact: true }).waitFor();
  assert.ok(ranges.has("7d"));
  assert.equal(await page.locator(".metric .period", { hasText: "Last 7 days" }).count(), 4);
  assert.match(await page.locator(".latency .period").innerText(), /Last 7 days.*15 of 15/);
  await page.getByTitle("Show bar chart").click();
  await page.getByTitle("Expand chart").click();
  await page.locator("dialog .recharts-bar").waitFor();
  assert.match(await page.locator("dialog .period").innerText(), /Last 7 days/);
  await escape();
  await go("Monitors");
  const search = page.getByRole("searchbox");
  await search.fill("unknown");
  await page.getByText("No monitors match your search").waitFor();
  await search.fill("");
  await page.locator(".monitor-row.clickable").click();
  await click("Next page");
  await page.getByText("11–15 of 15").waitFor();
  await escape();
  await go("Incidents");
  await page.locator(".incident-row.clickable").click();
  await page.getByText("Still open").waitFor();
  await go("View analytics");
  await page.getByText("50%", { exact: true }).waitFor();
  assert.match(await page.locator(".measurement").innerText(), /2 of 4 monitor-minutes/);
  await click("Check status, All checks");
  await click("Failed");
  assert.equal(await page.locator(".check-row:not(.labels)").count(), 3);
  const download = page.waitForEvent("download");
  await click("CSV");
  assert.equal((await download).suggestedFilename(), "pulsewatch-checks.csv");
  await page.setViewportSize({ width: 375, height: 812 });
  await click("Settings");
  await click("Auto-refresh, Every 15 seconds");
  await click("Manual");
  await click("Time zone, Local time");
  await click("UTC");
  await click("Done");
  await page.reload();
  await page.getByText("Manual", { exact: true }).waitFor();
  assert.match(await page.locator(".sync").innerText(), /UTC/);
  for (const name of ["Incidents", "Monitors", "Overview", "Analytics"]) {
    await click("Navigation");
    await go(name);
    await page.locator("main .content").waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
  }
  offline = true;
  await click("Refresh");
  await page.getByRole("alert").waitFor();
  offline = false;
  await click("Retry");
  await page.getByRole("alert").waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
});

test("current health is independent of history and expires even with manual or offline sync", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  await page.clock.install();
  await page.addInitScript(() => localStorage.setItem("pulsewatch.refresh", "0"));
  const now = Date.parse("2026-01-02T12:00:00Z");
  const monitor = {
    id: 1, name: "Demo", url: "http://127.0.0.1:3000/api/health", status: "UP",
    intervalSeconds: 5, timeoutMs: 5000, latencyThresholdMs: 1000,
    staleAt: new Date(now + 11000).toISOString(),
    lastCheck: { timestamp: new Date(now).toISOString(), status: "UP", responseTime: 5 }
  };
  const responses = {
    monitors: { monitors: [monitor], asOf: new Date(now).toISOString() },
    checks: { checks: [] }, incidents: { incidents: [] },
    stats: {
      totalChecks: 0, successfulChecks: 0, failedChecks: 0, checkSuccessRate: null,
      averageResponseTime: null, fastestResponse: null, slowestResponse: null, incidentCount: 0,
      observedMinutes: 0, monitorMinutes: 5, unobservedMinutes: 5, coveragePercentage: 0
    }
  };
  let offline = false;
  let requests = 0;
  let statsUnavailable = false;
  await page.route("**/api/**", route => {
    const url = new URL(route.request().url());
    if (statsUnavailable && url.pathname === "/api/stats") return route.fulfill({ status: 503 });
    if (url.pathname === "/api/monitors") {
      requests++;
      assert.equal(url.search, "");
    }
    return offline ? route.fulfill({ status: 503 }) : route.fulfill({ json: responses[url.pathname.slice(5)] });
  });
  await page.goto("http://127.0.0.1:" + server.address().port);
  const badge = page.locator(".monitor-row .badge");
  const refresh = () => page.getByRole("button", { name: "Refresh", exact: true }).click();
  await page.getByText("No checks in this period").waitFor();
  assert.equal(await badge.innerText(), "Up");
  assert.equal(await page.locator(".metric.green strong").innerText(), "—");
  assert.match(await page.locator(".sync").innerText(), /Dashboard synced.*Last check/s);
  await page.getByRole("button", { name: "Time range, All time" }).click();
  await page.getByRole("button", { name: "Last 24 hours" }).click();
  await page.locator(".latency .period", { hasText: "Last 24 hours" }).waitFor();
  assert.equal(await badge.innerText(), "Up");
  const synced = await page.locator(".sync").innerText();
  offline = true;
  await refresh();
  await page.getByText("API offline").waitFor();
  await page.clock.fastForward(12000);
  await page.getByText("Monitoring worker may be inactive.").waitFor();
  assert.equal(await badge.innerText(), "Stale");
  assert.equal(await page.locator(".sync").innerText(), synced);
  assert.equal(requests, 3);
  offline = false;
  for (const state of ["STALE", "PAUSED", "DEGRADED", "UNKNOWN"]) {
    monitor.status = state;
    if (state === "UNKNOWN") monitor.lastCheck = null;
    monitor.staleAt = state === "DEGRADED" ? new Date(now + 11000).toISOString() : null;
    await refresh();
    await page.getByText("Manual", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Refresh", exact: true }).waitFor();
    assert.equal((await badge.innerText()).toUpperCase(), state);
    assert.equal(await page.getByRole("alert").count(), ["UNKNOWN", "STALE"].includes(state) ? 1 : 0);
  }
  assert.match(await page.locator(".sync").innerText(), /Last check never/);
  await page.getByRole("link", { name: "Analytics" }).click();
  await page.getByText("0%", { exact: true }).waitFor();
  assert.match(await page.locator(".measurement").innerText(), /0 of 5 monitor-minutes/);
  // With auto-sync enabled an expiring result triggers just the monitor read,
  // even when the full dashboard's next poll is a minute away.
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Auto-refresh, Manual" }).click();
  monitor.lastCheck = { timestamp: new Date(now).toISOString(), status: "UP", responseTime: 5 };
  monitor.staleAt = new Date(now + 11000).toISOString();
  monitor.status = "UP";
  await page.getByRole("button", { name: "Every minute" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await page.locator(".monitor-row .badge", { hasText: "Up" }).waitFor();
  const syncedAt = await page.locator(".sync").innerText();
  monitor.status = "STALE";
  responses.monitors.asOf = new Date(now + 12000).toISOString();
  await page.clock.fastForward(12000);
  await page.getByText("Monitoring worker may be inactive.").waitFor();
  assert.equal(await badge.innerText(), "Stale");
  assert.equal(await page.locator(".sync").innerText(), syncedAt);
  await page.getByRole("button", { name: "API online" }).waitFor();
  // A successful monitor read must remain visible when historical analytics fail.
  statsUnavailable = true;
  monitor.status = "DOWN";
  monitor.lastCheck = { timestamp: responses.monitors.asOf, status: "DOWN", responseTime: 8 };
  monitor.staleAt = new Date(now + 23000).toISOString();
  await refresh();
  await page.getByRole("button", { name: "Retry" }).waitFor();
  assert.equal(await badge.innerText(), "Down");
  assert.equal((await page.locator(".sync").innerText()).split("Last check")[0], syncedAt.split("Last check")[0]);
  assert.notEqual(await page.locator(".sync").innerText(), syncedAt);
  await page.getByText("Sync failed").waitFor();
});
