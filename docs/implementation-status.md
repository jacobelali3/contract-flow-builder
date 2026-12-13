# Implementation status

Current phase: shared domain foundation, transactional services and integration preparation.

All agents use `gpt-6.2-sol`, high reasoning. Three agent slots require staged assignments. Each owner makes small commits restricted to their files. VERIFIED requires supervisor review and executed acceptance checks.

| ID | Task and acceptance | Owner | Dependencies | Status |
| --- | --- | --- | --- | --- |
| F01 | Stable IDs, component attachments, strict typed atomic edits; invariant tests | domain | Repository analysis | IN_PROGRESS |
| F02 | Deterministic generation, provenance, validation, ownership, impact; V05–09 | contracts | F01 interfaces | IN_PROGRESS |
| B01 | SQLite snapshots, drafts, receipts, revision conflicts; reload/race tests | backend | F01 | IN_PROGRESS |
| B02 | Frozen review, human approval, rollback and stale rejection; V10–12,V15 | backend | B01,F02 | IN_PROGRESS |
| U01 | Component canvas/inspector, attachment editing/export, revision selection; V02–05 | frontend (next slot) | F01,B01 interfaces | TODO |
| U02 | Flow editor, mappings, findings, diff, human review; V01,V06–10 | frontend | U01,F02,B02 | TODO |
| M01 | Disabled-by-default scoped Streamable HTTP tools; SDK transport tests | MCP (next slot) | Tested B01,B02 | TODO |
| Q01 | Independent acceptance matrix, browser workflow, transport parity | QA (next slot) | U02,M01 | TODO |
| I01 | Build, types, lint, regression tests, documentation and evidence | supervisor | All | IN_PROGRESS |

## Repository evidence and decisions

- Starting commit: `ff77aae`; initial working tree clean. Existing Next.js App Router application uses React Flow, TypeScript, npm and Playwright. It is a browser-local general diagram editor with no server domain or persistence.
- Preserve the existing diagram editor and its tests as a legacy sketch route; the contract workspace becomes the primary application.
- Support OpenAPI and Avro only. Contract ownership and explicit provider declarations remain authoritative; generated definitions cannot create unsupported provider capabilities.
- Domain owner alone controls shared schemas and edit protocol. Layout is separate from semantic flows. Generation returns a shared Preview.
- Use Node 24 built-in SQLite for local transactional storage, Zod for request validation, avsc for Avro parsing, and the MCP SDK for optional stateless HTTP.
- TypeScript 6.0.3 is pinned to satisfy the installed Next.js ESLint peer range; the starting TypeScript 7 dependency was incompatible with that range.
- Local single-user application: loopback server, cookie-backed human sessions and origin checks. Scoped bearer credentials are exclusively for MCP. Human approval publishes the precise frozen review.
- Existing localStorage diagrams have no authoritative component ownership; preserve them without automatic conversion.

## Verification

Repository and required design documentation inspected. Initial lint passes. SQLite 3.50.3 opens successfully on Node 24.5.0. All 12 legacy sketch regression checks pass using Playwright and Chromium 134. New domain and integration acceptance checks remain pending.

Commands run: `npm run lint`; `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/home/jacob/.cache/ms-playwright/chromium-1161/chrome-linux/chrome npm run test:e2e -- tests/diagram.spec.ts` (12 passed). Initial typecheck remains blocked by in-progress domain modules. The browser API client is in place.

## Blockers and remaining work

No product decision requires input. Dependencies installed; initial lint passes. All tasks above remain unverified until integration checks run. Production hosting, arbitrary code execution and advanced Avro compatibility remain outside the documented first release scope.
