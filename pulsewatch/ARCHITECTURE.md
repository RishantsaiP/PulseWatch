# Current request flow
Express serves the Vite build in frontend/dist at the root. React uses hash navigation for Overview, Monitors, Incidents and Analytics. Settings is a dialog. The UI requests monitors, stats, incidents and checks concurrently from the same origin. Vite proxies /api during development. Browser preferences stay in local storage. No database credentials or webhook URLs are sent to the frontend.

Stats, checks and incidents accept rolling 24-hour, 7-day and 30-day windows, defaulting to all time. Summary counts use the full window. Visualizations and CSV exports use up to the 100 latest checks. Client refreshes do not invoke the worker.

After PostgreSQL commits an incident or recovery, the worker optionally sends a Discord webhook POST. The worker waits up to five seconds for confirmation before scheduling its next check. Delivery errors produce a warning and are not retried. Alerts are disabled without a valid webhook.
GET /api/stats reads all saved checks in one aggregate query. Success percentage is check-based. Monitoring gaps contribute no samples. Timing statistics include failed attempts.

GET /api/incidents joins incidents to monitors by monitor_id for the current monitor name. PostgreSQL derives status and elapsed seconds from the incident timestamps. Both history routes share the same limit validation.

GET /api/monitors returns configured targets in ID order, including the failure count saved by the worker. The route is read-only. Server startup reports success only after the listening event.

GET /api/checks reads recent PostgreSQL rows through recentChecks(). Express validates the optional limit and returns a checks array with the newest IDs first. This route never triggers a check. The server loads the local .env file through the npm start and dev scripts.

The checker uses the fixed loopback endpoint and refuses redirects. The pg connection pool uses the application role configured in the ignored .env file. Each save locks the monitor row and records a check, updates its consecutive failure count and applies any incident change in a single transaction.

Failure three opens an incident. The first subsequent success sets resolved_at and resets the count. If PostgreSQL is unavailable the checker warns and continues in memory. Unsaved checks are not replayed. The next successful transaction uses the last stored count.

checkHealth() returns a Promise<CheckResult>. Caught errors produce DOWN results with the received HTTP status or null if no headers arrived. Running checker.ts directly starts monitor(), which awaits each result and prints it. Tests import checkHealth without starting the loop.

The browser sends GET /api/health to the loopback listener in backend/src/server.ts. Express matches the route in backend/src/app.ts and sends JSON with HTTP 200. Unmatched paths reach the final JSON 404 handler. The integration test starts its own listener on a free port.

The standalone client in backend/src/checker.ts sends a GET to http://127.0.0.1:3000/api/health with a five-second timeout. It measures elapsed time from just before fetch through JSON parsing. For valid JSON responses, it logs an UP result for HTTP 2xx and a DOWN result for other statuses. The next check starts five seconds after the previous check finishes.
