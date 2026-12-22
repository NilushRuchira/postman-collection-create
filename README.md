# postman-collection-create

Generate a Postman collection from a codebase. NestJS is the first supported framework.

> Status: planning. Nothing is usable yet.

## Planned scope

**Ways to read endpoints**

- Static scan of the TypeScript source
- Runtime route discovery from a NestJS app
- Conversion of an OpenAPI (Swagger) document

**Ways to use it**

- CLI
- NestJS module
- VS Code extension
- Web app

**Output**

- Requests grouped in a folder per controller, with params
- Example request bodies built from DTOs
- Auth detected from guards
- Postman environment file
- Upload to Postman through its API
