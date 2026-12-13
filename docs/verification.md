# Verification

The acceptance matrix exercises the shared domain, the running Next.js web API, the manual browser workflow and the optional MCP transport. The release criteria and test IDs are defined in the [verification plan](plans/05-verification.md).

## Environment and commands

The December 13, 2026 run used Ubuntu 20.04.3 under WSL, Node 24.5.0, SQLite 3.50.3, Next.js 16.5.1, Playwright 1.66.0 and Chromium 134. Browser tests exercised a loopback Next.js server and a temporary SQLite database. The manual server ran with MCP disabled, Next.js telemetry disabled and no model provider credentials in its environment.

Run the domain, persistence, and in-process MCP SDK checks with `npm run test:unit`. Run the browser and HTTP acceptance cases from a shell without model provider credentials. With port 3000 free, Playwright starts the Next.js server.

```bash
qa_db_dir=$(mktemp -d /tmp/contract-visualiser-qa.XXXXXX)
CONTRACT_VISUALISER_DB_PATH="$qa_db_dir/checks.sqlite" \
  CONTRACT_VISUALISER_MCP_ENABLED=false \
  NEXT_TELEMETRY_DISABLED=1 \
  PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/home/jacob/.cache/ms-playwright/chromium-1161/chrome-linux/chrome \
  npm run test:e2e -- tests/acceptance.spec.ts --workers=1 --output playwright-report/qa
```

The Chromium override is specific to this environment. On a supported platform, install Playwright's Chromium and omit the override. When a Next.js server already listens on port 3000, Playwright reuses it. Start that server with the same database and disabled MCP settings before running the manual cases.

Run `bash tools/verify-mcp-live.sh` with the same Chromium override for the browser and SDK test. The runner provisions a temporary database, project and credential for an isolated Next.js instance. See the [live runner](../tools/verify-mcp-live.sh) and [MCP setup](mcp-setup.md) for the manual equivalent.

## Recorded runs

| Check | Commit | Observed result |
| --- | --- | --- |
| `npm run test:unit` | `b36a2db` | 30 passed, including domain, SQLite, route handlers and MCP SDK transport. |
| `tests/acceptance.spec.ts` and `tests/diagram.spec.ts` on port 3000 | `72b3b27` | 16 passed, including four acceptance cases and all twelve sketch regressions. |
| `tests/acceptance.spec.ts` on port 3000 | `e0f0d6a` | 4 passed after adding imported contract text preservation and two-draft selection coverage. |
| `tests/mcp-live.spec.ts` on port 3017 with `PLAYWRIGHT_EXTERNAL_SERVER=true` | `e0f0d6a` | 1 passed against running Next.js over Streamable HTTP, independently reproduced after the first pass at `b36a2db`. |

The first running Next.js check at frontend commit `4ca617b` passed both HTTP cases. The browser inspector hit a React Flow update loop during automatic component selection. The browser run passed after `fa25f09` changed node selection handling. The live MCP check also exposed a typed error crossing Next.js route bundles and returning HTTP 500. Commit `3ff5005` kept the shared store and bound service errors to the active route bundle. The rerun received HTTP 409 with `REVISION_CONFLICT`.

The ungrounded reciprocal-call test initially showed two required outputs marked eligible without a source. Commit `bcd8631` grounded output analysis in declared values. Both the ungrounded and independently grounded cases now pass.

The supervisor independently reran the combined 16-case suite, the strengthened 4-case suite and the live MCP case. Final checks at `6aa6df7` passed all 30 unit tests, type checking, lint and a production build. The build includes the browser routes, optional MCP endpoint and preserved sketch route.

## Acceptance evidence

| ID | Check and evidence |
| --- | --- |
| V01 | The browser created a project, mapped a service call, rebuilt contracts, rejected a review and published the resubmitted draft. Reload showed the approved contract. MCP returned HTTP 404 and the browser recorded zero external requests. |
| V02–V03 | The browser selected a disconnected owner, attached a standalone schema, added two contracts and a linked schema, renamed the owner and reloaded. The stable owner ID and exact imported contract text persisted. The HTTP inspector read standalone and linked attachments from the requested revision. |
| V04 | The browser switched owners by keyboard and moved between approved and two draft views. Each draft had a component named Inventory with different definitions. Concurrent HTTP reads returned the requested historical revisions and owners. |
| V05 | The browser explained malformed JSON in an uploaded Avro file, then exported the corrected schema with the union, default and exact CRLF bytes. The web API round-tripped the same raw bytes. Domain tests rejected invalid Avro defaults. |
| V06 | The domain and browser rebuilds returned equal candidates and findings. Dragging a browser call node changed saved layout coordinates with an equal semantic preview. |
| V07 | Domain cases covered missing branch values, unproven provider outputs and circular evidence. The browser removed a mapping, displayed the blocking source path, followed it to the flow, then restored the mapping. |
| V08 | Domain impact test traces a shared provider's change to two direct callers and one transitive caller with distinct impact labels. |
| V09 | Domain ownership test preserves supplied imported and external definitions, emits a suggestion for the import and flags the external incompatibility. |
| V10 | Service tests covered rejection, supersession, atomic rollback, retry and reload. The browser rejected a review while the baseline stayed at version zero. HTTP checked the frozen digest, published exactly one version, replayed the same receipt and rejected a duplicate decision with a new request ID. |
| V11 | A held browser request reached the server after an MCP write succeeded on the same revision. The browser received HTTP 409 `REVISION_CONFLICT`, retained the edit and explicitly reapplied it against the updated draft. |
| V12 | SDK tests returned `FORBIDDEN` for cross-project reads and read-only writes, and `TOOL_NOT_FOUND` for agent approval. Browser HTTP rejected the MCP credential on review routes. Service tests verified denied writes left storage unchanged. |
| V13 | Browser disconnect revoked the token and subsequent SDK access returned HTTP 404. Reload retained the saved draft and enabled a further manual edit while the approved snapshot stayed unchanged. The route test also revoked a write while its body was arriving. |
| V14 | Equivalent edits through running web and MCP endpoints returned equal candidates, definitions, stable IDs, diagnostics and impact paths. The fixture produced `TYPE_MISMATCH` and an incompatible caller, and the MCP definition read preserved raw Avro bytes. |
| V15 | Running web API blocked a competing frozen review after the baseline advanced. Forking the updated baseline and submitting for fresh approval allowed publication. |

The manual test emits screenshots under `playwright-report/qa`. The archived evidence shows the [saved inspector](evidence/inspector.png), the [pending frozen review](evidence/before-approval.png) and the [approved contract after reload](evidence/after-approval.png).

## Verification limits

The local SDK client verified MCP protocol discovery and user workflows. A separate Codex client session remains unverified. Advanced Avro writer-reader compatibility, runtime or business behavior inference and hosted authentication stay outside the tested scope.

After a successful conflict replay, the add-component form retains its submitted text. The recovered component is saved and visible in the draft.

The legacy `/sketch` route and its twelve tests were subsequently removed at the owner's request. Historical run counts above describe their recorded commits; current CI exercises the contract workspace only.

## OpenAPI import verification

At `fc277a9`, all 37 unit/service/SDK tests passed, including import parity, replay, conflict and rollback checks. Four existing browser cases passed, followed by two import cases: YAML upload through mappings, blocked review, repair, approval and exact CRLF download; and import of the supplied four-service flight system with missing bookingId diagnostics. The live MCP/browser case, type checking, lint and a clean production build also passed. The build no longer includes `/sketch`; a browser HTTP check receives 404.

The supplied booking-service YAML had misindented 402/409 responses. Its original is retained as a rejection fixture; a corrected copy is included with the [example system](../examples/flight-booking-system/README.md). The owner's Downloads files were not changed. The importer rejects unresolved references, unsupported body shapes, compositions and differing success response schemas. It does not infer implementations or check business constraints such as minimum fares.
