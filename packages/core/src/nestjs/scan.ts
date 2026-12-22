import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  type ClassDeclaration,
  type Decorator,
  type MethodDeclaration,
  Node,
  Project,
  SyntaxKind,
} from 'ts-morph';
import type { ApiModel, Endpoint, Param } from '../model.js';
import { createDescriber } from './describe.js';
import { declarationsOf, evaluate } from './evaluate.js';
import { type HandlerDetails, toEndpoint } from './handler.js';
import { isRecord } from '../shared.js';

const ROUTE_DECORATORS: Record<string, string> = {
  Get: 'GET',
  Post: 'POST',
  Put: 'PUT',
  Patch: 'PATCH',
  Delete: 'DELETE',
  Head: 'HEAD',
  Options: 'OPTIONS',
  Search: 'SEARCH',
  Sse: 'GET',
  All: 'GET',
};

interface AppConfig {
  baseUrl: string;
  prefix: string;
  excluded: { path: string; method?: string }[];
  versioning?: { type: 'uri' | 'header' | 'media' | 'custom'; key: string; defaultVersion: unknown };
}

function loadProject(root: string): { project: Project; directory: string } {
  const directory = path.resolve(root).replaceAll('\\', '/');
  const tsConfigFilePath = `${directory}/tsconfig.json`;
  const project = existsSync(tsConfigFilePath)
    ? new Project({ tsConfigFilePath, skipAddingFilesFromTsConfig: true })
    : new Project({ compilerOptions: { strict: true, experimentalDecorators: true } });
  project.addSourceFilesAtPaths([
    `${directory}/**/*.ts`,
    `!${directory}/**/node_modules/**`,
    `!${directory}/**/dist/**`,
    `!${directory}/**/*.d.ts`,
    `!${directory}/**/*.{spec,test,e2e-spec}.ts`,
  ]);
  return { project, directory };
}

/** Reads the endpoints of the NestJS project in `root` without running it. */
export function scanNestProject(root: string): ApiModel {
  const { project, directory } = loadProject(root);
  return scanProject(project, directory);
}

export interface NestSource {
  /** Details of a route handler, found by class and method name. */
  describe(controller: string, handler: string): HandlerDetails | undefined;
  warnings(): string[];
}

/** Opens a project to look up single handlers, for callers that know the routes already. */
export function openNestSource(root: string): NestSource {
  const { project } = loadProject(root);
  const describer = createDescriber(project);
  const classes = new Map<string, ClassDeclaration[]>();
  for (const file of project.getSourceFiles()) {
    if (file.isInNodeModules()) continue;
    for (const declaration of file.getDescendantsOfKind(SyntaxKind.ClassDeclaration)) {
      const name = declaration.getName();
      if (name) classes.set(name, [...(classes.get(name) ?? []), declaration]);
    }
  }
  const warnings = new Set<string>();
  return {
    describe(controller, handler) {
      const candidates = (classes.get(controller) ?? []).flatMap((declaration) => {
        const method = methodsOf(declaration).find((m) => m.getName() === handler);
        return method ? [{ declaration, method }] : [];
      });
      const [first] = candidates;
      if (!first) return undefined;
      if (candidates.length > 1) {
        warnings.add(`More than one class named ${controller} has ${handler}; used ${first.declaration.getSourceFile().getBaseName()}`);
      }
      return describer.describe(first.declaration, first.method);
    },
    warnings: () => [...warnings, ...describer.warnings()],
  };
}

/** Same as {@link scanNestProject}, for a project that is already loaded. */
export function scanProject(project: Project, root = '/'): ApiModel {
  const warnings = new Set<string>();
  const warn = (node: Node, message: string) => {
    const file = path.posix.relative(root, node.getSourceFile().getFilePath());
    warnings.add(`${file}:${node.getStartLineNumber()} ${message}`);
  };

  const config = readAppConfig(project, warn);
  const describer = createDescriber(project);
  const endpoints: Endpoint[] = [];

  const files = project.getSourceFiles().filter((file) => !file.isInNodeModules());
  for (const file of files) {
    for (const controller of file.getDescendantsOfKind(SyntaxKind.ClassDeclaration)) {
      const decorator = controller.getDecorator('Controller');
      if (decorator) endpoints.push(...scanController(controller, decorator));
    }
  }
  return { baseUrl: config.baseUrl, endpoints, warnings: [...warnings, ...describer.warnings()] };

  function scanController(controller: ClassDeclaration, decorator: Decorator): Endpoint[] {
    const [argument] = decorator.getArguments();
    const value = evaluate(argument);
    const options = isRecord(value) ? value : { path: argument ? value : '' };
    // An options object may leave `path` out, but a path that is present must be readable.
    const hasPath =
      !argument || !Node.isObjectLiteralExpression(argument) || argument.getProperty('path') !== undefined;
    const basePaths = toPaths(hasPath ? options.path : '');
    if (!basePaths) {
      warn(decorator, `Skipped ${controller.getName()}: its path is not a static value`);
      return [];
    }
    return methodsOf(controller).flatMap((method) =>
      scanMethod(controller, method, basePaths, options.version),
    );
  }

  function scanMethod(
    controller: ClassDeclaration,
    method: MethodDeclaration,
    basePaths: string[],
    controllerVersion: unknown,
  ): Endpoint[] {
    const route = method.getDecorators().find((d) => Object.hasOwn(ROUTE_DECORATORS, d.getName()));
    if (!route) return [];
    const [argument] = route.getArguments();
    const paths = argument ? toPaths(evaluate(argument)) : [''];
    if (!paths) {
      warn(route, `Skipped ${controller.getName()}.${method.getName()}: its path is not a static value`);
      return [];
    }
    if (route.getName() === 'All') warn(route, `${method.getName()} accepts every HTTP method; written as GET`);

    const details = describer.describe(controller, method);
    const httpMethod = ROUTE_DECORATORS[route.getName()]!;
    const methodVersion = evaluate(method.getDecorator('Version')?.getArguments()[0]);
    const version = methodVersion ?? controllerVersion ?? config.versioning?.defaultVersion;
    const versions = Array.isArray(version) ? version : [version];
    const variants = basePaths.length * paths.length * versions.length;

    return versions.flatMap((v) =>
      basePaths.flatMap((base) =>
        paths.map((sub): Endpoint => {
          const { fullPath, headers } = buildPath(joinPath(base, sub), httpMethod, v);
          const label = variants > 1 ? [typeof v === 'string' ? `v${v}` : '', fullPath].join(' ').trim() : '';
          return toEndpoint(details, { method: httpMethod, path: fullPath, headers, label });
        }),
      ),
    );
  }

  function buildPath(route: string, method: string, version: unknown) {
    const excluded = config.excluded.some(
      (rule) => rule.path === route && (!rule.method || rule.method === method),
    );
    const headers: Param[] = [];
    let versionPath = '';
    if (config.versioning && typeof version === 'string') {
      const { type, key } = config.versioning;
      if (type === 'uri') versionPath = `${key}${version}`;
      if (type === 'header') headers.push({ name: key, value: version, optional: false });
      if (type === 'media') {
        headers.push({ name: 'Accept', value: `application/json;${key}${version}`, optional: false });
      }
    }
    return { fullPath: joinPath(excluded ? '' : config.prefix, versionPath, route), headers };
  }
}

type Warn = (node: Node, message: string) => void;

function readAppConfig(project: Project, warn: Warn): AppConfig {
  const config: AppConfig = { baseUrl: 'http://localhost:3000', prefix: '', excluded: [] };
  let prefixFound = false;
  for (const file of project.getSourceFiles()) {
    if (file.isInNodeModules()) continue;
    for (const call of file.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee)) continue;
      const [first, second] = call.getArguments();

      if (callee.getName() === 'setGlobalPrefix') {
        const prefix = evaluate(first);
        if (typeof prefix !== 'string') {
          warn(call, 'Global prefix is not a static value, so it is missing from request URLs');
        } else if (prefixFound && prefix !== config.prefix) {
          warn(call, `More than one global prefix found; kept "${config.prefix}"`);
        } else {
          prefixFound = true;
          config.prefix = prefix;
          const options = evaluate(second);
          const excluded = isRecord(options) && Array.isArray(options.exclude) ? options.exclude : [];
          const excludeNode = Node.isObjectLiteralExpression(second) ? second.getProperty('exclude') : undefined;
          const methods = excludeNode?.getText().match(/RequestMethod\.\w+/g) ?? [];
          let methodIndex = 0;
          for (const rule of excluded) {
            if (typeof rule === 'string') config.excluded.push({ path: joinPath(rule) });
            else if (isRecord(rule) && typeof rule.path === 'string') {
              const method = 'method' in rule ? methods[methodIndex++]?.split('.')[1] : undefined;
              config.excluded.push({
                path: joinPath(rule.path),
                ...(method && method !== 'ALL' ? { method } : {}),
              });
            }
          }
        }
      } else if (callee.getName() === 'enableVersioning') {
        const options = evaluate(first);
        const values = isRecord(options) ? options : {};
        const typeNode = Node.isObjectLiteralExpression(first) ? first.getProperty('type')?.getText() : undefined;
        const type = typeNode?.includes('HEADER')
          ? 'header'
          : typeNode?.includes('MEDIA_TYPE')
            ? 'media'
            : typeNode?.includes('CUSTOM')
              ? 'custom'
              : 'uri';
        if (type === 'custom') warn(call, 'Custom versioning cannot be read; versions are left out');
        const key =
          type === 'header' ? values.header : type === 'media' ? values.key : values.prefix === false ? '' : values.prefix;
        config.versioning = {
          type,
          key: typeof key === 'string' ? key : type === 'uri' ? 'v' : type === 'media' ? 'v=' : 'Version',
          defaultVersion: values.defaultVersion,
        };
      } else if (callee.getName() === 'listen' && first && file.getText().includes('NestFactory')) {
        const port = findPort(first);
        if (port) config.baseUrl = `http://localhost:${port}`;
        else warn(call, `Port is not a static value; baseUrl is set to ${config.baseUrl}`);
      } else if (callee.getText() === 'RouterModule.register') {
        warn(call, 'RouterModule prefixes are not supported yet, so they are missing from request URLs');
      }
    }
  }
  return config;
}

/** Default port in expressions such as `process.env.PORT ?? 3000`, following variables. */
function findPort(node: Node, depth = 0): number | undefined {
  if (depth > 20) return undefined;
  if (Node.isNumericLiteral(node) || Node.isStringLiteral(node)) {
    const port = Number(node.getLiteralValue());
    return Number.isInteger(port) && port > 0 && port <= 65535 ? port : undefined;
  }
  if (Node.isIdentifier(node)) {
    const declaration = declarationsOf(node).find(Node.isVariableDeclaration);
    const initializer = declaration?.getInitializer();
    return initializer && findPort(initializer, depth + 1);
  }
  // The second argument of parseInt is the radix, not a port.
  const isParseInt = Node.isCallExpression(node) && /(^|\.)parseInt$/.test(node.getExpression().getText());
  const children = isParseInt ? node.getArguments().slice(0, 1) : node.forEachChildAsArray();
  // Fallbacks come last, so the last match is the default.
  return children.map((child) => findPort(child, depth + 1)).findLast((port) => port !== undefined);
}

/** Route handlers of a controller, including those inherited from base classes. */
function methodsOf(controller: ClassDeclaration): MethodDeclaration[] {
  const methods = new Map<string, MethodDeclaration>();
  const seen = new Set<ClassDeclaration>();
  for (let current: ClassDeclaration | undefined = controller; current && !seen.has(current); ) {
    seen.add(current);
    for (const method of current.getInstanceMethods()) {
      if (!methods.has(method.getName())) methods.set(method.getName(), method);
    }
    current = current.getBaseClass();
  }
  return [...methods.values()];
}

function toPaths(value: unknown): string[] | undefined {
  const paths = Array.isArray(value) ? value : [value];
  return paths.every((p) => typeof p === 'string') ? paths : undefined;
}

/** Joins path parts and reduces `:id(\\d+)` and `:id?` to `:id`. */
export function joinPath(...parts: string[]): string {
  const segments = parts
    // Express 5 writes optional parts as `users{/:id}`.
    .flatMap((part) => part.replace(/[{}]/g, '').split('/'))
    .filter(Boolean)
    .map((segment) => segment.replace(/^(:\w+)(\(.*\))?[?*+]?$/, '$1'));
  return `/${segments.join('/')}`;
}
