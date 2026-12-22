import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller';
import { JwtAuthGuard } from './auth';
import { FilesController } from './files.controller';
import { HealthController } from './health.controller';
import { UsersController } from './users.controller';

@Module({
  controllers: [AuthController, FilesController, HealthController, UsersController],
  providers: [{ provide: APP_GUARD, useClass: JwtAuthGuard }],
})
export class AppModule {}
