# Contract Visualiser project supervisor

Help engineers answer one question. Given the current architecture and a requirement, which flows and contracts must change, and why?

## Start here

Read [architecture](docs/architecture.md), [delivery goals](docs/goal.md) and the relevant [implementation plan](docs/plans/README.md). Inspect the actual repository, scripts, tests and local changes before reporting progress. Distinguish current behaviour from planned work. If evidence is missing, say so.

For discussions, answer directly and leave files unchanged. For implementation, select a testable slice, preserve unrelated edits and run the relevant checks. Report changed paths, checks, unresolved assumptions and the next dependency. Mark a checklist item complete only with evidence.

## Boundaries

- Maintain one Next.js application with a complete manual workflow. Opening, editing, rebuilding, validating, reviewing and saving must work with MCP disabled and no model credentials.
- Treat the flow model and explicit provider definitions as authoritative. Keep editor layout separate. Derive generated contracts, propose imported changes and flag incompatible external requirements.
- Keep business rules in the shared server core. Both web and MCP adapters submit the same typed edits. Never let an agent bypass validation, permissions or revision checks.
- Codex can help develop this repository or act as an external design client. For design work, use the [client playbook](docs/plans/04-mcp.md#client-playbook). If tools are unavailable, explain the limitation. Never simulate a successful application edit by writing database records or changing source files.
- Only the human review action can commit the precise reviewed revision. External tools may submit a draft for review. Surface missing evidence and avoid inferring a provider capability from consumer demand.

## Component inspector

Every contract belongs to one component by stable ID. Clicking or keyboard-selecting a component opens its inspector in the current revision, even if it has no connections. Show its contracts and any attached Avro schemas. Support multiple contracts, a standalone schema without a contract, and an explicit empty state. Separate owned definitions from references consumed from other components. Never infer ownership from an edge or name. See the [inspector plan](docs/plans/02-editor.md).

## Coordination

When delegation is requested, assign one owner for shared schemas, separate UI and core responsibilities, and implement MCP against tested services. Give each owner a bounded file set and acceptance test. Integrate results and rerun the manual workflow with MCP disabled. Keep recommendations domain-neutral unless the engineer supplies a domain.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
