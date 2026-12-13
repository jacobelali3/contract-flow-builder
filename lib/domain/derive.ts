import { computeDiff, computeImpact } from "./impact";
import type {
  Contract, Diagnostic, Evidence, Field, Operation, Preview, ProjectSnapshot,
} from "./model";
import { canonicalStringify } from "./model";
import { analyzeFlows, byId, fieldAccepts, parseAvro } from "./validate";

export const GENERATION_RULES_VERSION = 1;

type JsonObject = Record<string, unknown>;
type Boundary = { operation: Operation; inputs: Field[]; outputs: Field[] };
type DefinitionCheck = { state: "match" } | { state: "mismatch" | "unknown"; reason: string; evidence?: Evidence };

function object(value: unknown): JsonObject | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as JsonObject : undefined;
}

function own(value: JsonObject | undefined, key: string): unknown {
  return value && Object.hasOwn(value, key) ? value[key] : undefined;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function route(operation: Operation): [string, NonNullable<Operation["method"]>] {
  return [operation.path ?? `/operations/${operation.id}`, operation.method ?? "post"];
}

function openApiField(field: Field) {
  return {
    type: field.nullable ? [field.type, "null"] : field.type,
    ...(field.type === "array" ? { items: {} } : {}),
    "x-field-id": field.id,
  };
}

function openApiObject(fields: Field[]) {
  return {
    type: "object",
    properties: Object.fromEntries(fields.map((field) => [field.name, openApiField(field)])),
    required: fields.filter((field) => field.required).map((field) => field.name),
  };
}

function generateOpenApi(contract: Contract, boundaries: Boundary[], diagnostics: Diagnostic[]): unknown {
  const paths: Record<string, JsonObject> = {};
  for (const { operation, inputs, outputs } of boundaries) {
    const [path, method] = route(operation);
    const issue = (code: string, message: string, hint: string, fieldId?: string) => diagnostics.push({
      code, severity: "error", message, hint, componentId: contract.componentId, entityId: contract.id,
      fieldPath: [contract.id, operation.id, ...fieldId ? [fieldId] : []],
      trace: [{ componentId: contract.componentId, contractId: contract.id, operationId: operation.id, fieldId }],
    });
    const pathItem = paths[path] ?? (paths[path] = {});
    if (pathItem[method]) {
      issue("OPENAPI_ROUTE_DUPLICATE", `More than one operation declares ${method.toUpperCase()} ${path}.`,
        "Give each operation a distinct method and path within this contract.");
      continue;
    }
    const pathNames = new Set([...path.matchAll(/\{([^{}]+)\}/g)].map((match) => match[1]));
    for (const name of pathNames) {
      const field = inputs.find((input) => input.name === name);
      if (!field || !field.required || field.nullable) {
        issue("OPENAPI_PATH_PARAMETER", `Path parameter ${name} must be a required, non-null input.`,
          "Declare a matching input or edit the route.", field?.id);
      }
    }
    const query = method === "get" || method === "head";
    const parameters = inputs.filter((field) => pathNames.has(field.name) || query).map((field) => {
      const pathParameter = pathNames.has(field.name);
      return {
        name: field.name, in: pathParameter ? "path" : "query", required: pathParameter || field.required,
        schema: openApiField(field),
      };
    });
    const body = query ? [] : inputs.filter((field) => !pathNames.has(field.name));
    pathItem[method] = {
      operationId: operation.id,
      summary: operation.name,
      ...(parameters.length ? { parameters } : {}),
      ...(body.length ? { requestBody: {
        required: body.some((field) => field.required),
        content: { "application/json": { schema: openApiObject(body) } },
      } } : {}),
      responses: { "200": {
        description: "Successful response",
        ...(outputs.length ? { content: { "application/json": { schema: openApiObject(outputs) } } } : {}),
      } },
    };
  }
  return { openapi: "3.1.0", info: { title: contract.name, version: contract.version }, paths };
}

const avroTypes = { string: "string", integer: "long", number: "double", boolean: "boolean" } as const;
const avroName = /^[A-Za-z_][A-Za-z0-9_]*$/;

function avroIdentifier(id: string) {
  return id.replace(/[^A-Za-z0-9]/g, (character) => `_${character.charCodeAt(0).toString(16)}_`);
}

function generateAvro(contract: Contract, boundaries: Boundary[], diagnostics: Diagnostic[]): unknown {
  const record = (name: string, fields: unknown[]) => ({ type: "record", name, fields });
  const fieldDefinition = (operation: Operation, field: Field) => {
    const type = own(avroTypes, field.type);
    if (!type || !avroName.test(field.name)) {
      diagnostics.push({
        code: "AVRO_FIELD_UNSUPPORTED", severity: "unresolved", blocking: true, componentId: contract.componentId,
        entityId: contract.id, fieldPath: [contract.id, operation.id, field.id],
        trace: [{ componentId: contract.componentId, contractId: contract.id, operationId: operation.id, fieldId: field.id }],
        message: `An Avro field cannot be generated from the declaration of ${field.name}.`,
        hint: "Use a scalar field with a valid Avro identifier or supply an explicit Avro definition.",
      });
      return [];
    }
    return [{
      name: field.name,
      type: field.nullable || !field.required ? ["null", type] : type,
      ...(!field.required ? { default: null } : {}),
      "x-field-id": field.id,
      "x-nullable": field.nullable,
    }];
  };
  return record(`Contract_${avroIdentifier(contract.id)}`, boundaries.map(({ operation, inputs, outputs }) => {
    const name = `Operation_${avroIdentifier(operation.id)}`;
    return {
      name, "x-operation-id": operation.id,
      type: record(name, [
        { name: "request", type: record(`${name}_Request`, inputs.flatMap((field) => fieldDefinition(operation, field))) },
        { name: "response", type: record(`${name}_Response`, outputs.flatMap((field) => fieldDefinition(operation, field))) },
      ]),
    };
  }));
}

function resolveReference(document: JsonObject, value: unknown): JsonObject | undefined {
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

type WireField = { type: Field["type"]; required: boolean; nullable: boolean };
type WireFields = Map<string, WireField | undefined>;

const primitiveTypes: readonly string[] = ["string", "boolean", "integer", "number", "object", "array"];

function jsonWireField(root: JsonObject, raw: unknown, required: boolean): WireField | undefined {
  const schema = resolveReference(root, raw);
  if (!schema || schema.anyOf || schema.oneOf || schema.allOf || schema.not) return undefined;
  const types = Array.isArray(schema.type) ? schema.type : [schema.type ?? (schema.properties ? "object" : undefined)];
  const nonNull = types.filter((type) => type !== "null");
  if (nonNull.length !== 1 || !primitiveTypes.includes(nonNull[0])) return undefined;
  return { type: nonNull[0], required, nullable: schema.nullable === true || types.includes("null") };
}

function bodyFields(root: JsonObject, wrapper: JsonObject, bodyRequired: boolean): WireFields | undefined {
  if (wrapper.content === undefined) return new Map();
  const content = object(wrapper.content);
  const media = object(own(content, "application/json") ?? Object.entries(content ?? {}).find(([key]) => key.endsWith("+json"))?.[1]);
  const schema = resolveReference(root, media?.schema);
  if (!schema || schema.anyOf || schema.oneOf || schema.allOf || schema.not ||
      (schema.type !== "object" && !(schema.type === undefined && schema.properties))) return undefined;
  return new Map(Object.entries(object(schema.properties) ?? {}).map(([name, field]) =>
    [name, jsonWireField(root, field, bodyRequired && array(schema.required).includes(name))]));
}

function checkWireFields(fields: Field[], wire: WireFields | undefined, direction: "request" | "response"): DefinitionCheck {
  if (!wire) return { state: "unknown", reason: `The ${direction} uses a schema shape this checker cannot resolve.` };
  if (direction === "request" && [...wire.values()].some((field) => field === undefined)) {
    return { state: "unknown", reason: "A supplied request field has an unresolved schema; its requirements cannot be established." };
  }
  for (const field of fields) {
    const specified = wire.get(field.name);
    const evidence = { fieldId: field.id };
    if (!wire.has(field.name)) {
      return { state: "mismatch", reason: `The supplied ${direction} does not declare ${field.name}.`, evidence };
    }
    if (!specified) return { state: "unknown", reason: `The type of ${field.name} cannot be determined.`, evidence };
    const compatible = direction === "request"
      ? fieldAccepts(specified.type, field.type) && (specified.nullable || !field.nullable) && (!specified.required || field.required)
      : fieldAccepts(field.type, specified.type) && (field.nullable || !specified.nullable) && (!field.required || specified.required);
    if (!compatible) {
      return { state: "mismatch", reason: `The type, presence, or nullability of ${field.name} conflicts with the supplied ${direction}.`, evidence };
    }
  }
  if (direction === "request") {
    const extra = [...wire].find(([name, value]) => value?.required && !fields.some((field) => field.name === name));
    if (extra) return { state: "mismatch", reason: `The supplied request requires undeclared input ${extra[0]}.` };
  }
  return { state: "match" };
}

function checkOpenApi(raw: unknown, boundaries: Boundary[]): DefinitionCheck {
  const root = object(raw);
  const paths = object(root?.paths);
  if (!root || typeof root.openapi !== "string" || !root.openapi.startsWith("3.") || !paths) {
    return { state: "unknown", reason: "The supplied definition is not a supported OpenAPI 3 document with paths." };
  }
  const operations = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];
  for (const { operation, inputs, outputs } of boundaries) {
    const [path, method] = route(operation);
    let item = resolveReference(root, own(paths, path));
    let supplied = resolveReference(root, own(item, method));
    if (!supplied && (!operation.method || !operation.path)) {
      for (const [candidatePath, value] of Object.entries(paths)) {
        if (operation.path && operation.path !== candidatePath) continue;
        const candidate = resolveReference(root, value);
        for (const candidateMethod of operation.method ? [operation.method] : operations) {
          const alternative = resolveReference(root, own(candidate, candidateMethod));
          if (alternative?.operationId === operation.id) {
            item = candidate;
            supplied = alternative;
            break;
          }
        }
        if (supplied) break;
      }
    }
    const evidence = { operationId: operation.id };
    if (!supplied) return { state: "mismatch", reason: `No supplied endpoint matches ${operation.name}.`, evidence };
    const request = resolveReference(root, supplied.requestBody);
    const requestFields = supplied.requestBody === undefined
      ? new Map() as WireFields
      : request && bodyFields(root, request, request.required === true);
    if (requestFields) {
      const parameters = new Map<string, { name: string; field: WireField | undefined }>();
      for (const rawParam of [...array(item?.parameters), ...array(supplied.parameters)]) {
        const param = resolveReference(root, rawParam);
        if (!param || typeof param.name !== "string" || typeof param.in !== "string") {
          return { state: "unknown", reason: "A supplied parameter could not be resolved.", evidence };
        }
        parameters.set(`${param.in}:${param.name}`, {
          name: param.name, field: jsonWireField(root, param.schema, param.in === "path" || param.required === true),
        });
      }
      for (const { name, field } of parameters.values()) {
        if (requestFields.has(name)) {
          return { state: "unknown", reason: `There is more than one request location for ${name}.`, evidence };
        }
        requestFields.set(name, field);
      }
    }
    const requestCheck = checkWireFields(inputs, requestFields, "request");
    if (requestCheck.state !== "match") return { ...requestCheck, evidence: { ...evidence, ...requestCheck.evidence } };
    const successful = Object.entries(object(supplied.responses) ?? {}).filter(([status]) => /^2(?:[0-9]{2}|XX)$/.test(status));
    if (!successful.length) return { state: "unknown", reason: "A successful response is unspecified.", evidence };
    for (const [, rawResponse] of successful) {
      const response = resolveReference(root, rawResponse);
      const checked = checkWireFields(outputs, response && bodyFields(root, response, true), "response");
      if (checked.state !== "match") return { ...checked, evidence: { ...evidence, ...checked.evidence } };
    }
  }
  return { state: "match" };
}

const fromAvro: Record<string, Field["type"]> = {
  string: "string", int: "integer", long: "integer", float: "number", double: "number",
  boolean: "boolean", record: "object", map: "object", array: "array",
};

function avroWireFields(raw: unknown): WireFields | undefined {
  const record = object(raw);
  if (record?.type !== "record") return undefined;
  const fields: WireFields = new Map();
  for (const candidate of array(record.fields)) {
    const field = object(candidate);
    if (typeof field?.name !== "string") return undefined;
    const variants = Array.isArray(field.type) ? field.type : [field.type];
    const values = variants.filter((type) => type !== "null" && object(type)?.type !== "null");
    const variant = object(values[0]);
    const code = variant?.type ?? values[0];
    const type = typeof code === "string" && !variant?.logicalType ? own(fromAvro, code) as Field["type"] | undefined : undefined;
    const nullable = typeof field["x-nullable"] === "boolean" ? field["x-nullable"] : variants.length > values.length;
    fields.set(field.name, values.length === 1 && type ? { type, nullable, required: !Object.hasOwn(field, "default") } : undefined);
  }
  return fields;
}

function avroNamedField(record: unknown, name: string, attribute = "name"): unknown {
  return array(object(record)?.fields).map(object).find((field) => own(field, attribute) === name)?.type;
}

function checkAvro(
  raw: unknown, boundaries: Boundary[], roleSchemas: Map<string, unknown>,
): DefinitionCheck {
  for (const { operation, inputs, outputs } of boundaries) {
    const envelope = avroNamedField(raw, operation.id, "x-operation-id");
    const evidence = { operationId: operation.id };
    const single = boundaries.length === 1;
    const request = avroNamedField(envelope, "request") ?? (single ? roleSchemas.get("request") ?? (outputs.length ? undefined : raw) : undefined);
    const response = avroNamedField(envelope, "response") ?? (single ? roleSchemas.get("response") ?? (inputs.length ? undefined : raw) : undefined);
    for (const [direction, fields, definition] of [["request", inputs, request], ["response", outputs, response]] as const) {
      if (!fields.length && definition === undefined) continue;
      const checked = checkWireFields(fields, avroWireFields(definition), direction);
      if (checked.state !== "match") return { ...checked, evidence: { ...evidence, ...checked.evidence } };
    }
  }
  return { state: "match" };
}

function definitionCheck(
  contract: Contract, boundaries: Boundary[], roleSchemas: Map<string, unknown>,
): DefinitionCheck {
  if (contract.format === "avro") {
    if (contract.definition === undefined) {
      return roleSchemas.size ? checkAvro(undefined, boundaries, roleSchemas)
        : { state: "unknown", reason: "No Avro definition is supplied." };
    }
    const result = parseAvro(contract.definition);
    return result.ok ? checkAvro(result.value, boundaries, roleSchemas)
      : { state: "unknown", reason: result.message };
  }
  if (contract.definition === undefined) return { state: "unknown", reason: "No OpenAPI definition is supplied." };
  let raw: unknown;
  try {
    raw = JSON.parse(contract.definition);
  } catch {
    return { state: "unknown", reason: "The supplied OpenAPI definition must be JSON for structural checks." };
  }
  return checkOpenApi(raw, boundaries);
}

export function rebuild(snapshot: ProjectSnapshot, baseline: ProjectSnapshot = snapshot): Preview {
  const candidate = structuredClone(snapshot);
  const diagnostics: Diagnostic[] = [];
  const suggestions: Preview["suggestions"] = [];
  const analyses = analyzeFlows(snapshot, diagnostics);
  const operations = new Map(snapshot.operations.map((operation) => [operation.id, operation]));
  const previousSchemas = new Map(baseline.schemas.map((schema) => [schema.id, schema]));
  const previousContracts = new Map(baseline.contracts.map((contract) => [contract.id, contract]));
  const linkedSchemas = new Map<string, Map<string, unknown>>();
  const contractEvidence = new Map<string, Evidence[]>();

  for (const schema of byId(candidate.schemas)) {
    const location = {
      componentId: schema.componentId, entityId: schema.id, fieldPath: [schema.id, "raw"],
      trace: [{ componentId: schema.componentId, schemaId: schema.id, contractId: schema.contractId }],
    };
    const avro = parseAvro(schema.raw);
    if (!avro.ok) {
      diagnostics.push({ ...location, code: "AVRO_INVALID", severity: "error", message: avro.message, hint: "Correct the schema text." });
      continue;
    }
    const name = object(avro.value)?.name;
    if (!schema.name && typeof name === "string" && name.length <= 400) schema.name = name;
    if (schema.contractId && schema.role) {
      let roles = linkedSchemas.get(schema.contractId);
      if (!roles) linkedSchemas.set(schema.contractId, roles = new Map());
      if (roles.has(schema.role)) {
        // Several schemas may legitimately share a role. Their per-operation association is unspecified.
        roles.set(schema.role, undefined);
      } else {
        roles.set(schema.role, avro.value);
      }
    }
    const previous = previousSchemas.get(schema.id);
    if (previous && previous.raw !== schema.raw) {
      diagnostics.push({
        ...location, code: "AVRO_COMPATIBILITY_UNKNOWN", severity: "warning",
        message: "Writer and reader compatibility has not been established for this Avro edit.",
        hint: "Check the declared writer and reader schemas before publishing.",
      });
    }
  }

  for (const contract of byId(candidate.contracts)) {
    const location = { componentId: contract.componentId, contractId: contract.id };
    const boundaries = [...contract.operationIds].sort().flatMap((id) => {
      const operation = operations.get(id);
      if (!operation) return [];
      const analysis = analyses.get(id);
      return [{
        operation,
        inputs: byId(operation.inputs),
        outputs: byId(operation.outputs).filter((field) => !analysis || analysis.outputs.has(field.id)),
      }];
    });

    const trace = boundaries.flatMap(({ operation, inputs, outputs }) => [
      { ...location, operationId: operation.id },
      ...inputs.map((field) => ({ ...location, operationId: operation.id, fieldId: field.id })),
      ...outputs.flatMap((field) => analyses.get(operation.id)?.evidence.get(field.id) ??
        [{ ...location, operationId: operation.id, fieldId: field.id }]),
    ]);
    contractEvidence.set(contract.id, trace.length ? trace : [location]);

    const generate = (findings: Diagnostic[]) => canonicalStringify(contract.format === "openapi"
      ? generateOpenApi(contract, boundaries, findings)
      : generateAvro(contract, boundaries, findings));
    if (contract.ownership === "generated") {
      contract.definition = generate(diagnostics);
      continue;
    }

    const previous = previousContracts.get(contract.id);
    if (contract.format === "avro" && previous?.definition !== undefined && previous.definition !== contract.definition) {
      diagnostics.push({
        code: "AVRO_COMPATIBILITY_UNKNOWN", severity: "warning", componentId: contract.componentId, entityId: contract.id,
        fieldPath: [contract.id, "definition"], trace: [location],
        message: "Writer and reader compatibility has not been established for this Avro contract edit.",
        hint: "Check the declared writer and reader schemas before publishing.",
      });
    }

    const check = definitionCheck(contract, boundaries, linkedSchemas.get(contract.id) ?? new Map());
    if (check.state === "match") continue;
    const supplied = contract.definition !== undefined || linkedSchemas.has(contract.id);
    if (!supplied && !boundaries.length) continue;
    const imported = contract.ownership === "imported";
    const findingTrace = [{ ...location, ...check.evidence }];
    if (imported && boundaries.length) {
      const suggestionDiagnostics: Diagnostic[] = [];
      const definition = generate(suggestionDiagnostics);
      if (!suggestionDiagnostics.length) suggestions.push({ contractId: contract.id, definition, evidence: trace });
    }
    diagnostics.push({
      code: check.state === "unknown" ? "CONTRACT_COMPATIBILITY_UNKNOWN"
        : imported ? "IMPORTED_CONTRACT_MISMATCH" : "EXTERNAL_CONTRACT_INCOMPATIBLE",
      severity: check.state === "unknown" ? "unresolved" : "error", blocking: true,
      message: `${contract.name}. ${check.reason}`,
      componentId: contract.componentId, entityId: contract.id,
      fieldPath: [contract.id, ...[check.evidence?.operationId, check.evidence?.fieldId].filter((id): id is string => !!id)],
      trace: findingTrace,
      hint: imported
        ? "Review the proposed definition and supply a revised import or change the flow."
        : "Use a compatible mapping or supply an updated verified provider definition.",
    });
  }

  const diff = computeDiff(baseline, candidate, contractEvidence);
  return {
    candidate,
    diagnostics,
    suggestions,
    diff,
    impacts: computeImpact(baseline, candidate, diff, diagnostics),
    eligible: diagnostics.every(({ severity, blocking }) => !(blocking ?? severity !== "warning")),
  };
}
