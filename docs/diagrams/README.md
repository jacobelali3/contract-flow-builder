# Contract Visualiser diagrams

See the [design iterations](../design-iterations.md) for the three-stage design history. **Design 3 is the final architectural direction.**

Open a PNG for a preview or edit the matching Mermaid source. Read down the main path. Side arrows show alternatives, checks or exceptions.

## Application architecture

[PNG](application.png) · [Mermaid](application.mmd)

```mermaid
flowchart TD
    S1["Choose an editing channel"]
    S2["Next.js web editor"]
    S1 --> S2
    S2 -->|Optional| RS2["External agent via scoped MCP tools"]
    S3["Both adapters call shared application services"]
    S2 --> S3
    S4["Resolve component owners and draft versions"]
    S3 --> S4
    S5["Rebuild contracts and inspect affected callers"]
    S4 --> S5
    S6["Store draft and expose revision-specific preview"]
    S5 --> S6
    S7["Review in the web application"]
    S6 --> S7
    S8["Commit the exact approved snapshot"]
    S7 --> S8
    classDef c0 fill:#dbeafe,color:#142d46,stroke:#7890a8
    class S2,S3,S4,S5,S6,S8 c0
    classDef c1 fill:#ede9fe,color:#142d46,stroke:#7890a8
    class RS2 c1
    classDef c2 fill:#fef3c7,color:#142d46,stroke:#7890a8
    class S1,S7 c2
```

## Inspect a component

[PNG](component-inspector.png) · [Mermaid](component-inspector.mmd)

```mermaid
flowchart TD
    S1["Select a component on the canvas or in the explorer"]
    S2["Load its ID and the active revision"]
    S1 --> S2
    S2 -->|No edges| RS2["Still load all owned definitions"]
    S3["List contracts and Avro schemas by owner"]
    S2 --> S3
    S3 -->|None| RS3["Show draft attachment actions"]
    S4["Choose a definition when several exist"]
    S3 --> S4
    S4 -->|Only one| RS4["Open that definition immediately"]
    S5["Display typed fields, version and raw content"]
    S4 --> S5
    S5 -->|Avro only| RS5["Show schema without a placeholder contract"]
    S6["Inspect usage or export the original definition"]
    S5 --> S6
    S6 -->|Consumed| RS6["Follow the reference to its owner"]
    classDef c0 fill:#dbeafe,color:#142d46,stroke:#7890a8
    class S2,RS2,S3,RS3,RS4,S5,RS5,RS6 c0
    classDef c2 fill:#fef3c7,color:#142d46,stroke:#7890a8
    class S1,S4,S6 c2
```

## Flow edit to contract publication

[PNG](execution-workflow.png) · [Mermaid](execution-workflow.mmd)

```mermaid
flowchart TD
    S1["Open the baseline and create a draft"]
    S2["Edit the flow or attach a component definition"]
    S1 --> S2
    S2 -->|Optional| RS2["External agent proposes the same typed edits"]
    S3["Check permissions and expected versions"]
    S2 --> S3
    S3 -->|Conflict| RS3["Reload and reconcile the changes"]
    S4["Apply the batch and rebuild draft contracts"]
    S3 --> S4
    S5["Validate mappings and compute impact"]
    S4 --> S5
    S5 -->|Blocked| RS5["Fix the draft and return to step 2"]
    S6["Inspect the exact candidate and its differences"]
    S5 --> S6
    S6 -->|Reject| RS6["Close review and preserve the baseline"]
    S7["Approve the reviewed revision in the UI"]
    S6 --> S7
    S8["Check the frozen snapshot and versions"]
    S7 --> S8
    S8 -->|Stale| RS8["Require a new review"]
    S9["Publish architecture and contracts atomically"]
    S8 --> S9
    classDef c0 fill:#dbeafe,color:#142d46,stroke:#7890a8
    class S3,S4,S5,RS6,S8,RS8,S9 c0
    classDef c1 fill:#ede9fe,color:#142d46,stroke:#7890a8
    class RS2 c1
    classDef c2 fill:#fef3c7,color:#142d46,stroke:#7890a8
    class S1,S2,RS3,RS5,S6,S7 c2
```

## Delivery milestones

[PNG](mvp.png) · [Mermaid](mvp.mmd)

```mermaid
flowchart TD
    S1["Component inspector and attachment storage"]
    S2["Manual flow editor and field bindings"]
    S1 --> S2
    S3["Contract generation and impact analysis"]
    S2 --> S3
    S4["Versioned review and approval"]
    S3 --> S4
    S5["Verify standalone use with MCP disabled"]
    S4 --> S5
    S6["Add optional MCP access"]
    S5 --> S6
    S7["Compare manual and external edits"]
    S6 --> S7
    classDef c0 fill:#dbeafe,color:#142d46,stroke:#7890a8
    class S1,S2,S3,S4,S6 c0
    classDef c2 fill:#fef3c7,color:#142d46,stroke:#7890a8
    class S5,S7 c2
```

## Contract ownership and validation

[PNG](contract-validation.png) · [Mermaid](contract-validation.mmd)

```mermaid
flowchart TD
    S1["Resolve provider and consumer IDs"]
    S2["Trace required fields and mapped sources"]
    S1 --> S2
    S2 -->|Unresolved| RS2["Show source gap and prevent submission"]
    S3["Check each definition by ownership"]
    S2 --> S3
    S4["Generated contracts rebuild in the draft"]
    S3 --> S4
    S4 -->|Imported| RS4["Suggest a patch and preserve the original"]
    S5["Compare required and supplied field shapes"]
    S4 --> S5
    S5 -->|External| RS5["Report incompatibility without rewriting"]
    S6["Return field diagnostics and impact paths"]
    S5 --> S6
    classDef c0 fill:#dbeafe,color:#142d46,stroke:#7890a8
    class S1,S2,RS2,S3,S4,RS4,S5,RS5,S6 c0
```

## Trace a required output

[PNG](output-lineage.png) · [Mermaid](output-lineage.mmd)

```mermaid
flowchart TD
    S1["Select the owning operation and output field"]
    S2["Follow its binding to a declared source"]
    S1 --> S2
    S2 -->|Missing| RS2["Record unresolved provenance"]
    S3["Resolve call inputs and transform dependencies"]
    S2 --> S3
    S3 -->|Cycle| RS3["Stop and report the dependency path"]
    S4["Check availability across all reachable branches"]
    S3 --> S4
    S4 -->|Partial| RS4["Flag the unguarded branch"]
    S5["Check target types and presence constraints"]
    S4 --> S5
    S6["Return source paths and compatibility findings"]
    S5 --> S6
    classDef c0 fill:#dbeafe,color:#142d46,stroke:#7890a8
    class S1,S2,RS2,S3,RS3,S4,RS4,S5,S6 c0
```

## Revision review and approval

[PNG](solution-review.png) · [Mermaid](solution-review.mmd)

```mermaid
flowchart TD
    S1["Validate the draft and capture its digest"]
    S1 -->|Invalid| RS1["Keep the draft editable"]
    S2["Inspect the frozen preview"]
    S1 --> S2
    S2 -->|Edit| RS2["Supersede review and repeat step 1"]
    S3["Decide whether to publish"]
    S2 --> S3
    S3 -->|Reject| RS3["Close without a baseline change"]
    S4["Verify approval, revision and baseline"]
    S3 --> S4
    S4 -->|Stale| RS4["Require fresh review"]
    S5["Commit the exact reviewed snapshot"]
    S4 --> S5
    S5 -->|Failure| RS5["Roll back the entire transaction"]
    S6["Reload the approved component definitions"]
    S5 --> S6
    classDef c0 fill:#dbeafe,color:#142d46,stroke:#7890a8
    class S1,RS1,RS2,RS3,S4,RS4,S5,RS5,S6 c0
    classDef c2 fill:#fef3c7,color:#142d46,stroke:#7890a8
    class S2,S3 c2
```

## Optional external design client

[PNG](mcp.png) · [Mermaid](mcp.mmd)

```mermaid
flowchart TD
    S1["Enable local MCP and grant project access"]
    S1 -->|Disabled| RS1["Manual editor remains available"]
    S2["Read the baseline and component definitions"]
    S1 --> S2
    S3["Propose typed draft operations"]
    S2 --> S3
    S4["Verify access and current revision"]
    S3 --> S4
    S4 -->|Denied| RS4["Refuse the operation"]
    S5["Rebuild and return findings to the client"]
    S4 --> S5
    S5 -->|Errors| RS5["Correct the draft or return to the engineer"]
    S6["Submit a valid revision for review"]
    S5 --> S6
    S7["Inspect the draft and decide in the UI"]
    S6 --> S7
    classDef c0 fill:#dbeafe,color:#142d46,stroke:#7890a8
    class RS1,S4,RS4,S5 c0
    classDef c1 fill:#ede9fe,color:#142d46,stroke:#7890a8
    class S2,S3,RS5,S6 c1
    classDef c2 fill:#fef3c7,color:#142d46,stroke:#7890a8
    class S1,S7 c2
```
