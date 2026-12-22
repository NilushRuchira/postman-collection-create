// Runs integration.cjs inside an installed VS Code, with a temporary profile.
// Set VSCODE_PATH to the VS Code program (Code.exe on Windows).
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const program = process.env.VSCODE_PATH;
if (!program) throw new Error('Set VSCODE_PATH to the VS Code program');
const root = fileURLToPath(new URL('..', import.meta.url));
const temporary = mkdtempSync(path.join(tmpdir(), 'pcv-'));
const project = path.join(temporary, 'project');
cpSync(path.join(root, '../../examples/nest-sample/src'), path.join(project, 'src'), { recursive: true });

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const { status } = spawnSync(
  program,
  [
    project,
    `--extensionDevelopmentPath=${root}`,
    `--extensionTestsPath=${path.join(root, 'test/integration.cjs')}`,
    `--user-data-dir=${path.join(temporary, 'profile')}`,
    `--extensions-dir=${path.join(temporary, 'extensions')}`,
    '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-updates', '--disable-telemetry',
  ],
  { stdio: 'inherit', timeout: 100_000, env },
);
rmSync(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
console.log(status === 0 ? 'VS Code test passed' : `VS Code test failed (${status})`);
process.exitCode = status === 0 ? 0 : 1;
