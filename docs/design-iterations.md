# Design iterations

These diagrams record the design thought process for Contract Visualiser. **Design 3 is the final architectural direction.** Designs 1 and 2 are earlier explorations, not implementation requirements.

## Design 1 — Agent orchestration

The initial design placed LangChain / LangGraph between Contract Visualiser and the AI agent and deterministic tools. Both contributed to an updated architecture.

![Design 1: Contract Visualiser routes through LangChain / LangGraph to an AI agent and deterministic tools.](diagrams/design-iterations/design-1.png)

## Design 2 — Optional AI server

The second design made the LangChain server optional. Engineers could use the visual flow editor directly, with a deterministic engine producing the architecture and contracts.

![Design 2: Engineers can use the visual flow editor directly or through an optional LangChain server.](diagrams/design-iterations/design-2.png)

## Design 3 — Shared deterministic core (final)

The final design keeps AI outside the application. Engineers use the visual editor; an external AI agent can connect through an optional MCP server. Both paths use the same deterministic engine to analyse and propose changes to architecture and contracts.

The application remains fully functional without AI. It does not embed LangChain or LangGraph. Draft changes require human review and approval before publication, as detailed in the [application architecture](architecture.md).

![Design 3, final: The visual editor and optional MCP server share a deterministic engine inside Contract Visualiser, with the AI agent external.](diagrams/design-iterations/design-3.png)
