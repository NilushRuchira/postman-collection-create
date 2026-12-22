# postman-collection-create

Generate a Postman collection from a codebase, without running it. NestJS is the first supported framework.

> Status: early development. Not published to npm yet.

## Try it

Requires Node.js 22 or later and pnpm.

```sh
pnpm install
pnpm build
node packages/cli/dist/bin.js path/to/nest-project
```

This writes two files to `./postman`, ready to import into Postman: a collection and an environment. **Running it again overwrites both files**, so keep tokens and manual edits in Postman, not in these files.

| Option | Meaning | Default |
| --- | --- | --- |
| `-o, --output <dir>` | Output folder | `./postman` |
| `-n, --name <name>` | Collection name | `name` in `package.json` |
| `--base-url <url>` | Value of the `baseUrl` variable | port found in `listen()`, or 3000 |
| `--no-env` | Skip the environment file | |

## What it reads

- Controllers and routes, including constants, inherited handlers, global prefix and versioning
- Path, query and header params
- Request bodies, with examples from DTO types and `class-validator`, Swagger and mapped-type decorators
- File uploads through the standard interceptors
- Bearer, basic and API key auth, judged from guard names and Passport strategies

It prints a warning for anything it cannot work out.

## Known limits

- Routes whose path is only known at runtime are skipped, with a warning.
- `RouterModule` prefixes and custom versioning are not applied, with a warning.
- Auth detection relies on names, so check requests that use unusually named guards. API keys are sent as `x-api-key`.
- `@All()` routes are written as `GET`.

## Planned

- OpenAPI (Swagger) conversion and runtime route discovery
- Upload to Postman through its API
- NestJS module, VS Code extension and web app

## Repository

- `packages/core`: scanner and Postman writer
- `packages/cli`: command line tool
- `examples/nest-sample`: NestJS app used in tests

Run `pnpm test` to build everything and run the tests. See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.
