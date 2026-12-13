# 02 — Component inspector and visual editor

**Owner** — Next.js frontend. Start with a canvas and a side panel. Use existing UI components where possible. Keep the text view usable without graph gestures.

![Component selection](../diagrams/component-inspector.png)

## First interaction

1. Select a component by click, keyboard or explorer. Highlight it and open the inspector without navigating away from the diagram. No connection is required.
2. Resolve the selected component against the active project and baseline or draft revision. Show its name, revision label and counts for Contracts and Avro schemas.
3. Show the definition directly when only one exists. With multiple definitions, present a labelled list with format, version, ownership and operation or message role. Selecting a contract filters its linked schemas while keeping standalone schemas discoverable.
4. Display operations, request and response fields, required flags and constraints alongside a raw definition view. For Avro, show the record name and namespace where applicable, ordered fields, unions, defaults and raw JSON. Preserve the source on copy or download.
5. Separate **Owned** from **Consumed**. A consumed definition links to its owner. Clicking an edge selects the relevant provider contract without moving it to the caller.
6. With no definitions, show “No contract or Avro schema attached” and offer draft actions to define a contract or attach an .avsc file. With only a schema, open it immediately. Never require a placeholder contract.

## Draft editing

- Create or select a draft before a write. Set componentId from the selection and show the target owner before attaching. Parse locally for fast feedback and validate again on the server. Prevent duplicate submissions.
- Expose an operation from its owner's contract. Open its flow and add Input, Service Call, Transform and Output nodes. Add Condition and merge handling after straight-line bindings pass.
- Distinguish control arrows from field bindings. Show available typed values and the chosen provider operation at each call. Highlight incompatible mappings with text and a link to their source.
- On edit, update the pending view and send one batch with its expected revision. Replace pending results with the server result. Do not display a previous successful validation against a newer draft.
- Compare before and after for the selected component, contract and schema. Mark additions, removals and modifications with text and colour. Selecting a diagnostic jumps to the relevant node and field.

## Recovery and accessibility

Cache by project, revision, component and definition. Cancel stale loads and check the active selection before rendering. Clear details on deselection or removal. Handle access denied and fetch failure separately from empty results. Return focus to the selected component when the panel closes.

Show new external revisions via version polling while a project is open. Keep unsent local edits separate on conflict. Offer reload and deliberate reapply. Closing MCP access must leave the canvas, unsaved input and saved drafts intact.

## Completion checks

Test a disconnected component, contract-only, Avro-only, both, neither, multiple versions, rapid selection changes and a renamed owner. Verify keyboard navigation, exact raw export, invalid file feedback and reload. Confirm that inspecting a baseline while a draft is open never edits the baseline.
