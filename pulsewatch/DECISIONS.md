# Decisions
- Keep React, TypeScript, Vite, Tailwind and Recharts in the existing npm package. Serve only the compiled frontend directory from Express so the dashboard and API share a loopback origin. Use hash navigation to preserve JSON 404 responses for unknown routes.
- Apply time ranges in PostgreSQL so the 100-row history cap does not change the period statistics. The chart shows checks in sample order.
- Notify Discord only after a stored incident changes state. In-memory checks during database outages cannot trigger duplicate alerts for the same transition. Webhook failures do not roll back monitoring data.
- One root npm package keeps startup simple. Node 24 LTS runs the TypeScript source directly. Use tsc separately to check types.
- Separate app and listener so tests can choose an unused port.
- Start with a local target for repeatable exercises without API keys. The health route only shows that this process responds.
- Keep the consecutive failure count on the monitor so restarts preserve progress. Commit the count, check and incident together to avoid partial updates. A partial unique index prevents two open incidents for the same monitor.
