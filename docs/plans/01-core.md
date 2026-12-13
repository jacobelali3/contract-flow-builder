# 01 — Shared model and contract generation

**Owner** — domain and schema maintainer. Proposed modules are `lib/domain/model`, `operations`, `derive`, `validate` and `impact`. Keep this layer pure so tests need no server or model.

## Model invariants

| Entity | Key fields and rules |
| --- | --- |
| ProjectSnapshot | projectId, version, components, operations, flows, contracts, schemas and references. IDs are unique within a project. |
| Component | id, name, responsibilities, constraints. Query attachments by componentId. Renaming or moving preserves identity. |
| Contract | id, componentId, name, version, ownership, format, operationIds, definition. One owner. An operation exposed by a contract belongs to that same component. |
| AvroSchema | id, componentId, version, original .avsc text, parsed name when available, optional contractId and role such as request, response, key or value. A linked contract must have the same owner. |
| Operation | id, componentId, declared input and output fields, optional flowId. Each field has a stable ID, name, type, required flag and nullability. |
| Flow | operationId, nodes, control edges and data bindings. Calls reference provider operation IDs. Bindings identify source and destination ports by ID. |
| Dependency | consumer operation and provider contract, schema or field ID. References never transfer ownership or copy definitions. |

Allow zero or many attachments per component. Derive owner indexes from one canonical collection. A shared schema retains one owner and explicit consumer references. Keep each revision self-contained. Reject cross-project links and accidental reparenting. Block deletion of referenced definitions until callers are remapped or removed in the same batch.

## Edit protocol

Define a discriminated union for component, contract, schema, operation, node, edge and binding edits. Provide create, update and remove variants with explicit field allowlists. Require stable client-generated IDs or return a consistent ID map. Distinguish a semantic rename from removal plus creation. Keep presentation coordinates separate.

Reject malformed batches atomically. A well-formed but incomplete flow can remain a draft. Return diagnostic code, severity, owner component, entity and field path, evidence trail and correction hint. Use error for contradictory declarations, unresolved for missing evidence and warning for an advisory. Required unresolved evidence blocks submission.

## Rebuild steps

1. Build indexes for owners, operations, field producers and reverse consumers. Verify references. Ignore layout changes. Sort by stable IDs to avoid diff noise.
2. For each operation, seed available values from declared inputs. Traverse control edges in topological order. Report unsupported cycles with the path. Do not treat a reciprocal component dependency alone as a flow cycle.
3. At a call, resolve each required argument through a binding. Compare source values to accepted target values. A nullable source cannot feed a non-null target without a declared guard. A possibly absent value cannot satisfy a required target without a fallback.
4. Introduce only declared response fields into scope. For transforms, apply a typed allowlist with explicit input and output signatures. Unsupported transforms remain unresolved. Never evaluate uploaded code.
5. At a merge, a required field must be present and compatible on every reachable branch. For unknown predicates, consider both paths. Track possible and guaranteed values separately.
6. Derive request and response definitions from boundaries and mapped sources. Collect demands from all callers before changing a shared operation. Preserve explicit public fields even if no current caller uses them. A new demand without a source yields a diagnostic, never a fabricated field.
7. Regenerate owned generated contracts in the draft. Compare imported definitions and produce reviewable suggestions. Leave external definitions untouched. Keep IDs and component ownership stable across regeneration.
8. Diff by stable ID and structural content. Traverse reverse references with a visited set. Label a proven type or presence violation separately from a potential downstream impact. Emit the path from change to affected caller.

## Avro boundary

Preserve the raw schema for display and export. Validate JSON syntax and parse using an Avro-aware library before admitting a definition as valid. Keep invalid text in the editor with a parse error. Do not silently translate an Avro union into a single primitive. Imported schemas are never overwritten by flow generation.

For compatibility, check the declared writer against each reader using [Apache Avro schema resolution](https://avro.apache.org/docs/1.12.0/specification/#schema-resolution). Backward checks use the new reader and old writer. Forward checks reverse them. Unsupported named references or logical types produce an explicit unknown result. First release requires viewing and preserving Avro. Advanced compatibility can follow behind a capability flag.

## Completion checks

Identical snapshots yield identical semantic outputs. Moving a node has no contract effect. Two callers with different needs retain both mappings. A missing required branch, unsupported transformation and broken reference each produce a distinct diagnostic. Removing the final consumer never deletes a contract automatically.
