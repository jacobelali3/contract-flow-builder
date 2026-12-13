"use client";

import type { AvroSchema, Contract } from "@/lib/domain/model";

function AvroFields({ raw }: { raw: string }) {
  let parsed: { name?: string; namespace?: string; fields?: { name?: string; type?: unknown; default?: unknown }[] };
  try { parsed = JSON.parse(raw); } catch { return <p role="alert">Invalid JSON. Correct the source before review.</p>; }
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.fields)) return null;
  if (parsed.fields.some((field) => !field || typeof field !== "object")) return <p role="alert">Avro fields must be objects.</p>;
  return <div>
    <p>{parsed.namespace ? `${parsed.namespace}.` : ""}{parsed.name}</p>
    <table><thead><tr><th>Field</th><th>Type / union</th><th>Default</th></tr></thead>
      <tbody>{parsed.fields.map((field, index) => <tr key={index}>
        <td>{String(field.name ?? "")}</td><td><code>{JSON.stringify(field.type)}</code></td>
        <td>{Object.hasOwn(field, "default") ? <code>{JSON.stringify(field.default)}</code> : "No default"}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

export function DefinitionView({ definition, kind, rawUrl }: {
  definition: Contract | AvroSchema;
  kind: "contract" | "schema";
  rawUrl: string;
}) {
  const raw = "raw" in definition ? definition.raw : definition.definition;
  const isAvro = kind === "schema" || ("format" in definition && definition.format === "avro");
  return <section className="cv-definition" aria-label={`Definition ${definition.name ?? definition.id}`}>
    <h3>{definition.name ?? definition.id}</h3>
    <p>Version {definition.version} · {isAvro ? "Avro" : "OpenAPI"}
      {"ownership" in definition ? ` · ${definition.ownership}` : " · attached schema"}
      {"role" in definition && definition.role ? ` · ${definition.role}` : ""}</p>
    <p className="cv-owner">Owner: <code>{definition.componentId}</code></p>
    {raw !== undefined ? <>
      {isAvro && <AvroFields raw={raw} />}
      <a href={rawUrl} download>Download original definition</a>
      <details open><summary>Raw definition</summary><pre tabIndex={0}>{raw}</pre></details>
    </> : <p>No definition has been generated yet.</p>}
  </section>;
}
