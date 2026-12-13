# Goal — AI-assisted architecture changes

An engineer can open an existing architecture, describe a requirement, review a proposed diagram and contract changes, then revise, reject or approve the proposal. Use [architecture.md](./architecture.md) for the product rationale and scope.

Build one Next.js app in one repository. The UI calls the app's backend. The backend runs LangChain and owns validation and persistence. Keep model credentials and provider code on the server. The three checklists below describe work within that app.

## Shared starting point

- [ ] Follow the repository's existing conventions. If starting from an empty repo, use Next.js with TypeScript and the App Router.
- [ ] Backend owner defines shared schemas for components, connections, contracts and proposed edits. UI and LangChain owners use the same schemas and stable IDs.
- [ ] Define the proposal schema with a baseline version, proposal ID, revision number, structured edits, reasons, trade-offs, assumptions and open questions. Each edit identifies the entity and action (add, update or remove).

## LangChain TODOs

- [ ] Implement one server-side architecture agent. Supply the current model, requirement, prior proposal and engineer feedback when available.
- [ ] Ask the agent to identify existing capabilities, explain reuse or modification, and justify each new component. For every affected operation, identify provider, caller, inputs and outputs.
- [ ] Return structured edits matching the shared schema. Treat undocumented capabilities as unknown. Ask a focused question when the answer changes the design.
- [ ] Wire the proposal step to the backend validator. Return specific validation errors to the agent for at most two automatic corrections, then surface unresolved errors for review.
- [ ] Support revisions after clarification or feedback. Use LangGraph if needed to coordinate retries and pause/resume. Keep approval and saving outside the agent's control.
- [ ] Test with a stub model that returns an invalid edit, a correction and a clarification. Verify retry limits and that feedback removes redundant changes.

## UI TODOs

- [ ] Load the current architecture into an editable diagram. Support adding, editing and removing components and connections, and inspecting or editing contract details.
- [ ] Add a requirement input and conversation panel. Show progress, clarification questions and recoverable failures without discarding the user's text.
- [ ] Render the proposed architecture beside or over the baseline. Label additions, changes and removals using text as well as colour. Keep unchanged elements in place where possible.
- [ ] Let engineers select a changed component or connection to see affected contracts, rationale, assumptions and validation findings.
- [ ] Provide revise, reject and approve actions. Tie approval to the displayed revision. Disable approval while validation is pending, errors remain or the baseline has changed.
- [ ] Test that rejection restores the original view, revision replaces the preview and approval survives a page reload.

## Backend TODOs

- [ ] Implement Next.js route handlers for loading and saving the architecture, creating and revising proposals, and approving or rejecting a specific revision.
- [ ] Store the versioned architecture separately from proposal drafts. Start with a simple persistence adapter that supports reloads.
- [ ] Apply edits to a copy of the baseline. Reject duplicate IDs, dangling connections, invalid contract references and broken explicit input mappings. Report missing information separately from invalid edits.
- [ ] Generate the diagram diff from the baseline and candidate. Return the candidate, diff and validation findings together so the UI previews exactly what can be approved.
- [ ] Revalidate every revision. On approval, atomically check the baseline version and proposal revision before saving the reviewed candidate. Never regenerate it during approval.
- [ ] Test stale approvals, duplicate submissions, rejection, invalid edits and provider failures. Confirm none can overwrite the current architecture unexpectedly.

## End-to-end acceptance test

- [ ] The preview shows how the proposed changes satisfy the requirement and identifies affected components, contracts and callers.
- [ ] The agent flags missing information and asks about decisions that would change the design.
- [ ] When the engineer confirms an existing capability, the revised proposal reuses it and removes duplicate changes.
- [ ] Reject the proposal and verify the baseline is unchanged. Repeat, approve a valid revision and reload to confirm the saved diagram matches the preview.

Defer diagram import, source-code analysis, multiple agents and comprehensive data lineage until this flow works end to end.