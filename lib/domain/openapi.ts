import { parseDocument } from "yaml";
import { contractSchema, operationSchema, type Contract, type Field, type Operation } from "./model";

type JsonObject = Record<string, unknown>;
function object(value: unknown): JsonObject | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as JsonObject : undefined;
}
function own(value: JsonObject | undefined, key: string): unknown {
  return value && Object.hasOwn(value, key) ? value[key] : undefined;
}
function array(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }

export class OpenApiImportError extends Error {}

/** Parse data only. Never fetch external references or execute YAML tags. */
export function parseOpenApi(source: string): JsonObject {
  if (source.length > 1_000_000) throw new OpenApiImportError("OpenAPI documents must be at most 1 MB.");
  try {
    const document = parseDocument(source, { version: "1.2", uniqueKeys: true, prettyErrors: false });
    const issue = document.errors[0] ?? document.warnings[0];
    if (issue) throw new Error(issue.message);
    const parsed: unknown = document.toJS({ maxAliasCount: 50 });
    if (JSON.stringify(parsed)?.length > 2_000_000) throw new Error("Expanded document is too large.");
    const root = object(parsed);
    if (!root || typeof root.openapi !== "string" || !/^3\.(0|1)\.\d+$/.test(root.openapi) || !object(root.paths)) {
      throw new Error("Expected an OpenAPI 3.0 or 3.1 document with a paths object.");
    }
    return root;
  } catch (error) {
    throw new OpenApiImportError(`Cannot import OpenAPI: ${error instanceof Error ? error.message : "Invalid YAML or JSON."}`);
  }
}

export function resolveReference(document: JsonObject, value: unknown): JsonObject | undefined {
  let schema = object(value);
  const seen = new Set<string>();
  while (schema && typeof schema.$ref === "string") {
    const pointer = schema.$ref;
    if (!pointer.startsWith("#/") || seen.has(pointer)) return undefined;
    seen.add(pointer);
    let target: unknown = document;
    try {
      for (const key of decodeURIComponent(pointer.slice(2)).split("/")) {
        target = own(object(target), key.replaceAll("~1", "/").replaceAll("~0", "~"));
      }
    } catch {
      return undefined;
    }
    schema = object(target);
  }
  return schema;
}

export type WireField = { type: Field["type"]; required: boolean; nullable: boolean };
export type WireFields = Map<string, WireField | undefined>;

const primitiveTypes: readonly string[] = ["string", "boolean", "integer", "number", "object", "array"];

function jsonWireField(root: JsonObject, raw: unknown, required: boolean): WireField | undefined {
  const schema = resolveReference(root, raw);
  if (!schema || schema.anyOf || schema.oneOf || schema.allOf || schema.not) return undefined;
  const types = Array.isArray(schema.type) ? schema.type : [schema.type ?? (schema.properties ? "object" : undefined)];
  const nonNull = types.filter((type) => type !== "null");
  if (nonNull.length !== 1 || !primitiveTypes.includes(nonNull[0])) return undefined;
  return { type: nonNull[0], required, nullable: schema.nullable === true || types.includes("null") };
}

function bodyFields(root: JsonObject, wrapper: JsonObject, bodyRequired: boolean, direction: "request" | "response"): WireFields | undefined {
  if (wrapper.content === undefined) return new Map();
  const content = object(wrapper.content);
  const media = object(own(content, "application/json") ?? Object.entries(content ?? {}).find(([key]) => key.endsWith("+json"))?.[1]);
  const schema = resolveReference(root, media?.schema);
  if (!schema || schema.anyOf || schema.oneOf || schema.allOf || schema.not ||
      (schema.type !== "object" && !(schema.type === undefined && schema.properties))) return undefined;
  return new Map(Object.entries(object(schema.properties) ?? {}).filter(([, field]) => {
    const resolved = resolveReference(root, field);
    return direction === "request" ? resolved?.readOnly !== true : resolved?.writeOnly !== true;
  }).map(([name, field]) =>
    [name, jsonWireField(root, field, bodyRequired && array(schema.required).includes(name))]));
}


/** The importer and compatibility checker use the same boundary projection. */
export function readOpenApiOperation(root: JsonObject, item: JsonObject, supplied: JsonObject): {
  inputs: WireFields | undefined; responses: (WireFields | undefined)[]; problem?: string;
} {
  const unknown = (problem: string) => ({ inputs: undefined, responses: [], problem });
  const request = resolveReference(root, supplied.requestBody);
  const inputs = supplied.requestBody === undefined ? new Map() as WireFields
    : request && bodyFields(root, request, request.required === true, "request");
  if (!inputs) return unknown("The request body must use a resolvable JSON object schema.");
  const parameters = new Map<string, { name: string; field: WireField | undefined }>();
  for (const container of [item, supplied]) {
    if (container.parameters !== undefined && !Array.isArray(container.parameters)) return unknown("Parameters must be an array.");
    for (const raw of array(container.parameters)) {
      const param = resolveReference(root, raw);
      if (!param || typeof param.name !== "string" || !["path", "query", "header", "cookie"].includes(String(param.in))) {
        return unknown("A supplied parameter could not be resolved.");
      }
      parameters.set(`${param.in}:${param.name}`, {
        name: param.name, field: jsonWireField(root, param.schema, param.in === "path" || param.required === true),
      });
    }
  }
  for (const { name, field } of parameters.values()) {
    if (inputs.has(name)) return unknown(`There is more than one request location for ${name}; disambiguate the field names.`);
    inputs.set(name, field);
  }
  const successful = Object.entries(object(supplied.responses) ?? {}).filter(([status]) => /^2(?:[0-9]{2}|XX)$/.test(status));
  if (!successful.length) return unknown("A successful response is unspecified.");
  const responses = successful.map(([, raw]) => {
    const response = resolveReference(root, raw);
    return response && bodyFields(root, response, true, "response");
  });
  return { inputs, responses };
}

export type OpenApiImport = {
  id: string; componentId: string; definition: string; name?: string; ownership: "imported" | "external";
};

/** IDs are namespaced by the import ID, independent of OpenAPI operationId uniqueness. */
export function importOpenApi(input: OpenApiImport): { contract: Contract; operations: Operation[] } {
  const root = parseOpenApi(input.definition);
  const info = object(root.info);
  if (typeof info?.title !== "string" || typeof info.version !== "string") {
    throw new OpenApiImportError("OpenAPI info.title and info.version must be strings.");
  }
  const operations: Operation[] = [];
  const methods = ["get", "put", "post", "delete", "options", "head", "patch", "trace"] as const;
  const fields = (wire: WireFields | undefined, prefix: string, location: string): Field[] => {
    if (!wire) throw new OpenApiImportError(`${location}: unsupported schema. Use JSON object bodies and local references.`);
    return [...wire].sort(([a], [b]) => a.localeCompare(b)).map(([name, field], index) => {
      if (!field) throw new OpenApiImportError(`${location}.${name}: unresolved or unsupported field schema (for example a remote reference or composition).`);
      return { id: `${prefix}:${index}`, name, ...field };
    });
  };
  for (const [path, raw] of Object.entries(root.paths as JsonObject).sort(([a], [b]) => a.localeCompare(b))) {
    if (path.startsWith("x-")) continue;
    if (!path.startsWith("/")) throw new OpenApiImportError(`Invalid OpenAPI path: ${path}`);
    const item = resolveReference(root, raw);
    if (!item) throw new OpenApiImportError(`${path}: unresolved path reference.`);
    for (const method of methods) {
      if (!Object.hasOwn(item, method)) continue;
      const location = `${method.toUpperCase()} ${path}`;
      const supplied = resolveReference(root, item[method]);
      if (!supplied) throw new OpenApiImportError(`${location}: invalid operation.`);
      const boundary = readOpenApiOperation(root, item, supplied);
      if (boundary.problem) throw new OpenApiImportError(`${location}: ${boundary.problem}`);
      const id = `${input.id}:op:${operations.length}`;
      const inputs = fields(boundary.inputs, `${id}:in`, `${location} request`);
      const responses = boundary.responses.map((response) => fields(response, `${id}:out`, `${location} response`));
      if (responses.some((response) => JSON.stringify(response) !== JSON.stringify(responses[0]))) {
        throw new OpenApiImportError(`${location}: multiple success responses have different fields. This cannot be represented by one operation boundary.`);
      }
      for (const [, name] of path.matchAll(/\{([^{}]+)\}/g)) {
        if (!inputs.some((field) => field.name === name && field.required && !field.nullable)) {
          throw new OpenApiImportError(`${location}: path parameter ${name} must be declared, required and non-null.`);
        }
      }
      const name = typeof supplied.summary === "string" && supplied.summary.trim() ? supplied.summary
        : typeof supplied.operationId === "string" && supplied.operationId.trim() ? supplied.operationId : location;
      const operation = operationSchema.safeParse({ id, componentId: input.componentId, name, method, path, inputs, outputs: responses[0] });
      if (!operation.success) throw new OpenApiImportError(`${location}: ${operation.error.issues[0].message}`);
      operations.push(operation.data);
      if (operations.length > 499) throw new OpenApiImportError("Import at most 499 operations per contract.");
    }
  }
  const contract = contractSchema.safeParse({
    id: input.id, componentId: input.componentId, name: input.name ?? info.title, version: info.version,
    format: "openapi", ownership: input.ownership, definition: input.definition, operationIds: operations.map(({ id }) => id),
  });
  if (!contract.success) throw new OpenApiImportError(contract.error.issues[0].message);
  return { contract: contract.data, operations };
}
