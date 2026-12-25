# PulseWatch database

The first migration, `001_create_monitors.sql`, creates a table for monitoring targets. A migration is a saved change to the database structure. Run it once in a new PulseWatch database. Migration 004 seeds the development health endpoint.

Run `002_create_checks.sql` once after the first migration to create the check history table. Each row references an existing monitor. The HTTP code may be null if the request failed before the server responded. To inspect the seven columns in pgAdmin, run `SELECT * FROM public.checks LIMIT 5;`. An empty result is expected before the checker starts storing data.

Run `003_create_incidents.sql` once after the first two migrations. An open incident has a null recovery time. To inspect incident durations in pgAdmin, run this query. Open incidents have a null duration until recovery.

```sql
SELECT monitor_id, reason, started_at, resolved_at,
       resolved_at - started_at AS duration
FROM public.incidents
ORDER BY started_at DESC
LIMIT 10;
```

## Connect the checker

On a new installation, use the database owner in psql to create the login after migrations 001 through 003. Run these commands separately in the pulsewatch database. The password prompt keeps the secret out of SQL history.

```sql
CREATE ROLE pulsewatch_app LOGIN;
\password pulsewatch_app
```

Apply `004_enable_monitoring.sql` once as the owner. It registers the fixed demo monitor, adds the failure counter, grants the checker access and limits each monitor to one open incident. Copy `.env.example` to `.env` beside package.json and set PGPASSWORD locally. Keep that file out of Git.

## Upgrade to Phase 2

After 004, run `005_monitor_configuration.sql` **once as the table owner** in the pulsewatch database. From the package directory on Windows with PostgreSQL 18 you can use this PowerShell command. Enter the owner password only at the local prompt.

```powershell
& "C:\Program Files\PostgreSQL\18\bin\psql.exe" -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d pulsewatch -W -f .\backend\db\005_monitor_configuration.sql
```

Alternatively, open the migration in pgAdmin's Query Tool connected to pulsewatch and execute the entire file. It runs in a transaction, preserves all IDs, history and counters, adds configuration columns and history indexes and grants limited insert and update permissions. It does not grant hard deletes. Existing monitors receive GET, any 2xx, a 5000 ms timeout, a 1000 ms latency threshold, three failures and enabled monitoring. If Phase 1 had nondefault environment settings, stop the checker before upgrading and set those values on the existing monitor before restarting the worker. Run only one worker.

Run `npm run test:db` in the package folder. Test inserts are rolled back, so generated IDs may have gaps. Run `npm run check` with the server on port 3000 and inspect the checks table. Stop the server for three checks and restart it. The incident query above should show a recovery time after the next success.

## Try it in pgAdmin

Open the Query Tool for `pulsewatch`. Run this whole block together. The temporary copy disappears at the end, leaving the real table and its ID counter untouched.

```sql
BEGIN;
CREATE TEMP TABLE practice_monitors (LIKE public.monitors INCLUDING ALL);

INSERT INTO practice_monitors (name, url)
VALUES ('PulseWatch', 'http://127.0.0.1:3000/api/health')
RETURNING *;

ROLLBACK;
```

Read the columns in the returned row. You supplied the name and URL. PostgreSQL generated the ID, filled in the five-second delay and recorded the creation time. The primary key gives each monitor a unique ID that future check records can reference.

To try a different delay, add `interval_seconds` to the column list and `10` as the third value. The positive interval constraint rejects zero and negative values. If a statement fails, run `ROLLBACK;` before starting again.
