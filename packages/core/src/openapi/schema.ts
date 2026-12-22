import { fitLength, isRecord, SAMPLE_DATE, SAMPLE_UUID, sampleString } from '../shared.js';

const MAX_DEPTH = 6;

export type Json = Record<string, unknown>;
export type Resolve = (value: unknown) => Json;

/** Example value for a JSON schema as used by OpenAPI 3.x and Swagger 2.0. */
export function exampleForSchema(value: unknown, resolve: Resolve, name = '', stack: Json[] = []): unknown {
  const schema = resolve(value);
  if (schema.example !== undefined) return schema.example;
  if (Array.isArray(schema.examples) && schema.examples.length > 0) return schema.examples[0];
  if (schema.default !== undefined) return schema.default;
  if (schema.const !== undefined) return schema.const;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];

  const repeated = stack.includes(schema) || stack.length >= MAX_DEPTH;
  const next = (child: unknown, childName = name) =>
    exampleForSchema(child, resolve, childName, [...stack, schema]);

  const type = typeOf(schema);
  if (type === 'array') {
    // An array of something already being built would never end.
    if (repeated || !schema.items || stack.includes(resolve(schema.items))) return [];
    return [next(schema.items)];
  }
  if (repeated) return {};

  if (Array.isArray(schema.allOf)) {
    const parts = schema.allOf.map((part) => next(part));
    const own = isRecord(schema.properties) ? [propertiesOf(schema, next)] : [];
    const objects = [...parts, ...own].filter(isRecord);
    return objects.length > 0 ? Object.assign({}, ...objects) : parts[0];
  }
  for (const choices of [schema.oneOf, schema.anyOf]) {
    if (!Array.isArray(choices)) continue;
    const choice = choices.find((option) => typeOf(resolve(option)) !== 'null') ?? choices[0];
    const chosen = next(choice);
    return isRecord(chosen) && isRecord(schema.properties)
      ? { ...propertiesOf(schema, next), ...chosen }
      : chosen;
  }

  switch (type) {
    case 'object':
      return propertiesOf(schema, next);
    case 'string':
      return stringExample(schema, name);
    case 'integer':
    case 'number':
      return numberExample(schema, type === 'integer');
    case 'boolean':
      return true;
    default:
      return null;
  }
}

/** Whether the schema describes an uploaded file, or a list of them. */
export function isFile(value: unknown, resolve: Resolve): boolean {
  const schema = resolve(value);
  if (typeOf(schema) === 'array') return isFile(schema.items, resolve);
  return (
    schema.type === 'file' ||
    schema.format === 'binary' ||
    (typeof schema.contentMediaType === 'string' && schema.contentEncoding === undefined)
  );
}

function typeOf(schema: Json): unknown {
  const type = Array.isArray(schema.type)
    ? (schema.type.find((entry) => entry !== 'null') ?? 'null')
    : schema.type;
  if (type !== undefined) return type;
  if (schema.properties || schema.additionalProperties) return 'object';
  return schema.items ? 'array' : undefined;
}

function propertiesOf(schema: Json, next: (child: unknown, name: string) => unknown): Json {
  const properties = isRecord(schema.properties) ? schema.properties : {};
  return Object.fromEntries(
    Object.entries(properties)
      .filter(([, property]) => !(isRecord(property) && property.readOnly === true))
      .map(([name, property]) => [name, next(property, name)]),
  );
}

function stringExample(schema: Json, name: string): string {
  switch (schema.format) {
    case 'date-time':
      return SAMPLE_DATE;
    case 'date':
      return SAMPLE_DATE.slice(0, 10);
    case 'time':
      return '00:00:00Z';
    case 'uuid':
      return SAMPLE_UUID;
    case 'email':
      return 'user@example.com';
    case 'uri':
    case 'url':
      return 'https://example.com';
    case 'ipv4':
      return '192.0.2.1';
    case 'password':
      return fitLength(sampleString('password'), schema.minLength, schema.maxLength);
    default:
      return fitLength(sampleString(name), schema.minLength, schema.maxLength);
  }
}

function numberExample(schema: Json, integer: boolean): number {
  const step = integer ? 1 : 0.1;
  // OpenAPI 3.0 uses a boolean exclusiveMinimum next to minimum, 3.1 a number on its own.
  const limit = (edge: unknown, exclusive: unknown, offset: number) => {
    if (typeof exclusive === 'number') return exclusive + offset;
    if (typeof edge !== 'number') return undefined;
    return exclusive === true ? edge + offset : edge;
  };
  const min = limit(schema.minimum, schema.exclusiveMinimum, step) ?? -Infinity;
  const max = limit(schema.maximum, schema.exclusiveMaximum, -step) ?? Infinity;
  return Math.min(Math.max(1, min), max);
}
