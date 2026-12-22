import path from 'node:path';
import { KEY_REJECTED, postmanFiles, pushToPostman } from 'postman-collection-create-core/postman';
import * as vscode from 'vscode';
import { generate, type Result } from './generate.js';

const API_KEY = 'postmanApiKey';
const WORKSPACE_ID = 'postmanWorkspaceId';

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel('Postman Collection');
  const command = (name: string, action: (uri?: vscode.Uri) => Promise<void>) =>
    vscode.commands.registerCommand(`postmanCollection.${name}`, async (uri?: vscode.Uri) => {
      try {
        await action(uri);
      } catch (error) {
        const { message } = error as Error;
        log.appendLine(`Error: ${message}`);
        void vscode.window.showErrorMessage(`Postman Collection: ${message}`);
      }
    });

  context.subscriptions.push(
    log,
    command('generate', async (uri) => {
      const source = await pickSource(uri);
      if (!source) return;
      const result = await read(source);
      const files = postmanFiles(outputFolder(source), result.collection, result.environment);
      files.write();
      for (const file of files.paths) log.appendLine(`Wrote ${file}`);
      await report(`Generated ${result.count} requests`, result, 'Open Collection', async () => {
        await vscode.window.showTextDocument(vscode.Uri.file(files.paths[0]!));
      });
    }),
    command('push', async (uri) => {
      const source = await pickSource(uri);
      if (!source) return;
      const apiKey = (await context.secrets.get(API_KEY)) ?? (await askForKey());
      if (!apiKey) return;
      const workspace = await vscode.window.showInputBox({
        title: 'Postman workspace ID',
        prompt: "Shown in the workspace's details in Postman",
        value: context.workspaceState.get<string>(WORKSPACE_ID, ''),
        ignoreFocusOut: true,
      });
      if (!workspace) return;

      const result = await read(source);
      const { name } = result.collection.info;
      const answer = await vscode.window.showWarningMessage(
        `Push "${name}" to Postman?`,
        { modal: true, detail: 'This replaces the collection from the last push, including edits made in Postman.' },
        'Push',
      );
      if (answer !== 'Push') return;

      await pushToPostman({
        apiKey,
        workspace,
        apiUrl: vscode.workspace.getConfiguration('postmanCollection').get('apiUrl', 'https://api.getpostman.com'),
        collection: result.collection,
        environment: result.environment,
        onChange: (message) => log.appendLine(message),
      }).catch(async (error: Error) => {
        if (error.message === KEY_REJECTED) await context.secrets.delete(API_KEY);
        throw error;
      });
      // Remembered only now, so that a mistyped key or ID is asked for again.
      await context.secrets.store(API_KEY, apiKey);
      await context.workspaceState.update(WORKSPACE_ID, workspace);
      await report(`Pushed "${name}" to Postman`, result);
    }),
    command('forgetKey', async () => {
      await context.secrets.delete(API_KEY);
      void vscode.window.showInformationMessage('The saved Postman API key was removed.');
    }),
  );

  async function read(source: vscode.Uri): Promise<Result> {
    const result = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Reading ${path.basename(source.fsPath)}…` },
      () => generate(path.join(context.extensionPath, 'dist', 'worker.js'), source.fsPath),
    );
    for (const warning of result.warnings) log.appendLine(`Warning: ${warning}`);
    if (result.count === 0) throw new Error(`No endpoints found in ${source.fsPath}`);
    return result;
  }

  async function report(message: string, { warnings }: Result, action?: string, run?: () => Promise<void>) {
    const actions = [...(action ? [action] : []), ...(warnings.length > 0 ? ['Show Warnings'] : [])];
    const text = warnings.length > 0 ? `${message}, with ${warnings.length} warning(s).` : `${message}.`;
    const choice = await vscode.window.showInformationMessage(text, ...actions);
    if (choice === 'Show Warnings') log.show();
    else if (choice && choice === action) await run?.();
  }
}

/** The clicked file or folder, or else a workspace folder. */
async function pickSource(uri?: vscode.Uri): Promise<vscode.Uri | undefined> {
  if (uri) return uri;
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.length === 0) throw new Error('Open a folder first');
  return folders.length === 1 ? folders[0]!.uri : (await vscode.window.showWorkspaceFolderPick())?.uri;
}

function outputFolder(source: vscode.Uri): string {
  const root = vscode.workspace.getWorkspaceFolder(source)?.uri.fsPath ?? path.dirname(source.fsPath);
  return path.resolve(root, vscode.workspace.getConfiguration('postmanCollection', source).get('output', 'postman'));
}

async function askForKey(): Promise<string | undefined> {
  return vscode.window.showInputBox({
    title: 'Postman API key',
    prompt: 'Create one in your Postman account settings. It is kept in secure storage.',
    password: true,
    ignoreFocusOut: true,
  });
}
