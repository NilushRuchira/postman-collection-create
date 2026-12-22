import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { Server as TlsServer } from 'node:tls';
import { type INestApplication, Logger } from '@nestjs/common';
import type { ApiModel, HandlerDetails } from 'postman-collection-create-core' with { 'resolution-mode': 'import' };
import { readRoutes } from './routes.js';

export interface PostmanOptions {
  /** Collection name. Default: the name in the project's package.json. */
  name?: string;
  /** Value of the baseUrl variable. Default: the address the app listens on. */
  baseUrl?: string;
  /** Folder with the app's TypeScript source, used for params, bodies and auth. Default: current folder. */
  sourceRoot?: string;
}

export interface PostmanSetupOptions extends PostmanOptions {
  /** Default: on, unless NODE_ENV is "production". */
  enabled?: boolean;
  /** Output folder. Default: ./postman */
  output?: string;
  /** Also upload to a Postman workspace whenever the result has changed. */
  push?: {
    workspace: string;
    /** Default: the POSTMAN_API_KEY environment variable. */
    apiKey?: string;
    apiUrl?: string;
  };
}

const logger = new Logger('PostmanModule');

// The core package is an ES module, and is only loaded when something is generated.
const loadCore = () => import('postman-collection-create-core');

export class PostmanModule {
  /**
   * Writes the collection each time the app starts listening. Call it before
   * `app.listen()`. A failure is logged and never stops the app.
   */
  static setup(app: INestApplication, options: PostmanSetupOptions = {}): void {
    if (!(options.enabled ?? process.env.NODE_ENV !== 'production')) return;
    app.getHttpServer().once('listening', () => {
      generate(app, options).catch((error: Error) => logger.error(`Could not generate: ${error.message}`));
    });
  }

  /** Builds the documents without writing them. The app must be initialised or listening. */
  static async createDocuments(app: INestApplication, options: PostmanOptions = {}) {
    const core = await loadCore();
    const model = await readModel(app, options);
    const name = options.name ?? core.projectName(options.sourceRoot ?? process.cwd());
    return {
      collection: core.buildCollection(model, name),
      environment: core.buildEnvironment(model, name),
      warnings: model.warnings,
    };
  }
}

async function generate(app: INestApplication, options: PostmanSetupOptions): Promise<void> {
  const core = await loadCore();
  const { collection, environment, warnings } = await PostmanModule.createDocuments(app, options);
  for (const warning of warnings) logger.warn(warning);

  const files = core.postmanFiles(path.resolve(options.output ?? 'postman'), collection, environment);
  if (!files.changed()) {
    logger.log('Postman collection is up to date');
    return;
  }
  if (options.push) {
    const apiKey = options.push.apiKey ?? process.env.POSTMAN_API_KEY;
    if (!apiKey) throw new Error('push needs an API key in the POSTMAN_API_KEY environment variable');
    // Files are written after the push, so that a failed push is tried again on the next start.
    await core.pushToPostman({
      ...options.push,
      apiKey,
      collection,
      environment,
      onChange: (message) => logger.log(message),
    });
  }
  files.write();
  for (const file of files.paths) logger.log(`Wrote ${file}`);
}

async function readModel(app: INestApplication, options: PostmanOptions): Promise<ApiModel> {
  const core = await loadCore();
  const source = core.openNestSource(options.sourceRoot ?? process.cwd());
  const warnings: string[] = [];
  const routes = readRoutes(app);
  const variants = new Map<string, number>();
  const keyOf = (route: (typeof routes)[number]) => `${route.controller}.${route.handler}`;
  for (const route of routes) variants.set(keyOf(route), (variants.get(keyOf(route)) ?? 0) + 1);

  const details = new Map<string, HandlerDetails>();
  const endpoints = routes.map((route) => {
    const key = keyOf(route);
    let found = details.get(key);
    if (!found) {
      found = source.describe(route.controller, route.handler);
      if (!found) {
        warnings.push(`No source found for ${key}, so its request has no query, body or auth`);
        found = {
          name: core.humanize(route.handler),
          folder: core.folderName(route.controller),
          pathParams: [],
          query: [],
          headers: [],
          auth: 'none',
        };
      }
      details.set(key, found);
      if (route.method === 'ALL') warnings.push(`${key} accepts every HTTP method; written as GET`);
    }
    const label = [route.version ? `v${route.version}` : '', route.path].join(' ').trim();
    return core.toEndpoint(found, {
      method: route.method === 'ALL' ? 'GET' : route.method,
      path: core.joinPath(route.path),
      headers: route.headers,
      label: variants.get(key)! > 1 ? label : '',
    });
  });
  return {
    baseUrl: options.baseUrl?.replace(/\/+$/, '') ?? listeningUrl(app) ?? 'http://localhost:3000',
    endpoints,
    warnings: [...warnings, ...source.warnings()],
  };
}

function listeningUrl(app: INestApplication): string | undefined {
  const server = app.getHttpServer();
  const address: AddressInfo | string | null = server.address();
  if (!address || typeof address === 'string') return undefined;
  return `${server instanceof TlsServer ? 'https' : 'http'}://localhost:${address.port}`;
}
