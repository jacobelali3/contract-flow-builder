# Contract Visualiser

Design execution flows, inspect the contracts owned by each component, and review the resulting changes before publishing an architecture. OpenAPI and Avro are the supported definition formats. The manual workflow does not require AI, model credentials or an MCP client.

Implementation and verification progress is tracked in [implementation status](docs/implementation-status.md). The [architecture](docs/architecture.md) and [acceptance matrix](docs/plans/05-verification.md) describe the intended release.

## Local development

Use Node.js 24.5 or newer and npm. The application uses Node's built-in SQLite API.

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:3000. Development and production commands bind to loopback. This is a local, single-user application; production hosting and shared authentication are outside this release's scope.

SQLite data is kept in `.contract-visualiser/` by default, outside source control. Set `CONTRACT_VISUALISER_DB_PATH` to choose a different database file. Stop the server before copying the database and its WAL sidecar files for backup; restore a copy into a separate path and verify it before replacing working data.

The original browser-local diagram editor is preserved at http://127.0.0.1:3000/sketch. Its existing localStorage data and JSON import/export remain available. Sketch diagrams are not automatically converted into authoritative contracts because they do not record explicit definition ownership.

## Manual workflow

1. Create a project, then create a draft from its approved version.
2. Add components and select one on the canvas or in the explorer. Its inspector shows owned contracts, linked and standalone Avro schemas, and consumed references.
3. Define a generated OpenAPI or Avro contract and add an operation. Open the operation flow to edit request and response fields.
4. Create the execution flow, add a service call, and connect source and target fields with bindings. Control edges and field bindings are shown separately. Named transforms and conditional paths can also be added.
5. Inspect **Changes** for source gaps, incompatibilities, affected callers and before/after definitions. Edits save to the draft and rebuild automatically; **Rebuild** repeats the check.
6. Submit a valid draft in **Review**. Reject it to keep the baseline, or use **Approve and publish** to commit the exact frozen revision. Further edits invalidate that review.

Drafts survive reloads. Use the revision selector to inspect approved versions without editing them. On a concurrent edit, the workspace retains local work and requires deliberate reload/reapply. Invalid Avro text can be saved as a draft and corrected before review; downloads preserve its original text.

## Optional MCP

See [MCP setup](docs/mcp-setup.md) for token generation, project-scoped access and Codex configuration. Browser settings distinguish endpoint availability from last-tool activity and can revoke the credential. Tools can edit and submit drafts; approval remains a human browser action.

## Supported checks

OpenAPI generation and comparison cover basic object fields, requests/responses, parameters and local references in JSON. YAML and complex schema compositions return explicit unknown findings. Avro text is validated with an Avro parser and preserved exactly; generated primitive fields are supported. Advanced writer/reader compatibility remains explicitly unknown. These structural checks cannot prove runtime behaviour or business correctness.

## Checks

```sh
npm run typecheck
npm run lint
npm run test:unit
npx playwright install chromium
npm run test:e2e
npm run build
```

For an existing compatible Chromium installation, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`. Browser verification in the current Ubuntu 20.04 workspace uses Chromium 134 from Playwright build 1161, because the current browser installer no longer supports that operating system. Use a supported OS and the current bundled browser for new installations.

```sh
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/path/to/chrome npm run test:e2e
```

Run `npm start` after a successful production build.

## Boundaries

- `lib/domain/`: shared typed model, atomic edits, contract generation, diagnostics and impact analysis.
- `lib/server/`: transactional persistence, scoped application services and human sessions.
- `app/api/`: web and optional MCP transport adapters.
- `app/components/`: browser workspace and preserved sketch editor.
- `tests/`: domain, service, transport and browser checks.

Drafts and approved versions are separate. A review freezes a specific revision and digest; only the human web approval action can publish it. Imported definitions retain their original content and produce proposed changes. External definitions remain read-only evidence. A missing provider source blocks review instead of fabricating a capability.

See the [MCP plan and client playbook](docs/plans/04-mcp.md) for optional external-client access. MCP remains disabled unless explicitly configured. Installation and exact tool verification are tracked separately from manual workflow verification.
