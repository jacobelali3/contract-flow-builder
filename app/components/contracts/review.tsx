"use client";

import { Activity, ArrowUpRight, Check, GitCompareArrows, History } from "lucide-react";
import type { Evidence, Preview, SemanticDiff } from "@/lib/domain/model";
import type { DraftPreview, ReviewView } from "@/lib/server/types";

const groups: { key: keyof SemanticDiff; label: string; one: keyof Evidence }[] = [
  { key: "components", label: "Components", one: "componentId" },
  { key: "operations", label: "Operations", one: "operationId" },
  { key: "flows", label: "Execution flows", one: "flowId" },
  { key: "contracts", label: "Contracts", one: "contractId" },
  { key: "schemas", label: "Avro schemas", one: "schemaId" },
  { key: "references", label: "References", one: "description" },
];

function EvidenceLinks({ evidence, onFollow }: { evidence: Evidence[]; onFollow: (evidence: Evidence) => void }) {
  return <ul className="cv-evidence">{evidence.map((item, index) => <li key={index}>
    <button type="button" className="cv-definition-link" onClick={() => onFollow(item)}
      disabled={!item.componentId && !item.operationId && !item.contractId && !item.schemaId && !item.flowId}>
      <ArrowUpRight size={14} />{item.description ?? (item.fieldId ? `Field ${item.fieldId}` : item.nodeId ? `Node ${item.nodeId}` : "Inspect source")}
    </button>
  </li>)}</ul>;
}

function describe(value: object | undefined) {
  if (!value) return "";
  if ("name" in value && typeof value.name === "string") return value.name;
  if ("id" in value && typeof value.id === "string") return value.id;
  return "";
}

function beforeAfter(value: object | undefined) {
  if (!value) return "—";
  const { definition, raw, ...other } = value as { definition?: string; raw?: string };
  return definition ?? raw ?? JSON.stringify(other, null, 2);
}

function PreviewDetails({ preview, onFollow }: { preview: Preview; onFollow: (evidence: Evidence) => void }) {
  const changesCount = groups.reduce((sum, { key }) => sum + preview.diff[key].length, 0);
  const blocked = preview.diagnostics.filter((item) => item.blocking ?? item.severity === "error").length;
  return <div className="cv-findings-body">
    <div className="cv-chips">
      <span>{changesCount} model changes</span><span>{preview.diagnostics.length} diagnostics</span>
      <span>{new Set(preview.impacts.map((impact) => impact.operationId)).size} affected callers</span><span className={preview.eligible ? "cv-good" : "cv-invalid"}>
        {preview.eligible ? "Eligible for review" : "Review blocked"}
      </span>
    </div>
    <section className="cv-card" aria-label="Diagnostics">
      <h3>Diagnostics {blocked > 0 && <span className="cv-invalid">· {blocked} blocking</span>}</h3>
      {preview.diagnostics.length === 0 && <p className="cv-muted">No diagnostics.</p>}
      {preview.diagnostics.map((item, index) => <article key={index} className="cv-finding">
        <h4><span className={item.severity !== "warning" ? "cv-invalid" : "cv-warning"}>{item.severity}</span> <code>{item.code}</code></h4>
        <p>{item.message}</p>
        {item.fieldPath && <p><code>{item.fieldPath.join(" → ")}</code></p>}
        {item.hint && <p>{item.hint}</p>}
        <EvidenceLinks evidence={item.trace ?? (item.componentId ? [{ componentId: item.componentId }] : [])} onFollow={onFollow} />
      </article>)}
    </section>
    <section className="cv-card" aria-label="Affected callers">
      <h3>Affected callers</h3>
      {preview.impacts.length === 0 && <p className="cv-muted">No affected callers.</p>}
      {preview.impacts.map((item, index) => <article key={index} className="cv-finding">
        <h4>{item.kind} · {preview.candidate.components.find((component) => component.id === item.componentId)?.name ?? item.componentId}</h4>
        <p>{item.message}</p><EvidenceLinks evidence={item.path} onFollow={onFollow} />
      </article>)}
    </section>
    <section className="cv-card" aria-label="Model and contract differences">
      <h3>Model and contract differences</h3>
      {!changesCount && <p className="cv-muted">No semantic changes.</p>}
      {groups.filter(({ key }) => preview.diff[key].length).map(({ key, label, one }) => <div className="cv-diff-group" key={key}>
        <h4>{label}</h4>
        {preview.diff[key].map((item) => <details key={item.id}>
          <summary><span className={`cv-change-${item.kind}`}>{item.kind}</span> {describe(item.after ?? item.before) || item.id}</summary>
          <div className="cv-diff-panes"><div><h4>Before</h4><pre tabIndex={0}>{beforeAfter(item.before)}</pre></div>
            <div><h4>After</h4><pre tabIndex={0}>{beforeAfter(item.after)}</pre></div></div>
          <EvidenceLinks evidence={item.evidence ?? (item.after && one !== "description" ? [{ [one]: item.id }] : [])} onFollow={onFollow} />
        </details>)}
      </div>)}
    </section>
    {preview.suggestions.length > 0 && <section className="cv-card" aria-label="Imported contract suggestions">
      <h3>Imported contract suggestions</h3>
      {preview.suggestions.map((item) => <details key={item.contractId}>
        <summary>{preview.candidate.contracts.find((contract) => contract.id === item.contractId)?.name ?? item.contractId}</summary>
        <pre tabIndex={0}>{item.definition}</pre>
        <EvidenceLinks evidence={item.evidence ?? [{ contractId: item.contractId }]} onFollow={onFollow} />
      </details>)}
    </section>}
  </div>;
}

export function Findings({ preview, onFollow, revisionLabel }: { preview: Preview; onFollow: (evidence: Evidence) => void; revisionLabel: string }) {
  return <section className="cv-findings">
    <div className="cv-panel-header"><Activity size={17} /><h2>Changes</h2><span className="cv-revision">{revisionLabel}</span></div>
    <PreviewDetails preview={preview} onFollow={onFollow} />
  </section>;
}

export function ReviewPanel({ draft, review, canEdit, busy, submit, decide, onFollow }: {
  draft: DraftPreview | null; review?: ReviewView; canEdit: boolean; busy: boolean;
  submit: () => Promise<boolean>; decide: (action: "approve" | "reject") => Promise<boolean>; onFollow: (evidence: Evidence) => void;
}) {
  const frozen = review && (draft ? draft.review?.reviewId === review.reviewId && draft.revision === review.revision : review.status === "approved")
    ? review : undefined;
  return <section className="cv-findings">
    <div className="cv-panel-header"><History size={17} /><h2>Review</h2>
      {frozen && <span className="cv-revision">Revision {frozen.revision} · {frozen.status}</span>}</div>
    <div className="cv-review-bar">
      {frozen?.status === "pending" ? <>
        <div><h3>Review draft revision {frozen.revision}</h3><p>Approved base v{frozen.baseVersion} · Digest <code>{frozen.digest}</code></p></div>
        <div className="cv-actions">
          <button type="button" className="cv-button" disabled={busy} onClick={() => { void decide("reject"); }}>Reject review</button>
          <button type="button" className="cv-button cv-primary" disabled={busy} onClick={() => { void decide("approve"); }}><Check size={16} /> Approve and publish</button>
        </div>
      </> : <>
        <div><h3>{frozen?.status === "approved" ? `Published v${frozen.publishedVersion}` : "Submit for review"}</h3>
          <p>{frozen?.status === "rejected" ? "Review rejected. You can update the draft and submit another review."
            : draft ? `Draft revision ${draft.revision} from approved v${draft.draft.baseVersion}` : "Open a draft to submit a review."}</p></div>
        {draft && <button type="button" className="cv-button cv-primary" disabled={!canEdit || !draft.preview.eligible || draft.review?.status === "pending"}
          onClick={() => { void submit(); }}><GitCompareArrows size={16} /> Submit for review</button>}
      </>}
    </div>
    {(frozen?.preview ?? draft?.preview) && <PreviewDetails preview={(frozen?.preview ?? draft?.preview)!} onFollow={onFollow} />}
  </section>;
}
