# Delivery goals

**Release criterion** — an engineer can design and review a contract change from a flow edit with MCP switched off. Enabling MCP lets an external agent perform the same draft edits. The engineer keeps final control.

These checkboxes track independently verified work. Detailed evidence and remaining work are recorded in [implementation status](implementation-status.md). See the [implementation sequence](plans/README.md) for ownership, handoffs and verification.

## Component inspector

Every contract belongs to one component by stable ID. Clicking or keyboard-selecting a component opens its inspector in the current revision, even if it has no connections. Show its contracts and any attached Avro schemas. Support multiple contracts, a standalone schema without a contract, and an explicit empty state. Separate owned definitions from references consumed from other components. Never infer ownership from an edge or name. See the [inspector plan](plans/02-editor.md).

## Proposed execution workflow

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
- [ ] Select any component to inspect its versioned contracts and optional Avro definitions, including standalone .avsc files. Verify empty, multiple and schema-only states.
- [ ] Create two components, expose an operation, connect a caller and map a field using only the UI.
- [ ] Rebuild a generated draft contract and show a linked diff. Save the draft and reload it without changing the baseline.

## M2 — Contract integrity

- [x] Validate required inputs, response sources, nullability, field types and transformations. Report paths and unresolved evidence.
- [x] Implement generated, imported and external ownership policies.
- [x] Trace direct and transitive consumers. Test branch availability and safe field removals.

## M3 — Review and publication

- [ ] Compare revisions, correct errors and submit a valid snapshot. Reject without touching the baseline.
- [ ] Publish atomically. Test stale and duplicate approvals, rollback and reload.
- [ ] Demonstrate the complete manual workflow without an AI account, server or network call to a model.

## M4 — Optional MCP

- [ ] Implement a disabled-by-default endpoint, scoped permissions, tool schemas, local setup and disconnect handling.
- [ ] Let an external client inspect the model, edit drafts, read diagnostics and submit a revision for human review.
- [ ] Prove web and MCP parity, prevent approval through tools and preserve manual editing after disconnection.

## M5 — Assignment evidence

- [ ] Run the [acceptance matrix](plans/05-verification.md), record reproducible checks and document unsupported cases.
- [ ] Demonstrate one manual change and the equivalent MCP change against the same starting version. Compare generated contracts and diagnostics.
