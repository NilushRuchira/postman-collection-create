import { type ClassDeclaration, type Decorator, type MethodDeclaration, Node, type ParameterDeclaration, type Project } from 'ts-morph';
import type { Body, Param } from '../model.js';
import { humanize, isRecord, pathValue, toText } from '../shared.js';
import { findGlobalGuards, resolveAuth } from './auth.js';
import { evaluate } from './evaluate.js';
import { exampleForType, fieldsOfType } from './examples.js';
import type { HandlerDetails } from './handler.js';

/** Reads inputs, auth and documentation of route handlers. */
export function createDescriber(project: Project) {
  const globalGuards = findGlobalGuards(project);
  const unknownGuards = new Set<string>();

  return {
    describe(controller: ClassDeclaration, method: MethodDeclaration): HandlerDetails {
      const { auth, localLogin, unknownGuards: unknown } = resolveAuth(
        globalGuards,
        controller,
        method.getDecorators(),
      );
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
      return {
        name: typeof summary === 'string' && summary ? summary : humanize(method.getName()),
        ...(description ? { description } : {}),
        folder: folderName(controller.getName()),
        ...inputs,
        auth,
      };
    },
    warnings: () =>
      [...unknownGuards].map(
        (guard) => `Guard ${guard} was not recognised as authentication, so it adds no auth to requests`,
      ),
  };
}

export function folderName(controller = ''): string {
  return humanize(controller.replace(/Controller$/, '')) || 'Default';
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
