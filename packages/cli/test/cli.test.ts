import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { run } from '../src/cli.js';

const sample = fileURLToPath(new URL('../../../examples/nest-sample', import.meta.url));
let directory: string;
let lines: string[];
const output = { log: (text: string) => lines.push(text), error: (text: string) => lines.push(text) };

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'pcc-'));
  lines = [];
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

it('generates a collection and environment for the sample app', async () => {
  expect(await run([sample, '-o', directory, '--base-url', 'http://localhost:9999/'], output)).toBe(0);
  const read = (kind: string) => JSON.parse(readFileSync(path.join(directory, `nest-sample.${kind}.json`), 'utf8'));
  const collection = read('postman_collection');
  const requests = collection.item.flatMap((folder: any) =>
    folder.item.map(({ request }: any) => `${request.method} ${request.url.raw} ${request.auth.type}`),
  );
  expect(requests).toEqual([
    'POST {{baseUrl}}/api/auth/login noauth',
    'POST {{baseUrl}}/api/files bearer',
    'GET {{baseUrl}}/health noauth',
    'GET {{baseUrl}}/api/v1/users?page=1 bearer',
    'GET {{baseUrl}}/api/v1/users/:id bearer',
    'GET {{baseUrl}}/api/v1/users/:id/posts/:postId bearer',
    'POST {{baseUrl}}/api/v1/users bearer',
    'PATCH {{baseUrl}}/api/v1/users/:id bearer',
    'DELETE {{baseUrl}}/api/v1/users/:id bearer',
  ]);
  expect(read('postman_environment').values[0]).toMatchObject({ key: 'baseUrl', value: 'http://localhost:9999' });
});

it('honours --name and --no-env', async () => {
  expect(await run([sample, '-o', directory, '--name', 'My API', '--no-env'], output)).toBe(0);
  expect(readdirSync(directory)).toEqual(['My-API.postman_collection.json']);
});

it('converts an OpenAPI file, named after its title', async () => {
  const file = path.join(directory, 'spec.yaml');
  writeFileSync(file, 'openapi: 3.0.0\ninfo: { title: Pet Shop }\nservers: [{ url: https://x.test }]\npaths: { /pets: { get: {} } }\n');
  expect(await run([file, '-o', path.join(directory, 'out')], output)).toBe(0);
  expect(readdirSync(path.join(directory, 'out'))).toEqual([
    'Pet-Shop.postman_collection.json',
    'Pet-Shop.postman_environment.json',
  ]);
  writeFileSync(file, 'openapi: [');
  expect(await run([file, '-o', directory], output)).toBe(1);
  expect(lines.at(-1)).toContain('Could not read');
});

it('fails clearly on bad input', async () => {
  expect(await run(['--nope'], output)).toBe(2);
  expect(await run([path.join(directory, 'missing')], output)).toBe(1);
  expect(await run([directory], output)).toBe(1);
  expect(lines.at(-1)).toContain('No NestJS endpoints found');
});

it('needs a key and a workspace before pushing', async () => {
  expect(await run([sample, '--push', '-w', 'w1'], output, {})).toBe(2);
  expect(lines.at(-1)).toContain('POSTMAN_API_KEY');
  expect(await run([sample, '--push'], output, { POSTMAN_API_KEY: 'k' })).toBe(2);
  expect(lines.at(-1)).toContain('--workspace');
});
