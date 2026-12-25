# PulseWatch architecture

## HTTP and dashboard

The npm server scripts load the ignored .env and run backend/src/server.ts. Express listens on loopback. backend/src/app.ts serves the Vite build from frontend/dist, returns HTTP 200 with a small JSON response at GET /api/health and uses a JSON 404 fallback. Health is process liveness only. Vite proxies /api during development. React uses hash navigation and browser-local preferences.

GET /api/monitors uses LEFT JOIN LATERAL to look up each monitor's newest completed check by checked_at and ID, including monitors without checks. It returns a server timestamp (asOf), policy settings, lastCheck, current status and staleAt. Neither the analytics window nor the history limit affects this lookup. A paused worker reports PAUSED. No observation gives UNKNOWN. An expired result gives STALE before considering the recorded outcome. A fresh failure is DOWN. A successful check above the latency threshold is DEGRADED, otherwise UP.

After reading monitors, the browser sends the same asOf to stats, checks and incidents in parallel. Each server query uses the same rolling range ending at that instant. These reads share a cutoff but run in separate transactions. A successful full refresh advances the dashboard sync timestamp. Freshness can expire locally during manual mode or API failure. Automatic mode rechecks just the monitors at expiry. The health of the worker is inferred from the recorded samples. Requests from the dashboard never trigger checks.

GET /api/stats aggregates the full window. Check success = successful checks / total checks. The coverage denominator sums the number of UTC calendar minutes touched by each registered monitor's window, from max(registration, range start) through asOf. The numerator counts distinct (monitor, minute) pairs with a recorded attempt. No samples means null check success and zero observed minutes. No eligible minutes means null coverage. Unobserved minutes are the difference. Coverage is a sampling statistic. No time-based availability is inferred. All stored attempts contribute to latency metrics.

GET /api/checks and GET /api/incidents accept a limit of 1 to 100, default 10. The dashboard fetches up to 100 rows from each. Charts and exports use this selection. Checks are ordered by completion time then ID. Incidents are counted by start time. Recovery after the cutoff is hidden in that view. Incident duration includes any monitoring gap between recorded opening and recovery.

## Worker and incidents

Running checker.ts directly starts a non-overlapping loop. Each cycle reads interval_seconds from PostgreSQL for the fixed local URL. If the read fails, it falls back to five seconds. The loop schedules its next cycle in finally, after recording and optional alert delivery. A paused worker skips checks. The API and worker load the same environment policy at startup.

checkHealth uses a GET with manual redirect handling and an abort deadline. It compares the exact expected status or accepts any 2xx. Unless JSON validation is enabled, the response stream is cancelled at headers. Validation reads at most 64 KiB into the decoder, stops on excess and requires valid JSON. The result contains elapsed time, completion timestamp, UP or DOWN, a generic error and the HTTP code if available.

The pg pool uses the limited application role. A transaction locks the monitor row, saves the check, updates its failure count and applies any incident transition. Failure three opens one incident. The next successful check, including a slow success, resolves it. A partial unique index prevents duplicate open incidents. Missing observations produce no synthetic checks. Failed writes are logged and counted in memory without replay. The next successful transaction resumes from the stored count.

Only committed transitions trigger optional Discord webhook delivery. Delivery waits up to five seconds, warns on error and has no durable retry queue. Credentials and webhook URLs stay outside the frontend.
