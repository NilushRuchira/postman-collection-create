import type { SourceFile } from 'postman-collection-create-core/browser';
import type { Request } from './protocol.js';

/** Same rule as the core's isProjectFile, which would pull the whole scanner into the page. */
const SKIPPED_FOLDERS = new Set(['node_modules', 'dist', '.git']);
const isWanted = (path: string) =>
  path === 'tsconfig.json' || path === 'package.json' || (/\.ts$/.test(path) && !/\.(d|spec|test|e2e-spec)\.ts$/.test(path));

type Entry = { path: string; file: File };

/** Reads what the visitor dropped. Must be called directly in the drop event. */
export function fromDrop(items: DataTransferItemList): Promise<Request> {
  const [entry] = [...items].map((item) => item.webkitGetAsEntry()).filter((e) => e !== null);
  if (!entry) return Promise.reject(new Error('Drop a project folder or an OpenAPI file'));
  if (entry.isFile) return fileOf(entry as FileSystemFileEntry).then(fromFile);
  return walk(entry as FileSystemDirectoryEntry, '').then((entries) => toProject(entry.name, entries));
}

/** Reads a folder chosen with a file input; paths start with the folder's name. */
export function fromFolderInput(list: FileList): Promise<Request> {
  const entries = [...list].map((file) => ({ path: file.webkitRelativePath.split('/').slice(1).join('/'), file }));
  const name = list[0]?.webkitRelativePath.split('/')[0] ?? 'collection';
  return toProject(
    name,
    entries.filter(({ path }) => isWanted(path) && !path.split('/').some((part) => SKIPPED_FOLDERS.has(part))),
  );
}

export async function fromFile(file: File): Promise<Request> {
  if (!/\.(json|ya?ml)$/i.test(file.name)) throw new Error('An OpenAPI file ends in .json, .yaml or .yml');
  return { kind: 'openapi', name: file.name.replace(/\.\w+$/, ''), text: await file.text() };
}

async function toProject(folder: string, entries: Entry[]): Promise<Request> {
  const files: SourceFile[] = await Promise.all(entries.map(async ({ path, file }) => ({ path, text: await file.text() })));
  if (!files.some((file) => file.path.endsWith('.ts'))) throw new Error('This folder has no TypeScript files');
  const manifest = files.find((file) => file.path === 'package.json');
  let name = folder;
  try {
    name = JSON.parse(manifest?.text ?? '{}').name || folder;
  } catch {
    // Unreadable package.json: keep the folder name.
  }
  return { kind: 'project', name: String(name), files: files.filter((file) => file !== manifest) };
}

async function walk(directory: FileSystemDirectoryEntry, prefix: string): Promise<Entry[]> {
  const reader = directory.createReader();
  const found: Entry[] = [];
  // The browser hands out at most 100 entries per call, and an empty list at the end.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (batch.length === 0) return found;
    for (const entry of batch) {
      const path = prefix + entry.name;
      if (entry.isDirectory) {
        if (!SKIPPED_FOLDERS.has(entry.name)) found.push(...(await walk(entry as FileSystemDirectoryEntry, `${path}/`)));
      } else if (isWanted(path)) {
        found.push({ path, file: await fileOf(entry as FileSystemFileEntry) });
      }
    }
  }
}

function fileOf(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}
