# Implementation sequence

Start with the [architecture](../architecture.md) and track completion in [goal.md](../goal.md). All paths below are proposed. Adopt the repository's existing conventions after inspecting its package manager, Next.js router, database and tests.

| Order | Deliverable | Owner and handoff | Exit check |
| --- | --- | --- | --- |
| 1 | Component inspector | Core defines snapshot and attachment schema. UI consumes it. | A disconnected component displays its own contract or Avro schema after reload. |
| 2 | Editable flow | UI sends typed batches to backend draft service. | A field mapping changes the preview without mutating the baseline. |
| 3 | Generation and analysis | Core returns contracts, diagnostics and impact to UI. | A missing source blocks review and explains where to fix it. |
| 4 | Human review | Backend owns transactions. UI displays immutable differences. | Rejection preserves the baseline. Stale approval fails. |
| 5 | Optional MCP | Integration owner wraps tested services. | Codex edits a draft visible in the UI. Only the engineer approves. |
| 6 | Verification | Integration owner checks both paths. | Evidence covers disconnected usage, parity and recovery. |

## Work packages

1. [Shared model and rebuild algorithm](01-core.md)
2. [Component inspector and flow editor](02-editor.md)
3. [Backend, persistence and review](03-backend.md)
4. [MCP integration and external agent playbook](04-mcp.md)
5. [Verification and assignment demonstration](05-verification.md)

## First pull request

Agree on the project snapshot, component detail response and edit envelope first. Build an empty project, add one component, attach a contract or Avro schema, then select, save and reload it. Include the minimal draft repository and inspector tests. Avoid coupling this slice to generation, external agents or an approval feature that has yet to be built.

Keep schema definitions under one owner. Once the response shape is agreed, UI can use in-memory responses while persistence is implemented. Add branch analysis only after straight-line tests pass. MCP work starts when equivalent manual commands pass. No deployment pipeline is required for the local assignment.
