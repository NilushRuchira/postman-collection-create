import { cpSync } from 'node:fs';
import { context } from 'esbuild';
import { writeNotices } from '../../scripts/notices.mjs';

const builder = await context({
  entryPoints: ['src/main.ts', 'src/worker.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'browser',
  target: 'es2022',
  format: 'esm',
  minify: true,
  metafile: true,
  logLevel: 'warning',
});
const { metafile } = await builder.rebuild();
for (const file of ['index.html', 'style.css']) cpSync(`src/${file}`, `dist/${file}`);
writeNotices(Object.keys(metafile.inputs), 'dist/licenses.txt');

if (process.argv.includes('--serve')) {
  const { port } = await builder.serve({ servedir: 'dist', host: '127.0.0.1', port: Number(process.env.PORT ?? 8080) });
  console.log(`http://localhost:${port}`);
} else {
  await builder.dispose();
}
