# PulseWatch

## Before each phase

- Read PROJECT_CONTEXT.md, PROGRESS.md, ARCHITECTURE.md, DECISIONS.md and README.md. Inspect the code and Git status. Preserve work in progress.
- Briefly explain the current problem and proposed solution before implementing the phase.
- The developer knows the fundamentals of APIs, TypeScript, Express and PostgreSQL. Implement features, boilerplate and configuration directly. Explain important business logic, unfamiliar concepts and architectural trade-offs so the developer can discuss them in interviews.

## Implementation

- Keep TypeScript, Express, React, PostgreSQL, pg, Tailwind CSS and Recharts. Preserve the existing UI design, typography, colors, animations and responsive layouts.
- Keep changes incremental, compatible with Windows and compatible with existing features where possible. Preserve historical data. Add numbered SQL migrations for schema changes and preserve existing migrations. Never reset the database.
- Avoid unnecessary dependencies and complexity. Keep the current approved monitoring targets until a dedicated phase adds safe target configuration.
- Keep credentials and environment secrets out of Git and documentation. Never include local `.env` files.

## After each phase

- Run relevant automated tests and report the results. Use type checking and the relevant backend, PostgreSQL or browser tests for the changed behavior.
- Keep project memory current after significant changes. Record completed work, verification, limitations and the next task in PROGRESS.md. Update PROJECT_CONTEXT.md, ARCHITECTURE.md, DECISIONS.md and README.md when their contents change.
- Report files changed, features implemented, the technical explanation, tests and results, manual testing instructions, remaining limitations and a suggested Git commit message.
- The developer authorized a commit and GitHub push after each of the nine revamp phases. After verification, review the staged changes, commit the completed phase, push to RishantsaiP/PulseWatch and verify the remote commit. Record the phase number in PROGRESS.md. This authorization covers these nine phases only.
