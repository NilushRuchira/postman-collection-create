import type { ApiModel, AuthKind, Endpoint, Param } from '../model.js';

const SCHEMA = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';

/** Builds a Postman Collection v2.1 document. */
export function buildCollection(model: ApiModel, name: string) {
  const folders = new Map<string, Endpoint[]>();
  for (const endpoint of model.endpoints) {
    folders.set(endpoint.folder, [...(folders.get(endpoint.folder) ?? []), endpoint]);
  }
  return {
    info: { name, schema: SCHEMA },
    item: [...folders].map(([folder, endpoints]) => ({ name: folder, item: endpoints.map(buildItem) })),
    // Lets the collection work before an environment is selected.
    variable: [{ key: 'baseUrl', value: model.baseUrl }],
  };
}

/** Builds a Postman environment with the variables that the collection uses. */
export function buildEnvironment(model: ApiModel, name: string) {
  const uses = (kind: AuthKind) => model.endpoints.some((endpoint) => endpoint.auth === kind);
  const variable = (key: string, value = '', type = 'default') => ({ key, value, type, enabled: true });
  return {
    name,
    values: [
      variable('baseUrl', model.baseUrl),
      ...(uses('bearer') ? [variable('token', '', 'secret')] : []),
      ...(uses('basic') ? [variable('username'), variable('password', '', 'secret')] : []),
      ...(uses('apikey') ? [variable('apiKey', '', 'secret')] : []),
    ],
    _postman_variable_scope: 'environment',
  };
}

function buildItem(endpoint: Endpoint) {
  const enabledQuery = endpoint.query.filter((param) => !param.optional);
  const queryText = enabledQuery.map((param) => `${param.name}=${param.value}`).join('&');
  return {
    name: endpoint.name,
    request: {
      method: endpoint.method,
      ...(endpoint.description ? { description: endpoint.description } : {}),
      auth: buildAuth(endpoint.auth),
      header: endpoint.headers.map(toEntry),
      url: {
        raw: `{{baseUrl}}${endpoint.path}${queryText ? `?${queryText}` : ''}`,
        host: ['{{baseUrl}}'],
        path: endpoint.path.split('/').slice(1),
        ...(endpoint.query.length > 0 ? { query: endpoint.query.map(toEntry) } : {}),
        ...(endpoint.pathParams.length > 0
          ? { variable: endpoint.pathParams.map(({ name, value }) => ({ key: name, value })) }
          : {}),
      },
      ...(endpoint.body ? { body: buildBody(endpoint.body) } : {}),
    },
    response: [],
  };
}

function toEntry({ name, value, optional }: Param) {
  return { key: name, value, ...(optional ? { disabled: true } : {}) };
}

function buildBody(body: NonNullable<Endpoint['body']>) {
  if (body.kind === 'json') {
    return {
      mode: 'raw',
      raw: JSON.stringify(body.example, null, 2),
      options: { raw: { language: 'json' } },
    };
  }
  return {
    mode: 'formdata',
    formdata: [
      ...body.files.map((key) => ({ key, type: 'file', src: [] })),
      ...body.fields.map(({ name, value }) => ({ key: name, value, type: 'text' })),
    ],
  };
}

function buildAuth(kind: AuthKind) {
  const entry = (key: string, value: string) => ({ key, value, type: 'string' });
  switch (kind) {
    case 'none':
      return { type: 'noauth' };
    case 'bearer':
      return { type: 'bearer', bearer: [entry('token', '{{token}}')] };
    case 'basic':
      return { type: 'basic', basic: [entry('username', '{{username}}'), entry('password', '{{password}}')] };
    case 'apikey':
      return {
        type: 'apikey',
        apikey: [entry('key', 'x-api-key'), entry('value', '{{apiKey}}'), entry('in', 'header')],
      };
  }
}
