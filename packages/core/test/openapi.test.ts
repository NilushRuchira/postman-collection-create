import { describe, expect, it } from 'vitest';
import { buildCollection, buildEnvironment, readOpenApi } from '../src/index.js';

type Doc = Record<string, unknown>;
const read = (doc: Doc) => readOpenApi(JSON.stringify({ openapi: '3.0.3', info: { title: 'T' }, ...doc }));
const operation = (op: Doc, doc: Doc = {}) => read({ paths: { '/a': { post: op } }, ...doc }).endpoints[0]!;
const json = (schema: Doc) => ({ requestBody: { content: { 'application/json': { schema } } } });
const example = (schema: Doc, doc: Doc = {}) => {
  const { body } = operation(json(schema), doc);
  return body?.kind === 'json' ? body.example : undefined;
};

describe('document', () => {
  it('reads YAML and rejects other files', () => {
    const model = readOpenApi('openapi: 3.1.0\ninfo: { title: Demo }\nservers: [{ url: "https://x.test/v1/" }]\npaths:\n  /a: { get: {} }');
    expect(model).toMatchObject({ title: 'Demo', baseUrl: 'https://x.test/v1', warnings: [] });
    expect(model.endpoints[0]).toMatchObject({ name: 'GET /a', folder: 'A' });
    expect(() => readOpenApi('{"name":"x"}')).toThrow('Not an OpenAPI');
    expect(() => readOpenApi('just text')).toThrow('Not an OpenAPI');
  });

  it('fills server variables and falls back for relative servers', () => {
    expect(read({ servers: [{ url: 'https://{env}.x.test', variables: { env: { default: 'dev' } } }] }).baseUrl).toBe('https://dev.x.test');
    const relative = read({ servers: [{ url: '/api' }] });
    expect(relative.baseUrl).toBe('http://localhost:3000/api');
    expect(relative.warnings).toHaveLength(1);
  });

  it('names requests and folders', () => {
    expect(operation({ operationId: 'UsersController_findOne', tags: ['users'] })).toMatchObject({ name: 'Find One', folder: 'users' });
    expect(operation({ operationId: 'x', summary: 'Make it' }).name).toBe('Make it');
  });

  it('warns about references it cannot follow', () => {
    const { warnings } = read({ paths: { '/a': { get: { parameters: [{ $ref: 'other.yaml#/x' }, { $ref: '#/nope' }] } } } });
    expect(warnings.join()).toMatch(/other\.yaml.*#\/nope/);
  });
});

describe('parameters', () => {
  it('reads every location and lets operations override the path level', () => {
    const [endpoint] = read({
      paths: {
        '/u/{userId}/f/{name}.json': {
          parameters: [{ name: 'q', in: 'query', schema: { type: 'string' } }, { $ref: '#/components/parameters/User' }],
          get: {
            parameters: [
              { name: 'q', in: 'query', required: true, example: 'hi' },
              { name: 'ids', in: 'query', schema: { type: 'array', items: { type: 'integer' }, example: [1, 2] } },
              { name: 'f', in: 'query', style: 'deepObject', schema: { type: 'object', properties: { a: { type: 'integer' } } } },
              { name: 'x-tenant', in: 'header', required: true, schema: { type: 'string' } },
              { name: 'Authorization', in: 'header' },
              { name: 'sid', in: 'cookie', required: true, example: 's1' },
            ],
          },
        },
      },
      components: { parameters: { User: { name: 'userId', in: 'path', required: true, schema: { type: 'string' } } } },
    }).endpoints;
    expect(endpoint).toMatchObject({
      path: '/u/:userId/f/string.json',
      pathParams: [{ name: 'userId', value: '1' }],
      query: [
        { name: 'q', value: 'hi', optional: false },
        { name: 'ids', value: '1', optional: true },
        { name: 'ids', value: '2', optional: true },
        { name: 'f[a]', value: '1', optional: true },
      ],
      headers: [
        { name: 'x-tenant', value: 'string', optional: false },
        { name: 'Cookie', value: 'sid=s1', optional: false },
      ],
    });
  });
});

describe('bodies', () => {
  it('builds examples from constraints and formats', () => {
    expect(
      example({
        properties: {
          id: { type: 'integer', readOnly: true }, age: { type: 'integer', minimum: 18 }, debt: { type: 'integer', maximum: 0 },
          above: { type: 'integer', exclusiveMinimum: 5 }, code: { type: 'string', minLength: 2, maxLength: 2 },
          role: { enum: ['admin'] }, at: { type: 'string', format: 'date-time' }, email: { type: ['string', 'null'] },
          tags: { type: 'array', items: { type: 'string' } }, ok: { type: 'boolean' }, given: { type: 'string', example: 'x' },
        },
      }),
    ).toEqual({
      age: 18, debt: 0, above: 6, code: 'st', role: 'admin', at: '2026-01-01T00:00:00.000Z', email: 'user@example.com',
      tags: ['string'], ok: true, given: 'x',
    });
  });

  it('handles composition and recursive schemas', () => {
    const components = {
      schemas: {
        Node: { type: 'object', properties: { name: { type: 'string' }, children: { type: 'array', items: { $ref: '#/components/schemas/Node' } } } },
        Base: { type: 'object', properties: { a: { type: 'integer' } } },
      },
    };
    expect(example({ $ref: '#/components/schemas/Node' }, { components })).toEqual({ name: 'string', children: [] });
    expect(
      example({ allOf: [{ $ref: '#/components/schemas/Base' }], properties: { b: { oneOf: [{ type: 'null' }, { type: 'boolean' }] } } }, { components }),
    ).toEqual({ a: 1, b: true });
  });

  it('separates files from fields, and supports urlencoded and custom JSON types', () => {
    const content = (type: string, schema: Doc) => operation({ requestBody: { content: { [type]: { schema } } } });
    const file = { type: 'string', format: 'binary' };
    expect(content('multipart/form-data', { properties: { doc: file, more: { type: 'array', items: file }, t: { type: 'string' } } }).body).toEqual({
      kind: 'form', files: ['doc', 'more'], fields: [{ name: 't', value: 'string' }],
    });
    const form = content('application/x-www-form-urlencoded', { properties: { n: { type: 'integer' } } });
    expect(form.body).toEqual({ kind: 'urlencoded', fields: [{ name: 'n', value: '1' }] });
    expect(content('application/merge-patch+json', { type: 'object' }).headers).toEqual([
      { name: 'Content-Type', value: 'application/merge-patch+json', optional: false },
    ]);
    expect(read({ paths: { '/a': { post: { requestBody: { content: { 'text/csv': {} } } } } } }).warnings[0]).toContain('text/csv');
  });
});

describe('auth', () => {
  const securitySchemes = {
    jwt: { type: 'http', scheme: 'Bearer' }, basic: { type: 'http', scheme: 'basic' }, oauth: { type: 'oauth2' },
    key: { type: 'apiKey', in: 'query', name: 'k' }, cookie: { type: 'apiKey', in: 'cookie', name: 'sid' },
  };
  const secured = (security?: Doc[]) => operation({ ...(security ? { security } : {}) }, { components: { securitySchemes }, security: [{ jwt: [] }] });

  it('maps schemes and lets operations override the default', () => {
    expect(secured().auth).toBe('bearer');
    expect(secured([]).auth).toBe('none');
    expect(secured([{}, { basic: [] }]).auth).toBe('basic');
    expect(secured([{ oauth: [] }]).auth).toBe('bearer');
    expect(secured([{ key: [] }])).toMatchObject({ auth: 'apikey', apiKey: { name: 'k', in: 'query' } });
    expect(secured([{ cookie: [] }]).headers).toEqual([{ name: 'Cookie', value: 'sid={{apiKey}}', optional: false }]);
  });

  it('writes the key location, and the variable for cookie keys', () => {
    const model = (name: string) => read({ paths: { '/a': { get: { security: [{ [name]: [] }] } } }, components: { securitySchemes } });
    expect(JSON.stringify(buildCollection(model('key'), 'T'))).toContain('{"key":"in","value":"query","type":"string"}');
    expect(buildEnvironment(model('cookie'), 'T').values.map((v) => v.key)).toEqual(['baseUrl', 'apiKey']);
  });
});

it('reads Swagger 2.0', () => {
  const model = readOpenApi(JSON.stringify({
    swagger: '2.0', info: { title: 'Old' }, host: 'x.test', basePath: '/v1', schemes: ['http', 'https'],
    securityDefinitions: { b: { type: 'basic' } }, definitions: { D: { type: 'object', properties: { a: { type: 'integer' } } } },
    paths: {
      '/j': { post: { security: [{ b: [] }], parameters: [{ in: 'body', name: 'body', schema: { $ref: '#/definitions/D' } }] } },
      '/f': { post: { parameters: [{ in: 'formData', name: 'doc', type: 'file' }, { in: 'formData', name: 'n', type: 'integer' }] } },
      '/u/{id}': { get: { parameters: [{ in: 'path', name: 'id', type: 'integer', minimum: 5 }] } },
    },
  }));
  expect(model.baseUrl).toBe('https://x.test/v1');
  expect(model.endpoints).toMatchObject([
    { auth: 'basic', body: { kind: 'json', example: { a: 1 } } },
    { body: { kind: 'form', files: ['doc'], fields: [{ name: 'n', value: '1' }] } },
    { path: '/u/:id', pathParams: [{ value: '5' }] },
  ]);
});
