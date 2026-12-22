import { Project } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { buildCollection, buildEnvironment, scanProject } from '../src/index.js';

function scan(files: Record<string, string> | string) {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: { strict: true, experimentalDecorators: true },
  });
  const sources = typeof files === 'string' ? { 'app.ts': files } : files;
  for (const [name, text] of Object.entries(sources)) project.createSourceFile(`/${name}`, text);
  return scanProject(project);
}

const paths = (files: Parameters<typeof scan>[0]) => scan(files).endpoints.map((e) => `${e.method} ${e.path}`);
const bodyOf = (dto: string) => {
  const body = scan(`${dto}\n@Controller() class A { @Post() a(@Body() b: Dto) {} }`).endpoints[0]?.body;
  return body?.kind === 'json' ? body.example : undefined;
};

describe('paths', () => {
  it('joins controller and method paths, and accepts arrays', () => {
    expect(paths(`@Controller(['a', 'b/']) class A { @Get('/x') x() {} @Delete() y() {} }`)).toEqual([
      'GET /a/x', 'GET /b/x', 'DELETE /a', 'DELETE /b',
    ]);
  });

  it('resolves constants, enums and templates across files', () => {
    expect(
      paths({
        'routes.ts': `export const R = { users: 'users' } as const; export enum E { One = 'one' }`,
        'a.ts': "import { R, E } from './routes'; @Controller(R.users) class A { @Get(`${E.One}/:id`) x() {} }",
      }),
    ).toEqual(['GET /users/one/:id']);
  });

  it('warns about paths it cannot read instead of guessing', () => {
    const { endpoints, warnings } = scan(
      `@Controller(process.env.P) class A { @Get() x() {} }
       @Controller({ path: process.env.P }) class B { @Get() x() {} }
       @Controller('c') class C { @Get(process.env.P) x() {} }`,
    );
    expect(endpoints).toEqual([]);
    expect(warnings).toHaveLength(3);
  });

  it('strips parameter patterns and optional markers', () => {
    expect(paths(`@Controller() class A { @Get(':id(\\\\d+)/:slug?') x() {} }`)).toEqual(['GET /:id/:slug']);
  });

  it('includes handlers inherited from a base controller', () => {
    expect(
      paths(`abstract class Base { @Get('all') all() {} @Get('one') one() {} }
             @Controller('a') class A extends Base { @Get('mine') one() {} }`),
    ).toEqual(['GET /a/mine', 'GET /a/all']);
  });

  it('applies global prefix, exclusions and the listen port', () => {
    const model = scan(
      `NestFactory; app.setGlobalPrefix('api', { exclude: ['health', { path: 'raw', method: RequestMethod.POST }] });
       app.listen(process.env.PORT ?? 4000);
       @Controller() class A { @Get('health') h() {} @Get('raw') r() {} @Post('raw') p() {} }`,
    );
    expect(model.baseUrl).toBe('http://localhost:4000');
    expect(model.endpoints.map((e) => e.path)).toEqual(['/health', '/api/raw', '/raw']);
  });

  it.each([
    ['3001', 3001],
    ['process.env.PORT || 3001', 3001],
    ["parseInt(process.env.PORT ?? '3001', 10)", 3001],
    ["config.get<number>('PORT', 3001)", 3001],
  ])('finds the default port in %s, directly or through a variable', (expression, port) => {
    const url = `http://localhost:${port}`;
    expect(scan(`NestFactory; app.listen(${expression});`).baseUrl).toBe(url);
    expect(scan(`NestFactory; const port = ${expression}; app.listen(port);`).baseUrl).toBe(url);
  });

  it('warns when the port is unknown', () => {
    const model = scan('NestFactory; app.listen(process.env.PORT);');
    expect(model.baseUrl).toBe('http://localhost:3000');
    expect(model.warnings.join()).toContain('Port is not a static value');
  });

  it('applies URI and header versioning', () => {
    const controller = `@Controller({ path: 'a', version: '1' }) class A {
      @Get() x() {} @Version(['2', '3']) @Get('y') y() {} @Version(VERSION_NEUTRAL) @Get('z') z() {} }`;
    expect(paths(`app.enableVersioning({ type: VersioningType.URI }); ${controller}`)).toEqual([
      'GET /v1/a', 'GET /v2/a/y', 'GET /v3/a/y', 'GET /a/z',
    ]);
    const header = scan(`app.enableVersioning({ type: VersioningType.HEADER, header: 'X-V' }); ${controller}`);
    expect(header.endpoints[0]).toMatchObject({ path: '/a', headers: [{ name: 'X-V', value: '1' }] });
    expect(paths(controller)[0]).toBe('GET /a');
  });
});

it('reads Express 5 optional path groups', () => {
  expect(paths(`@Controller('u') class A { @Get('list{/:id}') x() {} }`)).toEqual(['GET /u/list/:id']);
});

describe('inputs', () => {
  it('reads path, query and header params', () => {
    const [endpoint] = scan(
      `@Controller() class A { @Get(':id/:ref') x(@Param('id') id: number, @Param('ref', ParseUUIDPipe) ref: string,
        @Query('q') q: string, @Query('page') page?: number, @Headers('x-tenant') t: string) {} }`,
    ).endpoints;
    expect(endpoint?.pathParams.map((p) => p.value)).toEqual(['1', '3fa85f64-5717-4562-b3fc-2c963f66afa6']);
    expect(endpoint?.query).toEqual([
      { name: 'q', value: 'string', optional: false },
      { name: 'page', value: '1', optional: true },
    ]);
    expect(endpoint?.headers).toEqual([{ name: 'x-tenant', value: 'string', optional: false }]);
  });

  it('merges single body fields and builds form data for uploads', () => {
    const [json, form] = scan(
      `@Controller() class A { @Post('a') a(@Body('name') name: string, @Body('n') n: number) {}
        @Post('b') @UseInterceptors(FileInterceptor('doc')) b(@Body('title') t: string) {} }`,
    ).endpoints;
    expect(json?.body).toEqual({ kind: 'json', example: { name: 'string', n: 1 } });
    expect(form?.body).toEqual({ kind: 'form', files: ['doc'], fields: [{ name: 'title', value: 'string' }] });
  });
});

describe('DTO examples', () => {
  it('follows validation and Swagger decorators', () => {
    expect(
      bodyOf(`enum Color { Red = 'red' }
        class Dto {
          @IsEmail() contact: string; @Min(18) age: number; @Max(0) debt: number; @MinLength(10) nick: string;
          @Length(2, 2) country: string; @IsEnum(Color) color: Color; @IsIn(['x', 'y']) pick: string;
          @ApiProperty({ example: 'Ada' }) name: string; @IsUUID('4', { each: true }) ids: string[];
          at: Date; kind: 'a' | 'b'; ok?: boolean; private secret: string; method() {}
        }`),
    ).toEqual({
      contact: 'user@example.com', age: 18, debt: 0, nick: 'stringstri', country: 'st', color: 'red', pick: 'x',
      name: 'Ada', ids: ['3fa85f64-5717-4562-b3fc-2c963f66afa6'], at: '2026-01-01T00:00:00.000Z', kind: 'a', ok: true,
    });
  });

  it('handles nesting, interfaces, generics and recursion', () => {
    expect(
      bodyOf(`interface Item<T> { value: T } class Node1 { name: string; children: Node1[]; parent?: Node1 }
        class Dto { item: Item<number>; list: Item<string>[]; tree: Node1; map: Record<string, number> }`),
    ).toEqual({
      item: { value: 1 }, list: [{ value: 'string' }], tree: { name: 'string', children: [], parent: {} }, map: {},
    });
  });

  it('reads mapped types without node_modules', () => {
    const base = `class Base { @IsEmail() a: string; b: number; c: string }`;
    expect(bodyOf(`${base} class Dto extends PartialType(OmitType(Base, ['c'] as const)) { d: boolean }`)).toEqual({
      a: 'user@example.com', b: 1, d: true,
    });
    expect(bodyOf(`${base} class X { x: number } class Dto extends IntersectionType(PickType(Base, ['b']), X) {}`)).toEqual({
      b: 1, x: 1,
    });
  });
});

describe('auth', () => {
  const auths = (source: string) => scan(source).endpoints.map((e) => e.auth);

  it('reads class, method and strategy guards', () => {
    expect(
      auths(`@UseGuards(JwtAuthGuard) @Controller() class A { @Get() a() {} @Public() @Get('b') b() {} }
        class Access extends PassportGuard {} class Keys extends AuthGuard('api-key') {}
        @Controller() class B { @UseGuards(Access) @Get() a() {} @UseGuards(Keys) @Get() b() {}
          @UseGuards(AuthGuard('basic')) @Get() c() {} @Get() d() {} }`),
    ).toEqual(['bearer', 'none', 'bearer', 'apikey', 'basic', 'none']);
  });

  it('reads global guards, wrapped guards and custom public markers', () => {
    expect(
      auths(`const Open = () => SetMetadata('isPublic', true); const m = { provide: APP_GUARD, useClass: JwtGuard };
        @Controller() class A { @Get() a() {} @Open() @Get('b') b() {} }`),
    ).toEqual(['bearer', 'none']);
    expect(
      auths(`function Secured() { return applyDecorators(UseGuards(JwtAuthGuard)); }
        @Controller() class A { @Secured() @Get() a() {} }`),
    ).toEqual(['bearer']);
  });

  it('adds credentials for local login and warns about unknown guards', () => {
    const model = scan(
      `@Controller() class A { @UseGuards(LocalAuthGuard) @Post() a(@Req() r) {} @UseGuards(ThrottlerGuard) @Get() b() {} }`,
    );
    expect(model.endpoints.map((e) => e.auth)).toEqual(['none', 'none']);
    expect(model.endpoints[0]?.body).toMatchObject({ example: { username: 'user@example.com' } });
    expect(model.warnings.join()).toContain('ThrottlerGuard');
  });
});

describe('Postman output', () => {
  const model = scan(
    `@UseGuards(JwtAuthGuard) @Controller('users') class UserProfilesController {
      /** Finds one user. */ @Get(':id') findOne(@Param('id') id: string, @Query('q') q: string, @Query('p') p?: string) {} }`,
  );

  it('groups requests by controller and writes the URL parts', () => {
    const { item } = buildCollection(model, 'Demo');
    expect(item[0]?.name).toBe('User Profiles');
    expect(item[0]?.item[0]).toMatchObject({
      name: 'Find One',
      request: {
        description: 'Finds one user.',
        auth: { type: 'bearer' },
        url: {
          raw: '{{baseUrl}}/users/:id?q=string',
          path: ['users', ':id'],
          query: [{ key: 'q', value: 'string' }, { key: 'p', value: 'string', disabled: true }],
          variable: [{ key: 'id', value: '1' }],
        },
      },
    });
  });

  it('only lists environment variables that are used', () => {
    expect(buildEnvironment(model, 'Demo').values.map((v) => v.key)).toEqual(['baseUrl', 'token']);
  });
});
