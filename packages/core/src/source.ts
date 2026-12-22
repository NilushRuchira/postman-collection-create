import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { ApiModel } from './model.js';
import { scanNestProject } from './nestjs/project.js';
import { readOpenApi } from './openapi/read.js';
import { projectName } from './postman/files.js';

/**
 * Reads a NestJS project folder or an OpenAPI file. The name comes from the
 * API title or package.json. Throws when the source cannot be used.
 */
export function readSource(source: string): { model: ApiModel; name: string } {
  const stats = statSync(source, { throwIfNoEntry: false });
  if (!stats) throw new Error(`Source not found: ${source}`);
  const isProject = stats.isDirectory();
  let model: ApiModel;
  try {
    model = isProject ? scanNestProject(source) : readOpenApi(readFileSync(source, 'utf8'));
  } catch (error) {
    throw new Error(`Could not read ${source}: ${(error as Error).message}`);
  }
  const name = model.title ?? (isProject ? projectName(source) : path.parse(source).name);
  return { model, name };
}
