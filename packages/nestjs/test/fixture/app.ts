import { Body, Controller, Get, Module, Param, Post, Query, UseGuards, Version } from '@nestjs/common';
import { RouterModule } from '@nestjs/core';

class JwtAuthGuard {
  canActivate() {
    return true;
  }
}

class CreateDto {
  title: string;
  count: number;
}

// Not readable without running the app.
const runtimePath = ['re', 'ports'].join('');

@Controller(runtimePath)
export class ReportsController {
  /** Lists reports. */
  @Get()
  list(@Query('q') _q?: string) {}

  @UseGuards(JwtAuthGuard)
  @Post(':reportId/items')
  add(@Param('reportId') _id: string, @Body() _body: CreateDto) {}

  @Version(['2', '3'])
  @Get('summary')
  summary() {}
}

@Controller('health')
export class HealthController {
  @Get()
  check() {}
}

@Module({ controllers: [ReportsController] })
class ReportsModule {}

@Module({
  imports: [ReportsModule, RouterModule.register([{ path: 'admin', module: ReportsModule }])],
  controllers: [HealthController],
})
export class AppModule {}
