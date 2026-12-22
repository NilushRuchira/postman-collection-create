import { existsSync } from 'node:fs';
import path from 'node:path';
import { type ClassDeclaration, Project, SyntaxKind } from 'ts-morph';
import type { ApiModel } from '../model.js';
import { createDescriber } from './describe.js';
import type { HandlerDetails } from './handler.js';
import { methodsOf, scanProject } from './scan.js';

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
