# postman-collection-create-nestjs

Keep a Postman collection up to date from a running NestJS app. Works with NestJS 11 and 12, on Express and Fastify.

```sh
npm install postman-collection-create-nestjs
```

```ts
import { PostmanModule } from 'postman-collection-create-nestjs';

const app = await NestFactory.create(AppModule);
PostmanModule.setup(app); // before app.listen()
await app.listen(3000);
```

Each time the app starts, this updates the files in `./postman` if anything changed. It is off when `NODE_ENV` is `production`. Requires Node.js 22.12 or later.

Options and limits are described in the [full documentation](https://github.com/NilushRuchira/postman-collection-create#use-it-inside-a-nestjs-app).
