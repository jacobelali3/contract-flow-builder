"use client";

import type { Field, FieldType } from "@/lib/domain/model";

const types: FieldType[] = ["string", "integer", "number", "boolean", "object", "array"];

export function FieldEditor({ label, fields, onChange, disabled = false }: {
  label: string;
  fields: Field[];
  onChange: (fields: Field[]) => void;
  disabled?: boolean;
}) {
  const update = (id: string, changes: Partial<Field>) =>
    onChange(fields.map((field) => field.id === id ? { ...field, ...changes } : field));
  return <fieldset disabled={disabled} className="cv-field-editor">
    <legend>{label}</legend>
    {fields.length === 0 && <p>No fields declared.</p>}
    {fields.map((field, index) => <div className="cv-field-row" key={field.id}>
      <label>Name<input id={`cv-field-${field.id}`} aria-label={`${label} field ${index + 1} name`} value={field.name}
        onChange={(event) => update(field.id, { name: event.target.value })} /></label>
      <label>Type<select aria-label={`${label} field ${index + 1} type`} value={field.type}
        onChange={(event) => update(field.id, { type: event.target.value as FieldType })}>
        {types.map((type) => <option key={type}>{type}</option>)}
      </select></label>
      <label><input type="checkbox" aria-label={`${label} field ${index + 1} required`}
        checked={field.required} onChange={(event) => update(field.id, { required: event.target.checked })} />Required</label>
      <label><input type="checkbox" aria-label={`${label} field ${index + 1} nullable`}
        checked={field.nullable} onChange={(event) => update(field.id, { nullable: event.target.checked })} />Nullable</label>
      <button type="button" aria-label={`Remove ${label.toLowerCase()} field ${index + 1}`}
        onClick={() => onChange(fields.filter((item) => item.id !== field.id))}>Remove</button>
    </div>)}
    <button type="button" onClick={() => onChange([...fields, {
      id: crypto.randomUUID(), name: `field${fields.length + 1}`, type: "string", required: true, nullable: false,
    }])}>Add {label.toLowerCase()} field</button>
  </fieldset>;
}
