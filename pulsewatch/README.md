# PulseWatch

[Desktop preview](docs/dashboard-desktop.png) · [Mobile preview](docs/dashboard-mobile.png)

Open [the dashboard](http://127.0.0.1:3000/) with the local API running. The Overview shows the selected period's check success rate, latency, total checks and incidents. Monitors and Incidents open detailed records. Analytics includes the chart and a CSV download for the current check selection.

**API online** means dashboard requests succeeded. The page heading shows the last successful dashboard sync and latest recorded monitoring check separately. Refresh retrieves saved data. Only the separate checker collects new measurements. The settings gear controls dashboard polling and time zone. With automatic polling enabled, the browser also verifies monitor status when a result expires.

## Monitor management

Apply [migration 005](backend/db/README.md#upgrade-to-phase-2) before using management. Open Monitors, choose Add Monitor, select a demo service and choose GET or HEAD. The development list includes JSON health, slow JSON (1500 ms), HTTP 503, empty HTTP 204 and plain text. Use matching PORT values for the API and checker, default 3000. The worker rejects every other URL, including extra query parameters. Production has no approved demo targets.

Open a monitor row to see its configuration, statistics, checks and incidents. Pause preserves its history and failure streak. Resuming waits for a fresh observation. Editing the URL, method, expected status, validation or timeout clears the streak and invalidates the previous status. An already open incident stays open until a success. Archive hides a monitor and stops checks. Archiving does not fabricate a recovery. Its history remains available by ID.

| Route | Result |
|---|---|
| GET /api/monitors | Non-archived monitors, approved destinations, defaults and server timestamp |
| POST /api/monitors | Create with name and approved url, returns 201 |
| GET /api/monitors/:id | One monitor with latest status |
| PATCH /api/monitors/:id | Update selected settings, including `{"enabled":false}` to pause or `{"enabled":true}` to resume |
| DELETE /api/monitors/:id | Archive with 204 |
| GET /api/monitors/:id/checks | Latest checks for this ID |
| GET /api/monitors/:id/incidents | Incident history for this ID |
| GET /api/monitors/:id/stats | Full-window statistics for this ID |

Creation and updates use application/json. Copy an exact URL from the destinations array. This example assumes the default development port.

```json
{
  "name": "Text service",
  "url": "http://127.0.0.1:3000/api/demo/text",
  "method": "GET",
  "intervalSeconds": 10,
  "timeoutMs": 5000,
  "expectedStatus": 200,
  "failureThreshold": 3,
  "latencyThresholdMs": 1000,
  "validateJson": false,
  "enabled": true
}
```

Choose a positive integer interval in seconds, a failure threshold of 1–100 and a status of 200–599 or null for any 2xx. HEAD has no response body and cannot validate JSON. Invalid settings return 400. Missing IDs return 404. Archived monitors are hidden from detail and edits but retain history routes. Errors use a JSON error field.

For an end-to-end test, prepare a separate local database named pulsewatch_test with migrations 001–005, grant the application login CONNECT to it, and set its connection variables in ignored `.env.test`. Use an unused PORT (default test port 3307). Run `npm run build` and `npm run test:services`. The suite starts and restarts Express, records real samples, runs Chrome and archives its fixtures. It refuses other database names and disables Discord. Use a dedicated test instance without another worker.

## Phase 1 monitoring behavior

The settings below supply defaults for newly created monitors. Restart the API after changing defaults. After migration 005, edit existing monitors in the dashboard.

| Setting | Default | Meaning |
|---|---|---|
| `MONITOR_EXPECTED_STATUS` | blank | Accept any 2xx, or set one exact code from 200 to 599. Redirects are never followed. |
| `MONITOR_TIMEOUT_MS` | 5000 | Request deadline in milliseconds, including reading JSON when enabled. |
| `MONITOR_LATENCY_THRESHOLD_MS` | 1000 | A successful check slower than this is DEGRADED. |
| `MONITOR_VALIDATE_JSON` | false | Set true to require valid JSON up to 64 KiB. |
| `MONITOR_PAUSED` | false | Set true to skip requests and show PAUSED. |

Both millisecond settings accept integers from 1 to 120000. By default the worker measures time to response headers and discards the body. JSON, plain text, HTML and empty 204 responses all work. Validation adds body reading and parsing to the measured latency. Empty, invalid or oversized JSON fails validation. Bodies are never logged or stored.

The worker uses the monitor's stored `interval_seconds` after each cycle. PAUSED takes precedence. With no recorded check, status is UNKNOWN. At the last completion time plus interval plus request timeout plus one second of scheduling tolerance, the sample becomes STALE. Otherwise a failure is DOWN and a success is UP or DEGRADED. Slow successes still resolve incidents. An expired check never opens or resolves an incident.

To try freshness locally, run the server and checker. After a successful check, stop only the checker with Ctrl+C. Leave the server running. With defaults, wait 11 seconds from the last check and refresh. Expect API online, a worker warning and Stale. Switch ranges and confirm the last check stays unchanged. Restart the checker and refresh after a new check.

## Reading Analytics

- **Check Success Rate** is 100 × successful checks / all saved checks in the range. No checks gives no rate. The API returns `checkSuccessRate` and keeps `uptimePercentage` as a compatibility alias.
- **Monitoring coverage** is 100 × observed monitor-minutes / eligible monitor-minutes. Count each UTC calendar minute once for each monitor registered during any part of it, within the selected range. An attempt of either outcome covers that bucket. Include partial boundary minutes. With no eligible minutes the percentage is null.
- **Unobserved minutes** are eligible buckets without a check. These include pauses. One sample does not establish uninterrupted monitoring within a minute.
- **Time-based availability** would need reliable durations of service health. The API returns `availabilityPercentage: null`. Unobserved periods count toward neither confirmed uptime nor confirmed downtime.

## Working on the dashboard
Run these commands from the folder containing package.json.

| Command | Purpose |
|---|---|
| `npm run build` | Compile the React dashboard into frontend/dist for Express |
| `npm run dev` | Run Express with backend file watching on port 3000 |
| `npm run ui` | Run Vite in a second terminal for frontend editing with live reload and an API proxy to port 3000 |
| `npm run test:ui` | Build and test the dashboard with local Chrome using isolated browser responses |

Use `npm.cmd` in Windows PowerShell if script execution is restricted. Run the build after frontend edits to update the dashboard on port 3000. The browser test also supports the environment variable `BROWSER_CHANNEL=msedge` if Edge is installed instead of Chrome.

For a manual check, open Overview, select Last 24 hours, switch the response chart to bars and open a monitor. In Analytics, filter the latest checks by status and download a CSV. On narrow screens use the menu button to navigate.
## Windows startup
From the outer PulseWatch-project folder, run `.\start-server.cmd` in PowerShell. For automatic reload during development, use `npm.cmd --prefix pulsewatch run dev` instead. Run only one server. If port 3000 is busy, visit http://127.0.0.1:3000/api/health and check for the PulseWatch response. Start continuous monitoring in another terminal with `npm.cmd --prefix pulsewatch run check`. These commands work without changing PowerShell execution policy.

## Initial setup
Open the folder containing this file in VS Code. Use Node 24 LTS and Git. In the integrated Command Prompt run each line separately.

    node -v
    git --version
    npm ci
    npm run build
    npm run typecheck
    npm test
    npm run dev

Open http://127.0.0.1:3000/api/health in a browser or send a GET in Postman. Expect HTTP 200 and {"service":"PulseWatch","status":"ok"}. Try /missing for HTTP 404. Stop with Ctrl+C.
If port 3000 is occupied, run set PORT=3001 in Command Prompt before starting and use the printed address.

## Try the API in Postman
With the server running, import `examples/PulseWatch.postman_collection.json` into Postman. Open PulseWatch Local and send Health, Stats, Monitors, Incidents, Latest two checks and Invalid limit. Expect 200 for the first five and 400 for Invalid limit. The collection uses port 3000.

GET /api/stats summarizes all saved checks and counts incidents by start time. Stats, checks and incidents accept `?range=24h`, `7d`, `30d` or `all` (default) and an optional `asOf` UTC timestamp from the monitors response. Timing values are milliseconds across all attempts, including failures. With no checks, counts are zero and timings are null. History lists and CSV exports use up to the latest 100 rows across monitors. Chart points are spaced by check. Timestamps reveal gaps.

GET /api/incidents?limit=10 lists incidents by newest start time. The limit defaults to 10 and accepts 1 through 100. OPEN incidents have null resolvedAt and durationSeconds. RESOLVED durations span the failure that crosses the configured threshold to the first recorded success, including any gap in monitoring.

GET /api/monitors lists registered targets, failure counts, policy settings, latest observation, current status and expiration timestamp. It ignores history ranges and never starts a check.

GET /api/checks returns the last 10 stored checks by descending completion time, breaking ties by descending ID. Use `?limit=2` to change the count (1–100). An empty history returns `{"checks":[]}`. A database failure returns 503.

## Optional Discord alerts
Create a webhook for a Discord text channel under Server Settings → Integrations → Webhooks. Paste its URL after `DISCORD_WEBHOOK_URL=` in your local `.env` beside package.json. Keep it private. Leave it blank to disable alerts. Restart the checker after changes.

Run `npm.cmd run check` from this folder and look for “Discord alerts enabled”. For a live test, use a private test channel. Start with a healthy check, stop the local API for three failed checks and restart it. Expect one incident message and one recovery. This creates real database history and sends real messages. Tests use isolated loopback requests and simulated webhooks.

## Run the health monitor
The local database is configured. For a fresh installation, follow [database setup](backend/db/README.md) before running the checker. Run `npm run test:db` to exercise PostgreSQL with rolled-back test rows. The regular tests run without PostgreSQL.

In pgAdmin, inspect recent checks with this query.

```sql
SELECT m.name, c.status, c.status_code, c.response_time_ms, c.checked_at
FROM public.checks AS c
JOIN public.monitors AS m ON m.id = c.monitor_id
ORDER BY c.id DESC
LIMIT 10;
```

To test an outage, keep the checker running and stop the server for at least three failed checks. Expect one incident on the third failure. Restart the server and look for one recovery on the next successful check.

With PulseWatch listening on port 3000, open a second terminal in the folder containing package.json and run `npm run check`. Look for an UP result with status code 200, elapsed milliseconds, a UTC timestamp and a null error. Press Ctrl+C in the monitor terminal to stop checking.
