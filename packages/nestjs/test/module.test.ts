import 'reflect-metadata';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type INestApplication, Logger, VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PostmanModule } from '../src/index.js';
import { AppModule } from './fixture/app.js';

const sourceRoot = fileURLToPath(new URL('./fixture', import.meta.url));
let app: INestApplication;
let output: string;

beforeEach(async () => {
  output = mkdtempSync(path.join(tmpdir(), 'pcn-'));
  app = await NestFactory.create(AppModule, { logger: false });
});
afterEach(async () => {
  await app.close();
  rmSync(output, { recursive: true, force: true });
});

const requestsOf = (collection: any) =>
  collection.item.flatMap((folder: any) =>
    folder.item.map(({ name, request }: any) => ({ folder: folder.name, name, ...request })),
  );
const lines = (collection: any) => requestsOf(collection).map((r: any) => `${r.method} ${r.url.raw}`).sort();

it('combines real routes with details from the source', async () => {
  app.setGlobalPrefix('api', { exclude: ['health'] });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  await app.init();
  const { collection, environment, warnings } = await PostmanModule.createDocuments(app, { sourceRoot, name: 'Demo' });
  expect(lines(collection)).toEqual([
    'GET {{baseUrl}}/api/v1/admin/reports',
    'GET {{baseUrl}}/api/v2/admin/reports/summary',
    'GET {{baseUrl}}/api/v3/admin/reports/summary',
    'GET {{baseUrl}}/v1/health',
    'POST {{baseUrl}}/api/v1/admin/reports/:reportId/items',
  ]);
  const add = requestsOf(collection).find((r: any) => r.name === 'Add');
  expect(add).toMatchObject({ folder: 'Reports', auth: { type: 'bearer' }, url: { variable: [{ key: 'reportId', value: '1' }] } });
  expect(JSON.parse(add.body.raw)).toEqual({ title: 'string', count: 1 });
  expect(requestsOf(collection).find((r: any) => r.name === 'List').description).toBe('Lists reports.');
  expect(environment.values.map((v) => v.key)).toEqual(['baseUrl', 'token']);
  expect(warnings).toEqual([]);
});

it('sends header versions as headers', async () => {
  app.enableVersioning({ type: VersioningType.HEADER, header: 'X-Version' });
  await app.init();
  const { collection } = await PostmanModule.createDocuments(app, { sourceRoot });
  const headers = requestsOf(collection).filter((r: any) => r.name.startsWith('Summary')).map((r: any) => r.header);
  expect(headers).toEqual([[{ key: 'X-Version', value: '2' }], [{ key: 'X-Version', value: '3' }]]);
});

it('still lists routes when the source is missing', async () => {
  await app.init();
  const { collection, warnings } = await PostmanModule.createDocuments(app, { sourceRoot: output });
  expect(lines(collection)).toContain('POST {{baseUrl}}/admin/reports/:reportId/items');
  expect(warnings.join()).toContain('No source found for ReportsController.add');
});

it('writes files with the real port on listen, and only when something changed', async () => {
  PostmanModule.setup(app, { sourceRoot, output, name: 'Demo', enabled: true });
  await app.listen(0);
  const file = path.join(output, 'Demo.postman_collection.json');
  await vi.waitFor(() => expect(existsSync(path.join(output, 'Demo.postman_environment.json'))).toBe(true), 20_000);
  const { port } = app.getHttpServer().address() as AddressInfo;
  expect(JSON.parse(readFileSync(file, 'utf8')).variable[0].value).toBe(`http://localhost:${port}`);
});

it('retries a failed push on the next start, and skips it when nothing changed', async () => {
  let status = 500;
  const calls: string[] = [];
  const postman = createServer((request, response) => {
    calls.push(request.method!);
    response.writeHead(status).end('{"collections":[],"environments":[]}');
  });
  await new Promise<void>((resolve) => postman.listen(0, resolve));
  const apiUrl = `http://localhost:${(postman.address() as AddressInfo).port}`;
  const file = path.join(output, 'Demo.postman_collection.json');
  const start = async () => {
    const instance = await NestFactory.create(AppModule, { logger: false });
    PostmanModule.setup(instance, {
      sourceRoot, output, name: 'Demo', enabled: true, baseUrl: 'http://x.test', push: { workspace: 'w', apiKey: 'k', apiUrl },
    });
    await instance.listen(0);
    return instance;
  };
  const first = await start();
  await vi.waitFor(() => expect(calls).toEqual(['GET']), 20_000);
  await first.close();
  expect(existsSync(file)).toBe(false);

  status = 200;
  const second = await start();
  await vi.waitFor(() => expect(existsSync(file)).toBe(true), 20_000);
  await second.close();
  expect(calls.filter((method) => method === 'POST')).toHaveLength(2);

  const before = calls.length;
  const written = statSync(file).mtimeMs;
  const log = vi.spyOn(Logger.prototype, 'log');
  const third = await start();
  await vi.waitFor(() => expect(log).toHaveBeenCalledWith('Postman collection is up to date'), 20_000);
  log.mockRestore();
  await third.close();
  expect(calls).toHaveLength(before);
  expect(statSync(file).mtimeMs).toBe(written);
  await new Promise((resolve) => postman.close(resolve));
});

it('does nothing when disabled or in production', async () => {
  const before = app.getHttpServer().listenerCount('listening');
  PostmanModule.setup(app, { enabled: false });
  vi.stubEnv('NODE_ENV', 'production');
  PostmanModule.setup(app);
  vi.unstubAllEnvs();
  expect(app.getHttpServer().listenerCount('listening')).toBe(before);
});
