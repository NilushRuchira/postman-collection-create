# postman-collection-create

Generate a Postman collection from NestJS source code, without running the app, or from an OpenAPI (Swagger) file.

```sh
npx postman-collection-create path/to/nest-project
npx postman-collection-create path/to/openapi.yaml
```

This writes a collection and an environment to `./postman`, ready to import into Postman. **Running it again overwrites both files.** Requires Node.js 22 or later.

To upload straight to a Postman workspace, set `POSTMAN_API_KEY` and add `--push --workspace <id>`. Each push replaces the generated collection.

Run it with `--help` for all options. What it reads, and its limits, are described in the [full documentation](https://github.com/NilushRuchira/postman-collection-create#readme).
