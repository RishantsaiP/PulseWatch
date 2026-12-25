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
      uptimePercentage: 80,
      averageResponseTime: 12,
      fastestResponse: 5,
      slowestResponse: 19,
    },
    monitors: {
      monitors: [
        {
          id: 1,
          name: "PulseWatch",
          url: "http://127.0.0.1:3000/api/health",
          intervalSeconds: 5,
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
    return offline
      ? route.fulfill({ status: 503 })
      : route.fulfill({ json: responses[url.pathname.slice(5)] });
  });
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  const go = (name) => page.getByRole("link", { name, exact: true }).click();
  const escape = () => page.keyboard.press("Escape");
  await page.goto("http://127.0.0.1:" + server.address().port);
  await page.getByText("80%", { exact: true }).waitFor();
  await click("Time range, All time");
  await click("Last 7 days");
  await page.getByText("80%", { exact: true }).waitFor();
  assert.ok(ranges.has("7d"));
  await page.getByTitle("Show bar chart").click();
  await page.getByTitle("Expand chart").click();
  await page.locator("dialog .recharts-bar").waitFor();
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
