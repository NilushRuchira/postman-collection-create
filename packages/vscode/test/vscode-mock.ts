import { vi } from 'vitest';

/** The parts of the VS Code API that the extension uses. */
export const handlers = new Map<string, (...args: any[]) => Promise<void>>();
export const settings: Record<string, unknown> = {};
export const Uri = { file: (fsPath: string) => ({ fsPath }) };
export const ProgressLocation = { Notification: 15 };
export const commands = {
  registerCommand: (name: string, handler: (...args: any[]) => Promise<void>) => {
    handlers.set(name, handler);
    return { dispose() {} };
  },
};
export const window = {
  createOutputChannel: () => ({ appendLine: vi.fn(), show: vi.fn(), dispose() {} }),
  showErrorMessage: vi.fn(),
  showInformationMessage: vi.fn(),
  showWarningMessage: vi.fn(),
  showInputBox: vi.fn(),
  showTextDocument: vi.fn(),
  showWorkspaceFolderPick: vi.fn(),
  withProgress: (_options: unknown, task: () => unknown) => task(),
};
export const workspace = {
  workspaceFolders: undefined as { uri: { fsPath: string } }[] | undefined,
  getWorkspaceFolder: () => workspace.workspaceFolders?.[0],
  getConfiguration: () => ({ get: (key: string, fallback: unknown) => settings[key] ?? fallback }),
};
