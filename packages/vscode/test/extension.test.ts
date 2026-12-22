import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { activate } from '../src/extension.js';
import { handlers, settings, window, workspace } from './vscode-mock.js';

let folder: string;
let server: Server;
let status: number;
let calls: string[];
const secrets = new Map<string, string>();
const state = new Map<string, unknown>();

beforeEach(async () => {
  vi.resetAllMocks();
  secrets.clear();
  state.clear();
  calls = [];
  status = 200;
  folder = mkdtempSync(path.join(tmpdir(), 'pcv-'));
  writeFileSync(path.join(folder, 'api.yaml'), 'openapi: 3.0.0\ninfo: { title: Pets }\npaths: { /pets: { get: {} } }\n');
  workspace.workspaceFolders = [{ uri: { fsPath: folder } }];
  server = createServer((request, response) => {
    calls.push(`${request.method} ${request.headers['x-api-key']}`);
    response.writeHead(status).end('{"collections":[],"environments":[]}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  settings.apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  activate({
    extensionPath: fileURLToPath(new URL('..', import.meta.url)),
    subscriptions: [],
    secrets: {
      get: async (key: string) => secrets.get(key),
      store: async (key: string, value: string) => void secrets.set(key, value),
      delete: async (key: string) => void secrets.delete(key),
    },
    workspaceState: {
      get: (key: string, fallback: unknown) => state.get(key) ?? fallback,
      update: async (key: string, value: unknown) => void state.set(key, value),
    },
  } as any);
});
afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(folder, { recursive: true, force: true });
});

const run = (name: string, file?: string) =>
  handlers.get(`postmanCollection.${name}`)!(file ? { fsPath: path.join(folder, file) } : undefined);

it('generates files in the workspace folder', async () => {
  await run('generate', 'api.yaml');
  expect(window.showErrorMessage).not.toHaveBeenCalled();
  expect(readdirSync(path.join(folder, 'postman'))).toEqual([
    'Pets.postman_collection.json',
    'Pets.postman_environment.json',
  ]);
  expect(window.showInformationMessage.mock.calls[0]![0]).toContain('Generated 1 requests, with 1 warning');
});

it('reports unusable sources', async () => {
  writeFileSync(path.join(folder, 'other.json'), '{}');
  await run('generate', 'other.json');
  expect(window.showErrorMessage.mock.calls[0]![0]).toContain('Not an OpenAPI');
  await run('generate');
  expect(window.showErrorMessage.mock.calls[1]![0]).toContain('No endpoints found');
});

it('pushes after confirmation and remembers the key', async () => {
  window.showInputBox.mockResolvedValueOnce('key1').mockResolvedValueOnce('w1');
  window.showWarningMessage.mockResolvedValue('Push');
  await run('push', 'api.yaml');
  expect(calls).toEqual(['GET key1', 'GET key1', 'POST key1', 'POST key1']);
  expect([...secrets.values(), ...state.values()]).toEqual(['key1', 'w1']);
  await run('forgetKey');
  expect(secrets.size).toBe(0);
});

it('forgets a saved key that Postman no longer accepts', async () => {
  secrets.set('postmanApiKey', 'revoked');
  status = 401;
  window.showInputBox.mockResolvedValueOnce('w1');
  window.showWarningMessage.mockResolvedValue('Push');
  await run('push', 'api.yaml');
  expect(secrets.size).toBe(0);
});

it('sends nothing when the push is cancelled, and forgets a key that failed', async () => {
  window.showInputBox.mockResolvedValueOnce('key1').mockResolvedValueOnce('w1');
  await run('push', 'api.yaml');
  expect(calls).toEqual([]);

  status = 401;
  window.showInputBox.mockResolvedValueOnce('bad').mockResolvedValueOnce('w1');
  window.showWarningMessage.mockResolvedValue('Push');
  await run('push', 'api.yaml');
  expect(window.showErrorMessage.mock.calls[0]![0]).toContain('rejected the API key');
  expect(secrets.size).toBe(0);
});
