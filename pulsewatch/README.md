# PulseWatch

[Desktop preview](docs/dashboard-desktop.png) · [Mobile preview](docs/dashboard-mobile.png)

Open [the dashboard](http://127.0.0.1:3000/) with the local API running. The Overview shows the selected period's check success rate, latency, total checks and incidents. Monitors and Incidents open detailed records. Analytics includes the chart and a CSV download for the current check selection.

The green Live indicator means the browser is polling the API. A dashboard refresh retrieves existing data. Run the separate checker to collect new measurements. The timestamp under the page title shows the most recent sync and flags older checks. The settings gear controls polling frequency and time zone in this browser.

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

GET /api/stats summarizes all saved checks and counts incidents by start time. The stats, checks and incidents endpoints accept `?range=24h`, `7d`, `30d` or `all` (default). uptimePercentage is the percentage marked UP. Timing values are milliseconds across all attempts, including failures. With no checks, check counts are zero and the percentage and timings are null. History lists and CSV exports use the latest 100 rows in the selected period. The chart spaces points by check, so time gaps are visible in timestamps.

GET /api/incidents?limit=10 lists incidents by newest start time. The limit defaults to 10 and accepts 1 through 100. OPEN incidents have null resolvedAt and durationSeconds. RESOLVED durations span the third failed check to the first recorded success, including any gap in monitoring.

GET /api/monitors lists registered targets and their last saved failure counts. Sending this request does not start a check.

GET /api/checks returns the last 10 stored checks by descending ID. Use `?limit=2` to change the count (1–100). An empty history returns `{"checks":[]}`. A database failure returns 503. Only the separate checker adds rows, so the latest saved status may differ from the live health response.

## Optional Discord alerts
Create a webhook for a Discord text channel under Server Settings → Integrations → Webhooks. Paste its URL after `DISCORD_WEBHOOK_URL=` in your local `.env` beside package.json. Keep it private. Leave it blank to disable alerts. Restart the checker after changes.

Run `npm.cmd run check` from this folder and look for “Discord alerts enabled”. For a live test, use a private test channel. Start with a healthy check, stop the local API for three failed checks and restart it. Expect one incident message and one recovery. This creates real database history and sends real messages. The regular test suite uses simulated requests only.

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

With PulseWatch listening on port 3000, open a second terminal in the folder containing package.json and run npm run check. Expect HTTP 200, the PulseWatch JSON and elapsed milliseconds. The checker always uses port 3000.

Look for an UP result with status code 200, elapsed milliseconds, a UTC timestamp and a null error. The monitor waits five seconds after each check. Stop the development server to see a connection error, then restart it to see the monitor recover. Press Ctrl+C in the monitor terminal to stop checking.
