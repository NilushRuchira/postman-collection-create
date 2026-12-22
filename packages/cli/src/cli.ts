import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { type ApiModel, buildCollection, buildEnvironment, readOpenApi, scanNestProject } from 'postman-collection-create-core';

const HELP = `Usage: postman-collection-create [source] [options]

Writes a Postman collection and environment. Existing output files are
overwritten. [source] is one of:
  - a NestJS project folder (default: current folder)
  - an OpenAPI 3.x or Swagger 2.0 file, in JSON or YAML

Options:
  -o, --output <dir>     Output folder (default: ./postman)
  -n, --name <name>      Collection name (default: package.json name or API title)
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
    output.error(`Expected one source, got ${positionals.length}\n\n${HELP}`);
    return 2;
  }

  const source = path.resolve(positionals[0] ?? '.');
  const stats = statSync(source, { throwIfNoEntry: false });
  if (!stats) {
    output.error(`Source not found: ${source}`);
    return 1;
  }

  let model: ApiModel;
  try {
    model = stats.isDirectory() ? scanNestProject(source) : readOpenApi(readFileSync(source, 'utf8'));
  } catch (error) {
    output.error(`Could not read ${source}: ${(error as Error).message}`);
    return 1;
  }
  if (values['base-url']) model.baseUrl = values['base-url'].replace(/\/+$/, '');
  for (const warning of model.warnings) output.error(`warning: ${warning}`);
  if (model.endpoints.length === 0) {
    output.error(`No ${stats.isDirectory() ? 'NestJS ' : ''}endpoints found in ${source}`);
    return 1;
  }

  const name = values.name ?? model.title ?? (stats.isDirectory() ? projectName(source) : path.parse(source).name);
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
