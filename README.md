# PulseWatch

PulseWatch independently checks approved local HTTP services, records response times in PostgreSQL and displays check history in a React dashboard. Each monitor has a configurable incident threshold, defaulting to three consecutive failures. The next successful check records recovery. Optional Discord alerts announce both events.

The dashboard distinguishes API connectivity from monitor freshness. Analytics reports check success and the share of minutes with observations. Missing checks leave service availability unknown. See [monitor settings and calculations](pulsewatch/README.md#phase-1-monitoring-behavior).

![PulseWatch monitor management](pulsewatch/docs/monitors.png)

## Run locally

Use Node.js 24 LTS and PostgreSQL. Follow the [database setup guide](pulsewatch/backend/db/README.md) to create the tables and configure the application login. Keep credentials in the ignored `pulsewatch/.env` file.

From the repository root, run the following commands.

```sh
cd pulsewatch
npm ci
npm run build
npm start
```

Open [the dashboard](http://127.0.0.1:3000/). In a second terminal, run `npm run check` from the same `pulsewatch` folder to collect samples. Use Add Monitor to select an approved demo destination. Existing installations need [migration 005](pulsewatch/backend/db/README.md#upgrade-to-phase-2).

See [project instructions](pulsewatch/README.md) for Windows commands, API examples and tests. See [architecture](pulsewatch/ARCHITECTURE.md) for the request and storage flow.
