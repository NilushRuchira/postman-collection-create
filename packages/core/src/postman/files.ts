import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { buildCollection, buildEnvironment } from './write.js';

/** The files for a collection and its environment, ready to compare or write. */
export function postmanFiles(
  directory: string,
  collection: ReturnType<typeof buildCollection>,
  environment?: ReturnType<typeof buildEnvironment>,
) {
  const base = collection.info.name.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'collection';
  const files = [
    { suffix: 'postman_collection', value: collection },
    ...(environment ? [{ suffix: 'postman_environment', value: environment }] : []),
  ].map(({ suffix, value }) => ({
    path: path.join(directory, `${base}.${suffix}.json`),
    content: `${JSON.stringify(value, null, 2)}\n`,
  }));
  return {
    paths: files.map((file) => file.path),
    /** Whether the files on disk differ from this content, or do not exist. */
    changed: () => files.some((file) => !existsSync(file.path) || readFileSync(file.path, 'utf8') !== file.content),
    write: () => {
      mkdirSync(directory, { recursive: true });
      for (const file of files) writeFileSync(file.path, file.content);
    },
  };
}

/** Name in the project's package.json, or else its folder name. */
export function projectName(project: string): string {
  try {
    const { name } = JSON.parse(readFileSync(path.join(project, 'package.json'), 'utf8'));
    if (typeof name === 'string' && name) return name;
  } catch {
    // No readable package.json.
  }
  return path.basename(path.resolve(project));
}
