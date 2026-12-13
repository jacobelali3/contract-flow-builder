# AI-assisted architecture visualizer

Help an engineer answer **“Given this existing system and a new requirement, what needs to change, and why?”** The engineer should be able to inspect the proposed changes directly on the diagram, challenge the reasoning, and approve a revision.

## First version

Start with an editable architecture diagram and a plain-language requirement. Keep one structured model behind the diagram and the AI assistant. It needs three concepts.

- **Components** have stable IDs, names, responsibilities and known constraints.
- **Connections** describe who interacts with whom, for what purpose and through which contract, if known.
- **Contracts** describe an operation, its provider, required inputs and outputs.

Support manual editing so engineers can fill in missing details. A diagram that omits an operation leaves its availability unknown. Ask for clarification when the answer would change the design. Otherwise label the assumption in the proposal.

## From requirement to approved change

1. **Load** the current model and keep it as the baseline for review.
2. **Propose** changes using one AI agent. Identify required capabilities, explain which components can be reused or modified, and justify any new component. List new or changed contracts and their callers. Return structured edits with reasons, trade-offs and open questions.
3. **Validate** the edits in application code against a copy of the baseline. Check IDs, connection endpoints, contract references and any explicit input mappings. Distinguish invalid references from missing information. Passing these checks does not prove the business logic works.
4. **Preview** the candidate diagram. Highlight additions, modifications and removals. Show the contract changes and reasoning alongside it.
5. **Review** with the engineer. Feed comments or validation errors back into the proposal step. Bound automatic retries and surface unresolved issues. Revalidate each revision.
6. **Save** only the exact validated revision the engineer approves. Rejection leaves the baseline untouched.

## Implementation guidance for subagents

Keep the first end-to-end workflow small. Application code owns validation, diagram rendering and persistence. The agent owns design suggestions. LangChain is a candidate for structured model output and LangGraph for branching, retries and resumable review. These are design options, not fixed dependencies.

Defer multiple agents, repository analysis, automatic diagram import and comprehensive field-level lineage until the proposal and review workflow works end to end.