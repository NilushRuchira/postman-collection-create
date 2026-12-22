# Postman Collection Create

Generate a Postman collection from NestJS source code, without running the app, or from an OpenAPI (Swagger) file.

- **Generate:** right-click a project folder or an OpenAPI file and choose **Generate Postman Collection**, or run it from the Command Palette. Files are written to `postman` in the workspace folder, replacing earlier ones.
- **Push:** run **Push Collection to Postman** from the Command Palette. It asks for a Postman API key and a workspace ID, and remembers them after a successful push. The key is kept in VS Code's secure storage. Each push replaces the generated collection in Postman.

Warnings about anything it could not read are in the **Postman Collection** output channel. The limits are described in the [full documentation](https://github.com/NilushRuchira/postman-collection-create#known-limits).
