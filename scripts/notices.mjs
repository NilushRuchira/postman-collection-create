import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Writes the licenses of all npm packages in a bundle, from the list of bundled files. */
export function writeNotices(inputs, outputFile) {
  const packages = new Map();
  for (const input of inputs) {
    const file = path.resolve(input).replaceAll('\\', '/');
    const match = /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(file);
    if (match) packages.set(match[1], undefined);
  }
  const sections = [...packages.keys()].sort().map((directory) => {
    const { name, version, license } = JSON.parse(readFileSync(`${directory}/package.json`, 'utf8'));
    const files = readdirSync(directory).filter((entry) => /^(licen[cs]e|notice|thirdpartynotice)/i.test(entry));
    if (files.length === 0 && !license) throw new Error(`No license found for ${name}`);
    const text = files.map((entry) => readFileSync(`${directory}/${entry}`, 'utf8').trim()).join('\n\n');
    return `${name} ${version} (${license})\n\n${text}`;
  });
  if (!existsSync(path.dirname(outputFile))) throw new Error(`Missing folder for ${outputFile}`);
  writeFileSync(outputFile, `${sections.join(`\n\n${'-'.repeat(70)}\n\n`)}\n`);
}
