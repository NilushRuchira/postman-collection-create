import { build } from 'esbuild';
import { writeNotices } from '../../scripts/notices.mjs';

const { metafile } = await build({
  entryPoints: ['src/extension.ts', 'src/worker.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['vscode'],
  minify: true,
  metafile: true,
  logLevel: 'warning',
});

writeNotices(Object.keys(metafile.inputs), 'dist/THIRD_PARTY_NOTICES.txt');
