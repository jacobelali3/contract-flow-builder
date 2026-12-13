"use client";

import { useState, type FormEvent } from "react";
import { ArrowUpRight, Box, FileCode2, Plus, Workflow } from "lucide-react";
import { api } from "@/lib/client/api";
import type { AvroSchema, ComponentDetail, Contract, ContractFormat, ContractOwnership, Operation, ProjectSnapshot } from "@/lib/domain/model";
import type { SnapshotSelector } from "@/lib/server/types";
import { DefinitionView } from "./definition-view";
import type { Apply } from "./workspace";

type InspectorProps = {
  detail: ComponentDetail;
  snapshot: ProjectSnapshot;
  selector: SnapshotSelector;
  editable: boolean;
  busy: boolean;
  apply: Apply;
  revisionLabel: string;
  focusDefinition?: string;
  onDefinition: (owner: string, definition?: string) => void;
  onOperation: (id: string) => void;
};

function FieldList({ operation }: { operation: Operation }) {
  return <div className="cv-operation-fields">
    {([{ label: "Request", fields: operation.inputs }, { label: "Response", fields: operation.outputs }]).map(({ label, fields }) => <div key={label}>
      <strong>{label}</strong>
      {fields.length ? <ul>{fields.map((field) => <li key={field.id}>{field.name} <code>{field.type}</code>
        {" · "}{field.required ? "required" : "optional"}{field.nullable ? " · nullable" : ""}</li>)}</ul> : <p>No fields declared.</p>}
    </div>)}
  </div>;
}

function RenameComponent({ detail, apply, busy }: Pick<InspectorProps, "detail" | "apply" | "busy">) {
  const [name, setName] = useState(detail.component.name);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (name.trim() && await apply([{ type: "component.update", id: detail.component.id, changes: { name: name.trim() } }])) {
      setName(name.trim());
    }
  }
  return <form className="cv-form cv-inline" onSubmit={submit}>
    <label>Component name<input value={name} required maxLength={400} onChange={(event) => setName(event.target.value)} /></label>
    <div className="cv-actions">
      <button className="cv-button" disabled={busy || name.trim() === detail.component.name || !name.trim()}>Rename component</button>
      <button className="cv-button cv-danger" disabled={busy} type="button" onClick={() => {
        void apply([{ type: "component.remove", id: detail.component.id }]);
      }}>Remove component</button>
    </div>
  </form>;
}

function ContractForm({ owner, contract, apply, busy, select }: {
  owner: string; contract?: Contract; apply: Apply; busy: boolean; select: (id: string) => void;
}) {
  const [name, setName] = useState(contract?.name ?? "");
  const [version, setVersion] = useState(contract?.version ?? "1.0.0");
  const [format, setFormat] = useState<ContractFormat>(contract?.format ?? "openapi");
  const [ownership, setOwnership] = useState<ContractOwnership>(contract?.ownership ?? "generated");
  const [definition, setDefinition] = useState(contract?.definition ?? "");

  const [fileError, setFileError] = useState("");
  const extract = !contract && format === "openapi" && ownership !== "generated";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if ((!extract && (!name.trim() || !version.trim())) || fileError) return;
    const changes = { name: name.trim(), version: version.trim(), ...(ownership === "generated" ? {} : { definition }) };
    const id = contract?.id ?? crypto.randomUUID();
    const ok = await apply(contract ? [{ type: "contract.update", id, changes }]
      : extract ? [{ type: "contract.importOpenApi", id, componentId: owner, definition,
        ownership: ownership as "imported" | "external", ...(name.trim() ? { name: name.trim() } : {}),
      }] : [{ type: "contract.create", contract: { id, componentId: owner, ...changes, format, ownership, operationIds: [] } }]);
    if (!ok) return;
    if (!contract) {
      setName("");
      setDefinition("");
      select(id);
    }
  }

  return <form onSubmit={submit} className="cv-form cv-card">
    {!contract && format === "openapi" && <label>OpenAPI file (.yaml, .yml or .json)<input type="file"
      accept=".yaml,.yml,.json,application/json,application/yaml,text/yaml" disabled={busy}
      onChange={async (event) => {
        const file = event.target.files?.[0];
        if (!file) return;
        setFileError("");
        if (file.size > 1_000_000) { setFileError("Choose an OpenAPI file smaller than 1 MB."); return; }
        try {
          const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
          setDefinition(text);
          if (ownership === "generated") setOwnership("imported");
        } catch { setFileError("Could not read the file as UTF-8 text."); }
      }} /></label>}
    {fileError && <p role="alert" className="cv-invalid">{fileError}</p>}
    <label>Contract name<input value={name} required={!extract} placeholder={extract ? "Use document title" : undefined} maxLength={400} onChange={(event) => setName(event.target.value)} /></label>
    <div className="cv-form-grid">
      {!extract && <label>Contract version<input value={version} required maxLength={400} onChange={(event) => setVersion(event.target.value)} /></label>}
      {!contract && <label>Format<select value={format} onChange={(event) => setFormat(event.target.value as ContractFormat)}>
        <option value="openapi">OpenAPI</option><option value="avro">Avro</option>
      </select></label>}
      {!contract && <label>Ownership<select value={ownership} onChange={(event) => setOwnership(event.target.value as ContractOwnership)}>
        <option value="generated">Generated</option><option value="imported">Imported</option><option value="external">External</option>
      </select></label>}
    </div>
    {ownership !== "generated" && <label>Contract definition<textarea value={definition} rows={6} required spellCheck={false}
      onChange={(event) => { setDefinition(event.target.value); setFileError(""); }} /></label>}
    {extract && <p className="cv-muted">Import operations and top-level fields from OpenAPI 3.0/3.1 YAML or JSON. The document supplies the version and default name. Original source is preserved; nested schemas stay in the source. Unsupported boundaries are reported before anything is saved.</p>}
    <button className="cv-button" disabled={busy || Boolean(fileError) || (extract ? !definition.trim() : !name.trim() || !version.trim())}>{contract ? "Save contract" : "Add contract"}</button>
  </form>;
}

function SchemaForm({ owner, contracts, schema, apply, busy, select }: {
  owner: string; contracts: Contract[]; schema?: AvroSchema; apply: Apply; busy: boolean; select: (id: string) => void;
}) {
  const [name, setName] = useState(schema?.name ?? "");
  const [version, setVersion] = useState(schema?.version ?? "1.0.0");
  const [raw, setRaw] = useState(schema?.raw ?? "");
  const [contractId, setContractId] = useState(schema?.contractId ?? "");
  const [role, setRole] = useState<AvroSchema["role"]>(schema?.role);
  const [fileError, setFileError] = useState("");
  let jsonError = false;
  if (raw) {
    try { JSON.parse(raw); }
    catch { jsonError = true; }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = schema?.id ?? crypto.randomUUID();
    if (!raw || !version.trim()) return;
    const own = { raw, version: version.trim() };
    const ok = await apply(schema ? [{
      type: "schema.update", id, changes: { ...own, name: name.trim() || null, contractId: contractId || null, role: role ?? null },
    }] : [{
      type: "schema.create", schema: { ...own, id, componentId: owner, name: name.trim() || undefined, contractId: contractId || undefined, role },
    }]);
    if (!ok || schema) return;
    setName("");
    setRaw("");
    select(id);
  }

  return <form onSubmit={submit} className="cv-form cv-card">
    <label>Schema name<input value={name} maxLength={400} onChange={(event) => setName(event.target.value)} /></label>
    <div className="cv-form-grid">
      <label>Schema version<input value={version} maxLength={400} required onChange={(event) => setVersion(event.target.value)} /></label>
      <label>Linked contract<select value={contractId} onChange={(event) => setContractId(event.target.value)}>
        <option value="">Standalone schema</option>{contracts.map((contract) => <option value={contract.id} key={contract.id}>{contract.name}</option>)}
      </select></label>
      <label>Schema role<select value={role ?? ""} onChange={(event) => setRole(event.target.value as AvroSchema["role"] || undefined)}>
        <option value="">None</option><option>request</option><option>response</option><option>key</option><option>value</option>
      </select></label>
    </div>
    <label>Avro file<input type="file" accept=".avsc,application/json" onChange={async (event) => {
      const file = event.target.files?.[0];
      if (!file) return;
      try {
        setRaw(await file.text());
        setFileError("");
        if (!name) setName(file.name.replace(/\.avsc$/i, ""));
      } catch { setFileError("The file could not be read."); }
    }} /></label>
    <label>Avro source<textarea rows={6} spellCheck={false} value={raw} required onChange={(event) => setRaw(event.target.value)} /></label>
    {jsonError && <p role="alert" className="cv-invalid">Invalid JSON. Correct the source before review.</p>}
    {fileError && <p role="alert" className="cv-invalid">{fileError}</p>}
    <button className="cv-button" disabled={busy || !version.trim() || !raw}>{schema ? "Save Avro schema" : "Attach Avro schema"}</button>
  </form>;
}

const methods: NonNullable<Operation["method"]>[] = ["get", "post", "put", "patch", "delete", "options", "head", "trace"];

function AddOperation({ owner, contract, apply, busy }: { owner: string; contract?: Contract; apply: Apply; busy: boolean }) {
  const [name, setName] = useState("");
  const [method, setMethod] = useState<Operation["method"]>("post");
  const [path, setPath] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) return;
    const id = crypto.randomUUID();
    const edits: Parameters<Apply>[0] = [{
      type: "operation.create",
      operation: { id, componentId: owner, name: name.trim(), method, path: path.trim() || undefined, inputs: [], outputs: [] },
    }];
    if (contract) edits.push({ type: "contract.update", id: contract.id, changes: { operationIds: [...contract.operationIds, id] } });
    if (await apply(edits)) {
      setName("");
      setPath("");
    }
  }

  return <form className="cv-form cv-card" onSubmit={submit}>
    <label>Operation name<input value={name} required maxLength={400} onChange={(event) => setName(event.target.value)} /></label>
    <div className="cv-form-grid">
      <label>HTTP method<select value={method ?? ""} onChange={(event) => setMethod((event.target.value || undefined) as Operation["method"])}>
        <option value="">None</option>{methods.map((value) => <option value={value} key={value}>{value.toUpperCase()}</option>)}
      </select></label>
      <label>HTTP path<input value={path} placeholder="/example" onChange={(event) => setPath(event.target.value)} /></label>
    </div>
    <button className="cv-button" disabled={busy || !name.trim()}><Plus size={15} /> Add operation</button>
  </form>;
}

export function ComponentInspector({ detail, snapshot, selector, editable, busy, apply, revisionLabel,
  focusDefinition, onDefinition, onOperation }: InspectorProps) {
  const { component, contracts, schemas, operations, consumed } = detail;
  const defaultContract = contracts.length === 1 ? contracts[0] : undefined;
  const focusedSchema = schemas.find((schema) => schema.id === focusDefinition);
  const selectedContract = contracts.find((contract) => contract.id === focusDefinition)
    ?? (focusedSchema ? contracts.find((contract) => contract.id === focusedSchema.contractId) : defaultContract);
  const visibleSchemas = selectedContract ? schemas.filter((schema) => !schema.contractId || schema.contractId === selectedContract.id) : schemas;
  const shownSchema = focusedSchema ?? (visibleSchemas.length === 1 ? visibleSchemas[0] : undefined);
  const exposedOperations = selectedContract ? operations.filter((item) => selectedContract.operationIds.includes(item.id)) : [];
  const unexposedOperations = selectedContract ? operations.filter((item) => !selectedContract.operationIds.includes(item.id)) : [];
  const select = (id: string) => onDefinition(component.id, id);

  return <div className="cv-inspector-content">
    <div className="cv-owner-title"><Box size={22} /><div><h3>{component.name}</h3><p>{revisionLabel}</p></div></div>
    <div className="cv-chips"><span>Contracts {contracts.length}</span><span>Avro schemas {schemas.length}</span></div>
    {editable && <RenameComponent key={component.id} detail={detail} apply={apply} busy={busy} />}
    {(component.responsibilities?.length || component.constraints?.length) ? <section className="cv-card">
      {component.responsibilities?.map((item) => <p key={item}>{item}</p>)}
      {component.constraints?.map((item) => <p key={item}>Constraint · {item}</p>)}
    </section> : null}

    <section className="cv-inspector-section" aria-label="Owned">
      <h3>Owned</h3>
      {!contracts.length && !schemas.length && <p className="cv-empty-line">No contract or Avro schema attached</p>}
      {contracts.length > 0 && <ul className="cv-definition-list">{contracts.map((contract) => <li key={contract.id}>
        <button type="button" className={selectedContract?.id === contract.id ? "cv-active" : ""} aria-pressed={selectedContract?.id === contract.id}
          onClick={() => select(contract.id)}><FileCode2 size={16} /><span>{contract.name}<small>{contract.format === "openapi" ? "OpenAPI" : "Avro"} · {contract.version} · {contract.ownership}</small></span></button>
      </li>)}</ul>}
      {selectedContract && <>
        <DefinitionView definition={selectedContract} kind="contract" rawUrl={api.rawUrl(snapshot.projectId, "contracts", selectedContract.id, selector)} />
        {exposedOperations.map((operation) => <div key={operation.id} className="cv-card">
          <h4>{operation.method?.toUpperCase()} {operation.path ?? operation.name}</h4><FieldList operation={operation} />
          <div className="cv-actions">
            <button className="cv-button" type="button" onClick={() => onOperation(operation.id)}><Workflow size={15} /> Open {operation.name} flow</button>
            {editable && <button className="cv-button" type="button" disabled={busy} onClick={() => {
              void apply([{ type: "contract.update", id: selectedContract.id,
                changes: { operationIds: selectedContract.operationIds.filter((id) => id !== operation.id) } }]);
            }}>Unlink operation</button>}
          </div>
        </div>)}
        {editable && <details><summary>Edit contract</summary>
          <ContractForm key={selectedContract.id} contract={selectedContract} owner={component.id} apply={apply} busy={busy} select={select} />
          <button className="cv-button cv-danger" type="button" disabled={busy} onClick={() => {
            void apply([{ type: "contract.remove", id: selectedContract.id }]);
          }}>Remove contract</button>
        </details>}
        {editable && unexposedOperations.length > 0 && <form className="cv-form cv-inline" onSubmit={(event) => {
          event.preventDefault();
          const id = new FormData(event.currentTarget).get("operation");
          if (typeof id === "string" && id) void apply([{ type: "contract.update", id: selectedContract.id,
            changes: { operationIds: [...selectedContract.operationIds, id] } }]);
        }}>
          <label>Existing operation<select name="operation">{unexposedOperations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <button className="cv-button" disabled={busy}>Expose operation</button>
        </form>}
      </>}
      {visibleSchemas.length > 0 && <ul className="cv-definition-list" aria-label="Avro schemas">{visibleSchemas.map((schema) => <li key={schema.id}>
        <button type="button" className={shownSchema?.id === schema.id ? "cv-active" : ""} aria-pressed={shownSchema?.id === schema.id}
          onClick={() => select(schema.id)}><FileCode2 size={16} /><span>{schema.name ?? "Avro schema"}<small>
            {schema.contractId ? "Linked" : "Standalone"} · {schema.version}{schema.role ? ` · ${schema.role}` : ""}</small></span></button>
      </li>)}</ul>}
      {shownSchema && <>
        <DefinitionView definition={shownSchema} kind="schema" rawUrl={api.rawUrl(snapshot.projectId, "schemas", shownSchema.id, selector)} />
        {editable && <details><summary>Edit Avro schema</summary>
          <SchemaForm key={shownSchema.id} owner={component.id} contracts={contracts} schema={shownSchema} apply={apply} busy={busy} select={select} />
          <button className="cv-button cv-danger" type="button" disabled={busy} onClick={() => {
            void apply([{ type: "schema.remove", id: shownSchema.id }]);
          }}>Remove Avro schema</button>
        </details>}
      </>}
      {editable && <div className="cv-inspector-actions">
        <details><summary>Define contract</summary><ContractForm owner={component.id} apply={apply} busy={busy} select={select} /></details>
        <details><summary>Attach an Avro schema</summary><SchemaForm owner={component.id} contracts={contracts} apply={apply} busy={busy} select={select} /></details>
      </div>}
    </section>

    <section className="cv-inspector-section" aria-label="Operations">
      <h3>Operations</h3>
      {operations.length === 0 && <p className="cv-muted">No operations declared.</p>}
      {operations.map((operation) => <button type="button" className="cv-definition-link" key={operation.id} onClick={() => onOperation(operation.id)}>
        <Workflow size={16} />{operation.name}<ArrowUpRight size={14} />
      </button>)}
      {editable && <details><summary>{selectedContract ? `Add operation to ${selectedContract.name}` : "Define operation"}</summary>
        <AddOperation key={selectedContract?.id ?? component.id} owner={component.id} contract={selectedContract} apply={apply} busy={busy} />
      </details>}
    </section>

    <section className="cv-inspector-section" aria-label="Consumed">
      <h3>Consumed</h3>
      {consumed.length === 0 && <p className="cv-muted">No consumed definitions.</p>}
      {consumed.map((item) => <button type="button" className="cv-definition-link" key={"reference" in item ? item.reference.id : `${item.call.nodeId}:${item.contract.id}`}
        onClick={() => onDefinition(item.component.id, item.contract?.id ?? item.schema?.id)}>
        <ArrowUpRight size={15} />{item.component.name} · {item.contract?.name ?? item.schema?.name ?? item.field?.name ?? item.operation?.name ?? "Schema"}
      </button>)}
    </section>
  </div>;
}
