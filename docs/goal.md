# Delivery goals

**Release criterion** — an engineer can design and review a contract change from a flow edit with MCP switched off. Enabling MCP lets an external agent perform the same draft edits. The engineer keeps final control.

These checkboxes track independently verified work. Detailed evidence and remaining work are recorded in [implementation status](implementation-status.md). See the [implementation sequence](plans/README.md) for ownership, handoffs and verification.

## Component inspector

Every contract belongs to one component by stable ID. Clicking or keyboard-selecting a component opens its inspector in the current revision, even if it has no connections. Show its contracts and any attached Avro schemas. Support multiple contracts, a standalone schema without a contract, and an explicit empty state. Separate owned definitions from references consumed from other components. Never infer ownership from an edge or name. See the [inspector plan](plans/02-editor.md).

## Execution workflow

| Stage | Owner | Required result |
| --- | --- | --- |
| Open and edit | UI or MCP | Versioned draft operations |
| Rebuild | Core | Reproducible candidate contracts and provenance |
| Check | Core | Field diagnostics and affected callers |
| Compare | UI | Inspectable model and contract differences |
| Decide | Human via web UI | Reject, revise or approve the exact reviewed snapshot |
| Publish | Backend | Atomic version advance or a visible conflict |

## M1 — Manual vertical slice

- [x] Define shared IDs, schemas and operation batches. Persist a baseline and a draft separately.
- [x] Select any component to inspect its versioned contracts and optional Avro definitions, including standalone .avsc files. Verify empty, multiple and schema-only states.
- [x] Create two components, expose an operation, connect a caller and map a field using only the UI.
- [x] Rebuild a generated draft contract and show a linked diff. Save the draft and reload it without changing the baseline.

## M2 — Contract integrity

- [x] Validate required inputs, response sources, nullability, field types and transformations. Report paths and unresolved evidence.
- [x] Implement generated, imported and external ownership policies.
- [x] Trace direct and transitive consumers. Test branch availability and safe field removals.

## M3 — Review and publication

- [x] Compare revisions, correct errors and submit a valid snapshot. Reject without touching the baseline.
- [x] Publish atomically. Test stale and duplicate approvals, rollback and reload.
- [x] Demonstrate the complete manual workflow without an AI account, server or network call to a model.

## M4 — Optional MCP

- [x] Implement a disabled-by-default endpoint, scoped permissions, tool schemas, local setup and disconnect handling.
- [x] Let an external client inspect the model, edit drafts, read diagnostics and submit a revision for human review.
- [x] Prove web and MCP parity, prevent approval through tools and preserve manual editing after disconnection.

## M5 — Assignment evidence

- [x] Run the [acceptance matrix](plans/05-verification.md), record reproducible checks and document unsupported cases.
- [x] Demonstrate one manual change and the equivalent MCP change against the same starting version. Compare generated contracts and diagnostics.

All checked milestones have independently executed evidence in [verification](verification.md). A separate interactive Codex session and the small conflict-replay form cleanup remain documented limitations, not claims of completed verification.

## OpenAPI import follow-up

- [x] Upload OpenAPI 3.0/3.1 YAML or JSON, extract owned operations and top-level fields through the shared web/MCP edit protocol, and preserve the original source.
- [x] Reject malformed or unsupported imports atomically; verify field mappings and human publication in the browser.
- [x] Test the supplied flight-booking contracts and flag the missing bookingId producer after calls are modeled.
- [x] Remove the legacy sketch editor at the owner's request.
