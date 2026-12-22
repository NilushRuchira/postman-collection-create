import { Controller, Get } from '@nestjs/common';
import { Open } from './auth';

@Open()
@Controller('health')
export class HealthController {
  @Get()
  check() {
    return { status: 'ok' };
  }
}
