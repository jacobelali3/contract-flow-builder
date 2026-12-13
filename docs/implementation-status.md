# Implementation status

Current phase: verified domain/service foundation; frontend and MCP implementation.

All agents use `gpt-6.2-sol`, high reasoning. Three agent slots require staged assignments. Each owner makes small commits restricted to their files. VERIFIED requires supervisor review and executed acceptance checks.

| ID | Task and acceptance | Owner | Dependencies | Status |
| --- | --- | --- | --- | --- |
| F01 | Stable IDs, component attachments, strict typed atomic edits; invariant tests | domain | Repository analysis | VERIFIED |
| F02 | Deterministic generation, provenance, validation, ownership, impact; V05–09 | contracts | F01 interfaces | VERIFIED |
| B01 | SQLite snapshots, drafts, receipts, revision conflicts; reload/race tests | backend | F01 | VERIFIED |
| B02 | Frozen review, human approval, rollback and stale rejection; V10–12,V15 | backend | B01,F02 | VERIFIED |
| U01 | Component canvas/inspector, attachment editing/export, revision selection; V02–05 | frontend | F01,B01 interfaces | IN_PROGRESS |
| U02 | Flow editor, mappings, findings, diff, human review; V01,V06–10 | frontend | U01,F02,B02 | IN_PROGRESS |
| M01 | Disabled-by-default scoped Streamable HTTP tools; SDK transport tests | mcp | Tested B01,B02 | IN_PROGRESS |
| Q01 | Independent acceptance matrix, browser workflow, transport parity | qa | U02,M01 | IN_PROGRESS |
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

Commands run: `npm run lint`; `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/home/jacob/.cache/ms-playwright/chromium-1161/chrome-linux/chrome npm run test:e2e -- tests/diagram.spec.ts` (12 passed). Supervisor reran 13 domain/backend tests plus 7 contract tests and 3 additional mapping/transform/removal checks: all passed, covering ownership, atomic edits, idempotency, immutable revisions, transaction rollback, stale reviews, actor scope/revocation and raw export. Typecheck, lint and initial production build pass. A tracing warning is being addressed. The browser API client is in place.

## Blockers and remaining work

No product decision requires input. Dependencies installed; initial lint passes. All tasks above remain unverified until integration checks run. Production hosting, arbitrary code execution and advanced Avro compatibility remain outside the documented first release scope.

## Coordination update

Deadline: 06:46 UTC on 2026-12-13 (owner allowed 26 minutes at 06:20). Old agents retained pre-restart sandbox permissions; supervisor now commits their checkpoints centrally. New frontend and MCP agents inherit unrestricted permissions. Design-history images are separately committed as `791e270` in PR #4, https://github.com/jacobelali3/contract-flow-builder/pull/4.

## Supported first-release boundaries

OpenAPI comparison supports JSON definitions, basic request/response shapes and local references. YAML and complex schema compositions return explicit unknown findings. Avro definitions preserve exact text and validate through avsc; generated primitive fields are supported, while advanced writer/reader compatibility is explicitly unknown. Browser and live MCP verification are still in progress.
