# Contract Visualiser architecture

An engineer edits an execution flow and sees exactly which contracts would change, which callers are affected and which data is missing. The full workflow runs locally without a model. An external client such as Codex can propose the same edits through an optional Model Context Protocol (MCP) endpoint.

**Status** — implemented local application in one Next.js repository. See [verification evidence](verification.md) for the tested scope and known limits. See [milestones](goal.md), [implementation plans](plans/README.md) and the [diagram gallery](diagrams/README.md).

![Application boundaries](diagrams/application.png)

The [design iterations](design-iterations.md) record how this architecture evolved. Design 3 is the final direction; the earlier LangChain / LangGraph options are historical explorations.

## Responsibilities

| Boundary | Owns |
| --- | --- |
| Browser | Architecture canvas, per-operation flow editor, mapping inspector, diagnostics, review and MCP settings |
| Next.js web handlers | Authorise the project user, parse requests, call application services and return revision-specific results |
| Optional MCP handler | Authenticate a scoped client and translate tool calls to the same application services |
| Domain core | Apply edits, resolve data dependencies, derive contracts, validate, compare and compute impact |
| Repository | Persist immutable baselines, editable drafts, review snapshots and audit events |
| External agent | Interpret requirements, inspect evidence, suggest edits and explain trade-offs |

The browser and MCP adapters call shared services in-process. No internal HTTP round trip is necessary. No LangChain server, LangGraph workflow, embedded chat or model API key is required. The external client chooses its own reasoning strategy. The application controls all mutations.

## Component inspector

Every contract belongs to one component by stable ID. Clicking or keyboard-selecting a component opens its inspector in the current revision, even if it has no connections. Show its contracts and any attached Avro schemas. Support multiple contracts, a standalone schema without a contract, and an explicit empty state. Separate owned definitions from references consumed from other components. Never infer ownership from an edge or name. See the [inspector plan](plans/02-editor.md).

## Execution workflow

![Shared workflow](diagrams/execution-workflow.png)

1. Open an approved version and create a draft. A new project starts at an empty version zero.
2. Edit components and calls manually, or grant an external client access to a designated project. Both paths produce typed operations.
3. Check operation shape, permissions and expected versions. Apply the batch to a copy. Persist a structurally sound draft even when its business mappings are incomplete.
4. Rebuild the draft contracts and compare them with the baseline. Explain each difference with its originating flow, node and field. List blocked requirements separately from proposed changes.
5. Let the engineer correct or reject the draft. Submission freezes a valid review snapshot. Further edits invalidate that review.
6. On explicit approval, recheck the baseline, draft and snapshot identity in a transaction. Publish the reviewed model and contracts together. Conflicts require a refreshed comparison and fresh approval.

## What drives a contract?

The architecture view groups operations by component. A flow belongs to one operation. A service-call node references a provider operation by stable ID. Component connections summarise these calls. A planning-only connection has no schema effect until it is bound to a call. Moving a node changes layout only.

Request fields come from declared inputs. Response fields come from output bindings. Consumer mappings describe demand. An explicit mapping may propose exposing a provider field with a known source. A consumer field name alone never proves that the provider has data. Show a source gap if production cannot be established.

| Ownership | Rebuild policy |
| --- | --- |
| Generated | Regenerate the draft from declared boundaries and bindings. Review removals and breaking changes before publication. |
| Imported | Keep the original immutable. Show a proposed patch. Require an explicit revised import or a changed flow to resolve an incompatibility. |
| External | Compare against the supplied interface. Never mutate it. Require another mapping or an updated verified definition. |

## Scope

First support typed object fields, direct mappings, synchronous calls and a small set of named transformations. Add conditional paths after straight-line generation works. Use full project rebuilds initially. Optimise only after equivalence tests. Defer arbitrary code execution, unbounded loops, source-code inference, production hosting and automatic service implementation.

Structural validation checks declared evidence. It cannot establish runtime behaviour or business correctness. The [core plan](plans/01-core.md) defines uncertainty, compatibility and failure handling.
