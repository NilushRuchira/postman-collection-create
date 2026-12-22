import { expect, it } from 'vitest';
import { isProjectFile, scanSources } from '../src/browser.js';

it('scans file contents and follows import aliases', () => {
  const model = scanSources([
    { path: 'tsconfig.json', text: '{ /* note */ "compilerOptions": { "baseUrl": "./", "paths": { "@/*": ["src/*"] }, } }' },
    { path: 'src/dto.ts', text: 'export class Dto { count: number }' },
    { path: 'src/a.ts', text: "import { Dto } from '@/dto'; @Controller('a') export class A { @Post() x(@Body() b: Dto) {} }" },
    { path: 'src/b.ts', text: "import { Dto } from 'src/dto'; @Controller('b') export class B { @Post() x(@Body() b: Dto) {} }" },
    { path: 'node_modules/x/c.ts', text: "@Controller('c') export class C { @Get() x() {} }" },
  ]);
  expect(model.endpoints.map((e) => [e.path, e.body])).toEqual([
    ['/a', { kind: 'json', example: { count: 1 } }],
    ['/b', { kind: 'json', example: { count: 1 } }],
  ]);
});

it('selects only files that matter', () => {
  const files = ['tsconfig.json', 'src/a.ts', 'src/a.spec.ts', 'src/a.d.ts', 'dist/a.ts', 'node_modules/x/a.ts', 'README.md', 'sub/tsconfig.json'];
  expect(files.filter(isProjectFile)).toEqual(['tsconfig.json', 'src/a.ts']);
});
