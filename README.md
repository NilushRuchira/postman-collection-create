# postman-collection-create

Generate a Postman collection from a codebase, without running it, or from an OpenAPI (Swagger) file. NestJS is the first supported framework.

> Status: early development. Options and output may change between 0.x versions.

## Try it

Requires Node.js 22 or later.

```sh
npx postman-collection-create path/to/nest-project
npx postman-collection-create path/to/openapi.yaml
```

This writes two files to `./postman`, ready to import into Postman: a collection and an environment. **Running it again overwrites both files**, so keep tokens and manual edits in Postman, not in these files.

| Option | Meaning | Default |
| --- | --- | --- |
| `-o, --output <dir>` | Output folder | `./postman` |
| `-n, --name <name>` | Collection name | `name` in `package.json`, or the API title |
| `--base-url <url>` | Value of the `baseUrl` variable | port found in `listen()`, or the first server in the OpenAPI file; otherwise port 3000 on localhost |
| `--no-env` | Skip the environment | |
| `--push` | Also upload to Postman | off |
| `-w, --workspace <id>` | Workspace to push to | `POSTMAN_WORKSPACE_ID` |

## Push to Postman

Create an API key in your Postman account settings and set it as the `POSTMAN_API_KEY` environment variable. The workspace ID is shown in the workspace's details in Postman. Then run:

```sh
npx postman-collection-create path/to/nest-project --push --workspace <id>
```

- **The collection is replaced on every push**, including scripts, saved examples and other edits made in Postman.
- Only a collection that this tool generated is replaced. If another one has the same name, the push stops without changing anything.
- Your environment values are kept. Only missing variables are added, so a changed `--base-url` does not reach an existing environment.
- Collections are matched by name, so changing the name creates a new collection.

For Postman's EU region, set `POSTMAN_API_URL` to `https://api.eu.postman.com`.

## Use it inside a NestJS app

The `postman-collection-create-nestjs` package takes the routes from the running app, so it also covers paths set at runtime and `RouterModule` prefixes. It works with NestJS 11 and 12, on Express and Fastify.

```sh
npm install postman-collection-create-nestjs
```

```ts
import { PostmanModule } from 'postman-collection-create-nestjs';

const app = await NestFactory.create(AppModule);
PostmanModule.setup(app); // before app.listen()
await app.listen(3000);
```

Each time the app starts, this updates the files in `./postman` if anything changed. It is off when `NODE_ENV` is `production`. Errors are logged and never stop the app.

| Option | Meaning | Default |
| --- | --- | --- |
| `enabled` | Turn it on or off | off in production |
| `name` | Collection name | `name` in `package.json` |
| `baseUrl` | Value of the `baseUrl` variable | the address the app listens on |
| `output` | Output folder | `./postman` |
| `sourceRoot` | Folder with the app's TypeScript source | current folder |
| `push` | `{ workspace }`: also push to Postman when something changed. Reads `POSTMAN_API_KEY`. | off |

Params, bodies and auth still come from the TypeScript source. Without it, requests only have a method and URL. Reading the source can keep the app busy for a few seconds after it starts.

To get the documents without writing files, call `await PostmanModule.createDocuments(app)` after `app.init()`.

## Use it in VS Code

The extension generates a collection from a right-click on a project folder or OpenAPI file, and can push it to Postman. It is not on the Marketplace yet. To build and install it from this repository:

```sh
pnpm install
pnpm build
pnpm --filter postman-collection-create-vscode run package
code --install-extension packages/vscode/postman-collection-create-vscode-0.1.0.vsix
```

## Use it in the browser

The web page turns a project folder or OpenAPI file into a collection without installing anything. The code is read in the browser tab and is never uploaded: the page's security policy blocks it from sending requests. It cannot push to Postman.

It is not hosted anywhere yet. To run it locally, then open http://localhost:8080:

```sh
pnpm install
pnpm build
pnpm --filter postman-collection-create-web start
```

To host it, copy `packages/web/dist` to any static web server.

## What it reads from NestJS source

- Controllers and routes, including constants, inherited handlers, global prefix and versioning
- Path, query and header params
- Request bodies, with examples from DTO types and `class-validator`, Swagger and mapped-type decorators
- File uploads through the standard interceptors
- Bearer, basic and API key auth, judged from guard names and Passport strategies

## What it reads from OpenAPI files

OpenAPI 3.x and Swagger 2.0, in JSON or YAML: paths, parameters, request bodies (JSON, form data, URL-encoded), examples, schemas and security schemes. Requests are grouped by their first tag.

In both cases it prints a warning for anything it cannot work out.

## Known limits

- The command line tool skips routes whose path is only known at runtime, and does not apply `RouterModule` prefixes. It warns about both; the NestJS package handles them.
- Custom versioning is not applied.
- Auth detection relies on names, so check requests that use unusually named guards. API keys are sent as `x-api-key`.
- `@All()` routes are written as `GET`.
- OpenAPI references to other files or URLs are not followed, and XML, text and binary bodies are left empty, with a warning.
- A collection from an OpenAPI file is only as detailed as that file. NestJS Swagger documents leave out some rules, such as `ParseUUIDPipe`, that the source scan does pick up.

## Repository

- `packages/core`: NestJS scanner, OpenAPI reader and Postman writer
- `packages/cli`: command line tool
- `packages/nestjs`: NestJS package
- `packages/vscode`: VS Code extension
- `packages/web`: web page
- `examples/nest-sample`: NestJS app used in tests

Run `pnpm install`, then `pnpm test` to build everything and run the tests. See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.
