# 05 — Verification and assignment demonstration

These are planned tests. Record the commit, environment, command, observed result and evidence for each run. Use the repository's test runner, HTTP integration harness and browser tests. Run type checking, lint and a production build before handoff.

| ID | Exercise | Pass condition |
| --- | --- | --- |
| V01 | Start without MCP settings or provider credentials | Manual project creation, editing, generation, review and reload work. No model calls. |
| V02 | Click a disconnected component, attach a contract, rename it and reload | The owner ID remains stable and the original definition is visible. |
| V03 | Attach only an Avro schema, then add a contract and another schema | No placeholder contract is created. Standalone and linked definitions remain separately accessible. |
| V04 | Switch quickly between two owners and draft versions | Late responses never leak the previous selection. Empty state appears only for an empty result. |
| V05 | Upload malformed Avro and export a valid schema with a union and defaults | Invalid data is explained. Valid raw content round-trips unchanged. |
| V06 | Change a generated mapping and rebuild twice | Same candidate and diagnostics both times. Moving a node has no semantic effect. |
| V07 | Add a requirement without a provider source or omit a branch binding | Missing source path is visible. Review is blocked until resolved. |
| V08 | Change a shared provider used by two callers | Both callers are inspected. The diff distinguishes incompatible fields from possible impact. |
| V09 | Exercise imported and external definitions | Imported changes are suggestions. No external schema is rewritten. |
| V10 | Reject, resubmit after edits, approve twice and simulate a failed transaction | Baseline is unchanged on rejection or failure. At most one approved version is added. |
| V11 | Race a browser write against an MCP write on the same revision | Exactly one succeeds. The other receives a conflict and retains local work. |
| V12 | Attempt cross-project, read-only write and agent approval requests | All denied without changing stored data. No secrets in logs. |
| V13 | Disable MCP during a draft and reopen manually | New tools are refused. Saved draft and approved architecture remain accessible. |
| V14 | Apply equivalent edits via web and MCP from identical baselines | Normalised contracts, owner IDs, findings and affected paths match. Ignore audit IDs and timestamps. |
| V15 | Change a baseline after preview and attempt approval | Stale review cannot publish. Rebuild and fresh human approval are required. |

## Demonstration sequence

1. Start offline with MCP disabled. Open the component inspector. Show a contract and a standalone Avro definition.
2. Add a call and map a source. Remove the mapping to reveal a diagnostic. Restore it and inspect the proposed contract diff.
3. Reject once, verify the approved version is intact, then repeat and approve. Reload and compare the saved result with the preview.
4. Enable a scoped local client on a separate draft from the same starting snapshot. Repeat the edits and compare results. Disable access, then continue manually.
5. Archive the test report, before and after screenshots, redacted tool results and known limits. Mark any unavailable client check as unverified.
