# Revamp progress

## Phase 2 of 9 — Multi-service monitoring

Implemented migration 005, monitor CRUD and scoped history, approved demo destinations, GET and HEAD, independent scheduling, revision checks, threshold-aware incidents, alert identification, management dialogs and status filters. The Phase 1 follow-up fixes are integrated. The scheduler now uses due timestamps instead of long worker timers.

Verified type checking, build, 12 backend tests, seven database tests, two dashboard tests and two service integration tests. The integration suite used a separate pulsewatch_test database with the limited login. It checked concurrent failures, recovery, server restart, archive preservation, a service with 101 extra checks and real Chrome management. A separate migration rehearsal retained an existing monitor, check and open incident. Applied migration 005 to the original development database as its owner. Before and after row comparisons confirmed that one monitor, 63 checks and one incident were preserved. Verified create and archive privileges in a rolled-back transaction as pulsewatch_app. Confirmed that the dashboard on port 3000 exposes all five approved destinations and the original monitor history. Stopped the isolated preview. Keep one worker. Production demo access is disabled. Next milestone is the developer's Phase 3 brief.

## Phase 1 of 9 — Monitoring correctness and reliability

The developer has requested a verified commit and GitHub push after each of the nine phases. Phase 1 is complete. Eight phases remain. Next, confirm the Phase 2 scope with the developer's brief. The worker still targets the approved local API only.

The API now reports current health independently of historical filters. The dashboard distinguishes API connectivity, last sync and last recorded check. It expires cached health in manual and offline views. Analytics uses a shared time boundary for history and shows check success, minute coverage and unobserved minutes. Time-based availability remains unknown. The old uptimePercentage field remains a compatibility alias.

The worker honors the stored interval and uses shared optional settings for expected HTTP status, timeout, latency threshold, JSON validation and pause. Both processes need a restart after policy changes. No dependencies, schema changes or database reset were needed. The three-failure incident and first-success recovery rules remain. No separate worker heartbeat or historic pause records exist. Coverage counts sampled UTC minutes, including partial minutes, without inferring continuous health.

Verified both TypeScript projects, production build, 12 backend tests, 7 PostgreSQL tests and 2 browser tests. Checked all four dashboard pages at widths 320, 375, 768, 1024 and 1440. A live HTTP 200 with JSON validation transitioned from UP to STALE at 11 seconds in a rolled-back transaction. Local history remained at 55 checks and one resolved incident. Test rows were rolled back. No Discord messages were sent.

### Phase 1 follow-up review

Reproduced and fixed a lost monitor update when analytics failed. The dashboard now keeps fresh monitor results independently of the last successful full sync. The worker and browser also split waits exceeding the signed 32-bit timer limit. Type checks, build, 13 backend tests, 7 PostgreSQL tests and 2 Chrome tests passed. The live dashboard matched API data and the database row fingerprints matched before and after verification. These review fixes were left uncommitted at the developer's request.

## Earlier development log
The health route, JSON 404 handler and one-time checker are implemented. Run npm run check from the package directory. The checker prints HTTP status, parsed JSON and elapsed milliseconds.

Windows verification on Node 26.13.1 passed type checking, npm test (outside the sandbox after spawn EPERM) and a live check against port 3000 (HTTP 200). A closed loopback port and a simulated invalid JSON response each produced the expected message and exit code 1. The existing server stayed running.

The checker now repeats five seconds after each check, uses a five-second timeout and distinguishes HTTP failures, timeouts, invalid JSON and connection errors. Successful checks log a typed CheckResult. Type checking and npm test passed, and a local Express run on a temporary port verified all five success fields.

HTTP failures with valid JSON now log DOWN results. Type checking and npm test passed. Simulated 404, 500 and 503 responses verified all five fields, including the fallback for empty status text.

checkHealth now returns Promise<CheckResult>. Type checking and both tests passed, including simulated success, HTTP failure, invalid JSON, timeout and connection failure. The monitor prints each result. No storage yet.

The monitor counts consecutive failures in memory and resets on UP. Type checking and both tests passed. A separate simulation of DOWN, DOWN, DOWN, UP, DOWN produced counts of 1, 2, 3, 0, 1.

The monitor reports one incident on the third consecutive failure and one recovery on the first subsequent success. Type checking and all three tests passed. The monitor test covers a short failure streak, two outages, continued scheduling and repeated successful checks.

Local Windows setup includes PostgreSQL 18.7, psql and pgAdmin 4. The service starts automatically and listens only on localhost port 5432. A psql query verified the empty pulsewatch database. The pgAdmin desktop session has not been tested.

Applied backend/db/001_create_monitors.sql to the local pulsewatch database. Verified defaults, positive intervals, URL presence and the name length limit on a temporary copy. The real table has zero rows. Type checking and all three tests passed.

Applied backend/db/002_create_checks.sql locally after testing the foreign key, status, HTTP code limits, elapsed time and timestamp in a rolled-back transaction. Both tables are empty. Type checking and all three tests passed.

Applied backend/db/003_create_incidents.sql locally. A rolled-back test verified opening and resolving an incident and rejecting early recovery, unknown monitors and missing reasons. No test rows remain. Type checking and all three application tests passed.

Applied 004_enable_monitoring.sql and configured the limited application login locally. The checker now saves checks, failure counts, incidents and recoveries in PostgreSQL. Three live HTTP 200 checks were stored, including two consecutive scheduled checks. Type checking, all three regular tests and the rollback-based database test passed. The verification worker was stopped.

Checks during database outages are logged only and not replayed. GET /api/checks reads stored history. GET /api/monitors lists registered targets. Added a root Windows launcher and fixed misleading startup output on busy ports. A live check closed the previous incident and reset the failure count.

GET /api/incidents returns monitor names, status and recorded duration. GET /api/stats summarizes all stored checks. Verified type checking, nine tests, empty aggregate results and all six collection URLs over HTTP. Postman import and its scripts have not been tested in the app.

Discord alerts are configured locally. Discord returned HTTP 200 and confirmed both labeled test messages for incident and recovery. No outage was induced or recorded for these messages. Type checking and 11 tests passed, including simulated rate limiting and network failure.

The React dashboard is served at http://127.0.0.1:3000/ with Overview, Monitors, Incidents, Analytics and a settings dialog. It uses the real APIs and includes rolling date filters, check history, CSV export, charts, saved preferences and offline recovery. Desktop and mobile previews are in docs. Rebuild frontend/dist with npm run build after changing frontend files.

Verified the build, both TypeScript projects, six regular tests, six PostgreSQL tests and one Chrome UI test. Inspected the live dashboard at desktop and phone widths. The worker was stopped during UI review, so records reflect past checks. Next milestone is deployment planning, including how to run the API and checker independently and protect the dashboard before exposing it externally.
