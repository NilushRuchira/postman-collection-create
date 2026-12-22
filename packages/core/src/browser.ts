import { Project, ts } from 'ts-morph';
import type { ApiModel } from './model.js';
import { scanProject } from './nestjs/scan.js';
import { isRecord } from './shared.js';

export type { ApiModel } from './model.js';
export { readOpenApi } from './openapi/read.js';
export { buildCollection, buildEnvironment } from './postman/write.js';
export { fileNameFor } from './shared.js';

export interface SourceFile {
  /** Path from the project root, with forward slashes. */
  path: string;
  text: string;
}

/** Whether a file matters to {@link scanSources}. */
export function isProjectFile(path: string): boolean {
  if (/(^|\/)(node_modules|dist|\.git)\//.test(path)) return false;
  return path === 'tsconfig.json' || (/\.ts$/.test(path) && !/\.(d|spec|test|e2e-spec)\.ts$/.test(path));
}

/** Reads the endpoints of a NestJS project from file contents, without a file system. */
export function scanSources(files: SourceFile[]): ApiModel {
  const config = files.find((file) => file.path === 'tsconfig.json');
  const parsed: unknown = config && ts.parseConfigFileTextToJson('tsconfig.json', config.text).config;
  const options = isRecord(parsed) && isRecord(parsed.compilerOptions) ? parsed.compilerOptions : {};
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: {
      strict: options.strict !== false,
      experimentalDecorators: true,
      // Import aliases such as "@/users" lead to DTOs and constants.
      ...(isRecord(options.paths) ? { paths: options.paths as Record<string, string[]> } : {}),
      baseUrl: `/${typeof options.baseUrl === 'string' ? options.baseUrl.replace(/^[./]+/, '') : ''}`,
    },
  });
  for (const file of files) {
    if (isProjectFile(file.path) && file.path !== 'tsconfig.json') project.createSourceFile(`/${file.path}`, file.text);
  }
  return scanProject(project);
}
