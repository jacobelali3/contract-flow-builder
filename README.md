# contract-flow-builder
Technical challenge for Westpac AI Engineer role

# System Sketch

A small draw.io-style system architecture editor built with Next.js, TypeScript, and React Flow.

## Run

Requires Node.js 20.9 or newer.

```sh
npm install
npm run dev
```

Open http://localhost:3000. The editor starts with an example order platform.

## Use the editor

- Click or drag an element from the left palette. Search the palette or use the Outline tab to find nodes already on the canvas.
- Move nodes by dragging them. Scroll to zoom, use the hand tool to pan, or use the bottom-left controls to fit the diagram.
- Drag between connection handles or use the link button to create a directed relationship. Click a connection to change its type, reverse it, or delete it.
- Select a node to edit its name, type, technology, and description.
- Add boundaries and assign nodes using their Boundary property. Moving a boundary moves its members. Select a boundary to resize it. Deleting a boundary keeps its members in place.
- Use Undo/Redo for edits, movement, and resizing. Keyboard shortcuts: V selects, H pans, Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z redoes, and Delete removes the selection.
- Changes save in local storage in the current browser. Export JSON for a portable copy; import that JSON to resume elsewhere. Import replaces the current diagram and supports Undo.

### Supported model

All 11 node types are available: Component, Service, Operation, Contract, Field, Transformation, DataStore, Event, Requirement, Decision, and Constraint.

All eight directed relationships are available: EXPOSES, REQUIRES, PRODUCES, CONSUMES, READS_FROM, DERIVED_FROM, TRANSFORMS, and DEPENDS_ON. Relationship types describe the diagram; endpoint types are not restricted.

Presets map databases to DataStore, APIs to Operation, Kafka topics to Event, and Kafka listeners to Component. Boundaries are visual grouping containers, separate from the domain node types. Boundaries support one level of grouping.

This app stores one active diagram locally. It has no backend, user accounts, or collaboration service. JSON is the interchange format; native draw.io XML is not supported.

## Verify

```sh
npm run typecheck
npm run build
npx playwright install chromium
npm test
```

Browser tests exercise adding and editing nodes, connections, grouping, persistence, JSON import/export, movement, zooming, and mobile controls. Model tests cover valid exports, invalid imports, and deletion semantics.

On machines with an existing compatible Chromium executable, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` instead of installing Playwright's default browser.

## Source

- `app/components/diagram-editor.tsx` — canvas, palette, inspectors, history, storage, and file actions.
- `lib/diagram.ts` — node and relationship model, example graph, import validation, and deletion logic.
- `app/globals.css` — responsive editor styles.
- `tests/diagram.spec.ts` — model and browser checks.

For a production server, run `npm run build` followed by `npm start`.
