import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { buildCollection, buildEnvironment, scanNestProject } from 'postman-collection-create-core';

const HELP = `Usage: postman-collection-create [project] [options]

Reads the NestJS project in [project] (default: current folder) and writes a
Postman collection and environment. Existing output files are overwritten.

Options:
  -o, --output <dir>     Output folder (default: ./postman)
  -n, --name <name>      Collection name (default: name in package.json)
      --base-url <url>   Value of the baseUrl variable
      --no-env           Do not write the environment file
  -h, --help             Show this help
  -v, --version          Show the version
`;

export interface Output {
  log(text: string): void;
  error(text: string): void;
}

/** Runs the command and returns the process exit code. */
export function run(args: string[], output: Output = console): number {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: {
        output: { type: 'string', short: 'o', default: 'postman' },
        name: { type: 'string', short: 'n' },
        'base-url': { type: 'string' },
        'no-env': { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (error) {
    output.error(`${(error as Error).message}\n\n${HELP}`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.help) {
    output.log(HELP);
    return 0;
  }
  if (values.version) {
    output.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
    return 0;
  }
  if (positionals.length > 1) {
    output.error(`Expected one project folder, got ${positionals.length}\n\n${HELP}`);
    return 2;
  }

  const project = path.resolve(positionals[0] ?? '.');
  if (!statSync(project, { throwIfNoEntry: false })?.isDirectory()) {
    output.error(`Project folder not found: ${project}`);
    return 1;
  }

  const model = scanNestProject(project);
  if (values['base-url']) model.baseUrl = values['base-url'].replace(/\/+$/, '');
  for (const warning of model.warnings) output.error(`warning: ${warning}`);
  if (model.endpoints.length === 0) {
    output.error(`No NestJS endpoints found in ${project}`);
    return 1;
  }

  const name = values.name ?? projectName(project);
  const fileName = name.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'collection';
  const directory = path.resolve(values.output);
  mkdirSync(directory, { recursive: true });
  const write = (suffix: string, content: unknown) => {
    const file = path.join(directory, `${fileName}.${suffix}.json`);
    writeFileSync(file, `${JSON.stringify(content, null, 2)}\n`);
    output.log(`Wrote ${file}`);
  };
  output.log(`Found ${model.endpoints.length} requests`);
  write('postman_collection', buildCollection(model, name));
  if (!values['no-env']) write('postman_environment', buildEnvironment(model, name));
  return 0;
}

function projectName(project: string): string {
  try {
    const { name } = JSON.parse(readFileSync(path.join(project, 'package.json'), 'utf8'));
    if (typeof name === 'string' && name) return name;
  } catch {
    // No readable package.json: use the folder name.
  }
  return path.basename(project);
}
