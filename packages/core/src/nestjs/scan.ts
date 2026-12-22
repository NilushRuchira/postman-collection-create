import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  type ClassDeclaration,
  type Decorator,
  type MethodDeclaration,
  Node,
  type ParameterDeclaration,
  Project,
  SyntaxKind,
} from 'ts-morph';
import type { ApiModel, Body, Endpoint, Param } from '../model.js';
import { findGlobalGuards, resolveAuth } from './auth.js';
import { declarationsOf, evaluate } from './evaluate.js';
import { exampleForType, fieldsOfType } from './examples.js';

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

/** Reads the endpoints of the NestJS project in `root` without running it. */
export function scanNestProject(root: string): ApiModel {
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
  return scanProject(project, directory);
}

/** Same as {@link scanNestProject}, for a project that is already loaded. */
export function scanProject(project: Project, root = '/'): ApiModel {
  const warnings = new Set<string>();
  const warn = (node: Node, message: string) => {
    const file = path.posix.relative(root, node.getSourceFile().getFilePath());
    warnings.add(`${file}:${node.getStartLineNumber()} ${message}`);
  };

  const config = readAppConfig(project, warn);
  const globalGuards = findGlobalGuards(project);
  const endpoints: Endpoint[] = [];
  const unknownGuards = new Set<string>();

  const files = project.getSourceFiles().filter((file) => !file.isInNodeModules());
  for (const file of files) {
    for (const controller of file.getDescendantsOfKind(SyntaxKind.ClassDeclaration)) {
      const decorator = controller.getDecorator('Controller');
      if (decorator) endpoints.push(...scanController(controller, decorator));
    }
  }
  for (const guard of unknownGuards) {
    warnings.add(`Guard ${guard} was not recognised as authentication, so it adds no auth to requests`);
  }
  return { baseUrl: config.baseUrl, endpoints, warnings: [...warnings] };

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
    const folder = humanize((controller.getName() ?? 'Default').replace(/Controller$/, '') || 'Default');
    return methodsOf(controller).flatMap((method) =>
      scanMethod(controller, method, folder, basePaths, options.version),
    );
  }

  function scanMethod(
    controller: ClassDeclaration,
    method: MethodDeclaration,
    folder: string,
    basePaths: string[],
    controllerVersion: unknown,
  ): Endpoint[] {
    const decorators = method.getDecorators();
    const route = decorators.find((d) => Object.hasOwn(ROUTE_DECORATORS, d.getName()));
    if (!route) return [];
    const [argument] = route.getArguments();
    const paths = argument ? toPaths(evaluate(argument)) : [''];
    if (!paths) {
      warn(route, `Skipped ${controller.getName()}.${method.getName()}: its path is not a static value`);
      return [];
    }
    if (route.getName() === 'All') warn(route, `${method.getName()} accepts every HTTP method; written as GET`);

    const { auth, localLogin, unknownGuards: unknown } = resolveAuth(globalGuards, controller, decorators);
    for (const guard of unknown) unknownGuards.add(guard);

    const inputs = readInputs(method);
    if (localLogin && !inputs.body) {
      inputs.body = { kind: 'json', example: { username: 'user@example.com', password: 'Password123!' } };
    }
    const operation = evaluate(method.getDecorator('ApiOperation')?.getArguments()[0]);
    const { summary, description: details } = isRecord(operation) ? operation : {};
    const description =
      typeof details === 'string'
        ? details
        : method.getJsDocs().map((doc) => doc.getDescription().trim()).join('\n\n');
    const httpMethod = ROUTE_DECORATORS[route.getName()]!;
    const name = typeof summary === 'string' && summary ? summary : humanize(method.getName());

    const methodVersion = evaluate(method.getDecorator('Version')?.getArguments()[0]);
    const version = methodVersion ?? controllerVersion ?? config.versioning?.defaultVersion;
    const versions = Array.isArray(version) ? version : [version];
    const variants = basePaths.length * paths.length * versions.length;

    return versions.flatMap((v) =>
      basePaths.flatMap((base) =>
        paths.map((sub): Endpoint => {
          const { fullPath, headers } = buildPath(joinPath(base, sub), httpMethod, v);
          const names = fullPath
            .split('/')
            .filter((segment) => segment.startsWith(':'))
            .map((segment) => segment.slice(1));
          return {
            name: variants > 1 ? `${name} (${[typeof v === 'string' ? `v${v}` : '', fullPath].join(' ').trim()})` : name,
            ...(description ? { description } : {}),
            folder,
            method: httpMethod,
            path: fullPath,
            pathParams: names.map(
              (param) =>
                inputs.pathParams.find((p) => p.name === param) ?? {
                  name: param,
                  value: pathValue(param, 'string'),
                  optional: false,
                },
            ),
            query: inputs.query,
            headers: [...headers, ...inputs.headers],
            ...(inputs.body ? { body: inputs.body } : {}),
            auth,
          };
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

interface Inputs {
  pathParams: Param[];
  query: Param[];
  headers: Param[];
  body?: Body;
}

function readInputs(method: MethodDeclaration): Inputs {
  const inputs: Inputs = { pathParams: [], query: [], headers: [] };
  let hasBody = false;
  let example: unknown;
  const bodyFields: Record<string, unknown> = {};

  for (const parameter of method.getParameters()) {
    for (const decorator of parameter.getDecorators()) {
      const key = evaluate(decorator.getArguments()[0]);
      const name = typeof key === 'string' ? key : undefined;
      switch (decorator.getName()) {
        case 'Param':
          inputs.pathParams.push(...readParams(parameter, decorator, name, true));
          break;
        case 'Query':
          inputs.query.push(...readParams(parameter, decorator, name, false));
          break;
        case 'Headers':
          if (name && name.toLowerCase() !== 'authorization') {
            inputs.headers.push(...readParams(parameter, decorator, name, false));
          }
          break;
        case 'Body':
          hasBody = true;
          if (name) bodyFields[name] = exampleForType(parameter.getType(), parameter, name);
          else example = exampleForType(parameter.getType(), parameter) ?? {};
          break;
      }
    }
  }

  const files = uploadFields(method);
  const fields = isRecord(example) ? { ...example, ...bodyFields } : bodyFields;
  if (files.length > 0) {
    inputs.body = {
      kind: 'form',
      files,
      fields: Object.entries(fields)
        .filter(([name]) => !files.includes(name))
        .map(([name, value]) => ({ name, value: toText(value) })),
    };
  } else if (hasBody) {
    inputs.body = { kind: 'json', example: example !== undefined && !isRecord(example) ? example : fields };
  }
  return inputs;
}

function readParams(
  parameter: ParameterDeclaration,
  decorator: Decorator,
  name: string | undefined,
  inPath: boolean,
): Param[] {
  const type = parameter.getType();
  if (name) {
    const pipes = decorator.getArguments().slice(1).map((pipe) => pipe.getText()).join(' ');
    const isUuid = pipes.includes('ParseUUIDPipe');
    const value = isUuid ? exampleForType(type, parameter, 'uuid') : exampleForType(type, parameter, name);
    const optional =
      parameter.isOptional() || type.isNullable() || /DefaultValuePipe|optional:\s*true/.test(pipes);
    return [{ name, value: inPath ? pathValue(name, toText(value)) : toText(value), optional }];
  }
  return (fieldsOfType(type, parameter) ?? []).map((field) => ({
    name: field.name,
    value: inPath ? pathValue(field.name, toText(field.value)) : toText(field.value),
    optional: field.optional,
  }));
}

function uploadFields(method: MethodDeclaration): string[] {
  const interceptors = (method.getDecorator('UseInterceptors')?.getArguments() ?? []).filter(Node.isCallExpression);
  return interceptors.flatMap((call) => {
    const value = evaluate(call.getArguments()[0]);
    switch (call.getExpression().getText()) {
      case 'FileInterceptor':
        return [typeof value === 'string' ? value : 'file'];
      case 'FilesInterceptor':
        return [typeof value === 'string' ? value : 'files'];
      case 'AnyFilesInterceptor':
        return ['files'];
      case 'FileFieldsInterceptor':
        return (Array.isArray(value) ? value : []).flatMap((field) =>
          isRecord(field) && typeof field.name === 'string' ? [field.name] : [],
        );
      default:
        return [];
    }
  });
}

/** Placeholder for a path parameter: an unknown id is more often "1" than "string". */
function pathValue(name: string, value: string): string {
  return value === 'string' && /id$/i.test(name) ? '1' : value;
}

function toText(value: unknown): string {
  if (Array.isArray(value)) return value.map(toText).join(',');
  return typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '');
}

function toPaths(value: unknown): string[] | undefined {
  const paths = Array.isArray(value) ? value : [value];
  return paths.every((p) => typeof p === 'string') ? paths : undefined;
}

/** Joins path parts and reduces `:id(\\d+)` and `:id?` to `:id`. */
function joinPath(...parts: string[]): string {
  const segments = parts
    .flatMap((part) => part.split('/'))
    .filter(Boolean)
    .map((segment) => segment.replace(/^(:\w+)(\(.*\))?[?*+]?$/, '$1'));
  return `/${segments.join('/')}`;
}

function humanize(name: string): string {
  const words = name
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
