# 03 — Next.js backend and review

**Owner** — application services and persistence. Keep transport parsing in handlers and put authorisation, revision checks and use cases in server-only modules. Use an existing transactional store if available. For a new local assignment, SQLite with versioned JSON snapshots is a reasonable starting choice.

## Storage and migrations

1. Create projects with a current version pointer and immutable snapshots keyed by project and version. Store the model, attachment contents, generated contracts and generation rules version together.
2. Create drafts with projectId, draftId, baseVersion, revision, status, candidate and findings. Persist submitted review snapshots separately with a digest of canonical candidate content. Include attachment bytes in the digest.
3. Record mutation receipts keyed by actor, project and requestId. Store the request hash and result. Log actor, channel, changed IDs, revision and outcome without tokens or schema contents.
4. Add uniqueness constraints for versions and receipts. Migrate an existing unowned definition only with an explicit owner mapping. Surface ambiguous definitions for manual resolution. Test restore before replacing local data.

## Suggested routes

All routes below are relative to `/api/projects/{projectId}`. Always scope nested IDs to the authorised project.

| Method and resource | Behaviour |
| --- | --- |
| GET snapshot | Read approved version or explicit draft revision with summary indexes |
| GET components/{id} | Return selected component, owned contracts, Avro summaries and consumed references for that revision |
| GET contracts/{id} or schemas/{id} | Return versioned definition, owner ID and linked IDs. Use a separate raw export response for exact source bytes. |
| POST drafts | Fork a specified baseline and return draftId and revision zero |
| POST drafts/{id}/operations | Accept requestId, expectedRevision, baseVersion and typed operations |
| GET drafts/{id}/preview | Return candidate, structural diff, impact and findings for the requested revision |
| POST drafts/{id}/submit | Revalidate and freeze an eligible snapshot. Return reviewId and digest. |
| POST reviews/{id}/approve or reject | Require authorised human web session. Match reviewId, baseVersion, revision and digest. |

## Mutation sequence

Authenticate and enforce project and action permissions. Apply body size and operation count limits. Validate input schemas. Replay an identical receipt on retry and refuse a reused key with different data. Load the current versions, apply edits to a copy and run the domain rebuild. Atomically compare and advance the draft revision with its findings and receipt. A stale write returns conflict and current version metadata without overwriting edits.

Malformed operations return a client error without saving. Structurally valid incomplete drafts return findings and remain editable. Reject submission on errors, required unresolved data or stale versions. Use explicit reason codes such as SOURCE_MISSING, OWNER_MISMATCH and REVISION_CONFLICT.

## Approval transaction

Read the frozen review and recheck permissions, status, current baseline and draft revision. Verify the stored digest and validation rules version. If any differ, require review again. Otherwise insert the exact candidate as the next immutable snapshot, advance the project pointer and close the review in one transaction. Never regenerate different content during commit. Roll back on failure.

A change after submission creates a new draft revision and supersedes the old review. Rejection closes the review without changing the baseline. For baseline drift, fork the latest version and reapply selected operations with explicit conflict resolution. A duplicate approval returns the original receipt or a closed-review conflict, never a second version.
