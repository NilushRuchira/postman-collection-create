import { parse } from 'yaml';
import type { ApiModel, AuthKind, Body, Endpoint, Param } from '../model.js';
import { humanize, isRecord, pathValue, toText } from '../shared.js';
import { exampleForSchema, isFile, type Json } from './schema.js';

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
const FALLBACK_URL = 'http://localhost:3000';

/**
 * Reads an OpenAPI 3.x or Swagger 2.0 document, written as JSON or YAML.
 * Throws when the text is not such a document.
 */
export function readOpenApi(text: string): ApiModel {
  const document: unknown = text.trimStart().startsWith('{') ? JSON.parse(text) : parse(text);
  if (!isRecord(document) || !(/^3\./.test(String(document.openapi)) || String(document.swagger) === '2.0')) {
    throw new Error('Not an OpenAPI 3.x or Swagger 2.0 document');
  }
  return new Reader(document).read();
}

class Reader {
  private readonly warnings = new Set<string>();

  constructor(private readonly document: Json) {}

  read(): ApiModel {
    const info = this.resolve(this.document.info);
    const endpoints: Endpoint[] = [];
    for (const [path, value] of Object.entries(this.resolve(this.document.paths))) {
      if (!path.startsWith('/')) continue;
      const pathItem = this.resolve(value);
      for (const method of METHODS) {
        if (isRecord(pathItem[method])) endpoints.push(this.endpoint(path, method, pathItem, pathItem[method]));
      }
    }
    const baseUrl = this.baseUrl();
    return {
      ...(typeof info.title === 'string' && info.title ? { title: info.title } : {}),
      baseUrl,
      endpoints,
      warnings: [...this.warnings],
    };
  }

  /** Follows `$ref`s within the document. Anything unusable becomes an empty object. */
  private readonly resolve = (value: unknown): Json => {
    let current = value;
    for (let hops = 0; isRecord(current) && typeof current.$ref === 'string'; hops++) {
      const { $ref: ref } = current;
      if (!ref.startsWith('#/') || hops > 50) {
        this.warnings.add(`Reference ${ref} cannot be followed; only references inside the file are supported`);
        return {};
      }
      let target: unknown = this.document;
      for (const part of ref.slice(2).split('/')) {
        const key = safeDecode(part).replaceAll('~1', '/').replaceAll('~0', '~');
        target =
          (isRecord(target) || Array.isArray(target)) && Object.hasOwn(target, key)
            ? (target as Json)[key]
            : undefined;
      }
      if (target === undefined) this.warnings.add(`Reference ${ref} was not found in the file`);
      current = target;
    }
    return isRecord(current) ? current : {};
  };

  private baseUrl(): string {
    const { servers, host, schemes, basePath } = this.document;
    let url = '';
    if (this.document.swagger) {
      const scheme = Array.isArray(schemes) ? (schemes.includes('https') ? 'https' : schemes[0]) : 'http';
      const path = typeof basePath === 'string' ? basePath : '';
      url = typeof host === 'string' ? `${scheme}://${host}${path}` : path;
    } else if (Array.isArray(servers) && isRecord(servers[0]) && typeof servers[0].url === 'string') {
      const variables = this.resolve(servers[0].variables);
      url = servers[0].url.replace(/\{([^}]+)\}/g, (match, name: string) =>
        String(this.resolve(variables[name]).default ?? match),
      );
    }
    if (!/^https?:\/\//.test(url)) {
      url = FALLBACK_URL + (url && !url.startsWith('/') ? '/' : '') + url;
      this.warnings.add(`The document names no server address; baseUrl is set to ${url.replace(/\/+$/, '')}`);
    }
    return url.replace(/\/+$/, '');
  }

  private endpoint(path: string, method: string, pathItem: Json, operation: Json): Endpoint {
    const label = `${method.toUpperCase()} ${path}`;
    const parameters = this.parameters(pathItem, operation);
    const located = (place: string) => parameters.filter((parameter) => parameter.in === place);

    const pathValues = new Map(
      located('path').map((p) => [String(p.name), pathValue(String(p.name), toText(this.parameterValue(p)))]),
    );
    const pathParams: Param[] = [];
    const segments = path.split('/').map((segment) => {
      const whole = /^\{([^{}]+)\}$/.exec(segment)?.[1];
      const valueOf = (name: string) => pathValues.get(name) ?? pathValue(name, 'string');
      if (!whole) {
        // Postman only supports variables that fill a whole segment.
        return segment.replace(/\{([^{}]+)\}/g, (_, name: string) => valueOf(name));
      }
      pathParams.push({ name: whole, value: valueOf(whole), optional: false });
      return `:${whole}`;
    });

    const { body, contentType } = this.body(operation, parameters, label);
    const { auth, apiKey, cookie } = this.auth(operation, label);
    const cookies = located('cookie')
      .filter((p) => p.required === true)
      .map((p) => `${p.name}=${toText(this.parameterValue(p))}`);
    if (cookie) cookies.push(cookie);

    const headers = located('header')
      .filter((p) => !['accept', 'content-type', 'authorization'].includes(String(p.name).toLowerCase()))
      .map((p) => ({ name: String(p.name), value: toText(this.parameterValue(p)), optional: p.required !== true }));
    if (contentType) headers.push({ name: 'Content-Type', value: contentType, optional: false });
    if (cookies.length > 0) headers.push({ name: 'Cookie', value: cookies.join('; '), optional: false });

    const { tags, summary, description, operationId } = operation;
    const tag = Array.isArray(tags) && typeof tags[0] === 'string' ? tags[0] : undefined;
    const firstSegment = path.split('/').find((segment) => segment && !segment.startsWith('{'));
    // NestJS writes operation ids such as UsersController_findOne.
    const operationName = typeof operationId === 'string' ? humanize(operationId.replace(/^.*Controller_/, '')) : '';
    return {
      name: (typeof summary === 'string' && summary) || operationName || label,
      ...(typeof description === 'string' && description ? { description } : {}),
      folder: tag || humanize(firstSegment ?? '') || 'Default',
      method: method.toUpperCase(),
      path: segments.join('/'),
      pathParams,
      query: located('query').flatMap((parameter) => this.queryParams(parameter)),
      headers,
      ...(body ? { body } : {}),
      auth,
      ...(apiKey ? { apiKey } : {}),
    };
  }

  /** Parameters of an operation; they replace path-level ones with the same name and place. */
  private parameters(pathItem: Json, operation: Json): Json[] {
    const merged = new Map<string, Json>();
    for (const list of [pathItem.parameters, operation.parameters]) {
      for (const entry of Array.isArray(list) ? list : []) {
        const parameter = this.resolve(entry);
        if (typeof parameter.name === 'string') merged.set(`${parameter.in} ${parameter.name}`, parameter);
      }
    }
    return [...merged.values()];
  }

  /** Swagger 2.0 puts the schema on the parameter itself. */
  private parameterSchema(parameter: Json): unknown {
    if (parameter.schema) return parameter.schema;
    const [media] = Object.values(this.resolve(parameter.content));
    return media ? this.resolve(media).schema : parameter;
  }

  private parameterValue(parameter: Json): unknown {
    const stated = this.statedExample(parameter);
    return stated !== undefined
      ? stated
      : exampleForSchema(this.parameterSchema(parameter), this.resolve, String(parameter.name));
  }

  /** `example`, or the first entry of `examples`, of a parameter or media type. */
  private statedExample(holder: Json): unknown {
    if (holder.example !== undefined) return holder.example;
    if (!isRecord(holder.examples)) return undefined;
    const [first] = Object.values(holder.examples);
    return first === undefined ? undefined : this.resolve(first).value;
  }

  private queryParams(parameter: Json): Param[] {
    const name = String(parameter.name);
    const optional = parameter.required !== true;
    const value = this.parameterValue(parameter);
    const explode = this.document.swagger ? parameter.collectionFormat === 'multi' : parameter.explode !== false;
    if (Array.isArray(value) && explode && !parameter.content) {
      return value.map((entry) => ({ name, value: toText(entry), optional }));
    }
    if (isRecord(value) && explode && !parameter.content) {
      return Object.entries(value).map(([key, entry]) => ({
        name: parameter.style === 'deepObject' ? `${name}[${key}]` : key,
        value: toText(entry),
        optional,
      }));
    }
    return [{ name, value: toText(value), optional }];
  }

  private body(operation: Json, parameters: Json[], label: string): { body?: Body; contentType?: string } {
    if (this.document.swagger) return this.swaggerBody(operation, parameters);

    const content = this.resolve(this.resolve(operation.requestBody).content);
    const types = Object.keys(content);
    if (types.length === 0) return {};
    const isJson = (type: string) => /^application\/([\w.-]+\+)?json\b/i.test(type);
    const type =
      types.find((t) => /^application\/json\b/i.test(t)) ??
      types.find(isJson) ??
      types.find((t) => t.startsWith('multipart/form-data')) ??
      types.find((t) => t.startsWith('application/x-www-form-urlencoded')) ??
      types.find((t) => t === '*/*');
    if (!type) {
      this.warnings.add(`${label}: body type ${types.join(', ')} is not supported, so the body is empty`);
      return {};
    }
    const media = this.resolve(content[type]);
    const example = this.statedExample(media) ?? exampleForSchema(media.schema, this.resolve);
    if (isJson(type) || type === '*/*') {
      const custom = isJson(type) && !/^application\/json\b/i.test(type);
      return { body: { kind: 'json', example }, ...(custom ? { contentType: type } : {}) };
    }
    const values = isRecord(example) ? example : {};
    if (!type.startsWith('multipart')) return { body: { kind: 'urlencoded', fields: toFields(values) } };
    const files = this.fileProperties(media.schema);
    const fields = Object.fromEntries(Object.entries(values).filter(([name]) => !files.includes(name)));
    return { body: { kind: 'form', files, fields: toFields(fields) } };
  }

  private fileProperties(value: unknown, depth = 0): string[] {
    const schema = this.resolve(value);
    const own = Object.entries(this.resolve(schema.properties))
      .filter(([, property]) => isFile(property, this.resolve))
      .map(([name]) => name);
    const parts = Array.isArray(schema.allOf) && depth < 10 ? schema.allOf : [];
    return [...new Set([...own, ...parts.flatMap((part) => this.fileProperties(part, depth + 1))])];
  }

  private swaggerBody(operation: Json, parameters: Json[]): { body?: Body } {
    const whole = parameters.find((parameter) => parameter.in === 'body');
    if (whole) return { body: { kind: 'json', example: exampleForSchema(whole.schema, this.resolve) } };
    const form = parameters.filter((parameter) => parameter.in === 'formData');
    if (form.length === 0) return {};
    const files = form.filter((p) => p.type === 'file').map((p) => String(p.name));
    const fields = form
      .filter((p) => p.type !== 'file')
      .map((p) => ({ name: String(p.name), value: toText(this.parameterValue(p)) }));
    const consumes = operation.consumes ?? this.document.consumes;
    const multipart = files.length > 0 || (Array.isArray(consumes) && consumes.includes('multipart/form-data'));
    return { body: multipart ? { kind: 'form', files, fields } : { kind: 'urlencoded', fields } };
  }

  private auth(
    operation: Json,
    label: string,
  ): { auth: AuthKind; apiKey?: Endpoint['apiKey']; cookie?: string } {
    const security = operation.security ?? this.document.security;
    const alternatives = Array.isArray(security) ? security.filter(isRecord) : [];
    // An empty alternative only says that signing in is optional.
    const names = Object.keys(alternatives.find((entry) => Object.keys(entry).length > 0) ?? {});
    const [name] = names;
    if (!name) return { auth: 'none' };
    if (names.length > 1) {
      this.warnings.add(`${label}: needs ${names.join(' and ')} together; only ${name} is set up`);
    }
    const schemes = this.document.swagger
      ? this.document.securityDefinitions
      : this.resolve(this.document.components).securitySchemes;
    const scheme = this.resolve(this.resolve(schemes)[name]);
    const httpScheme = String(scheme.scheme).toLowerCase();

    if (scheme.type === 'basic' || (scheme.type === 'http' && httpScheme === 'basic')) return { auth: 'basic' };
    if (scheme.type === 'oauth2' || scheme.type === 'openIdConnect' || (scheme.type === 'http' && httpScheme === 'bearer')) {
      return { auth: 'bearer' };
    }
    if (scheme.type === 'apiKey' && typeof scheme.name === 'string') {
      if (scheme.in === 'cookie') return { auth: 'none', cookie: `${scheme.name}={{apiKey}}` };
      return { auth: 'apikey', apiKey: { name: scheme.name, in: scheme.in === 'query' ? 'query' : 'header' } };
    }
    this.warnings.add(`Security scheme ${name} is not supported, so it adds no auth to requests`);
    return { auth: 'none' };
  }
}

function toFields(values: Json): { name: string; value: string }[] {
  return Object.entries(values).map(([name, value]) => ({ name, value: toText(value) }));
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
