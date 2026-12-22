const assert = require('node:assert');
const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');

exports.run = async () => {
  const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const file = path.join(root, 'postman/project.postman_collection.json');
  // The command waits for its message to be answered, so watch for the file instead.
  void vscode.commands.executeCommand('postmanCollection.generate');
  for (let i = 0; i < 120 && !existsSync(file); i++) await new Promise((resolve) => setTimeout(resolve, 250));
  const collection = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(collection.item.flatMap((folder) => folder.item).length, 9);
  // Listed only once the extension is active.
  const commands = await vscode.commands.getCommands(true);
  for (const name of ['generate', 'push', 'forgetKey']) assert(commands.includes(`postmanCollection.${name}`));
};
