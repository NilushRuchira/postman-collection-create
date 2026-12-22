import { Body, Controller, Post } from '@nestjs/common';
import { IsEmail, IsString, MinLength } from 'class-validator';
import { Open } from './auth';

class LoginDto {
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(8)
  password: string;
}

@Controller('auth')
export class AuthController {
  /** Returns the token that the other requests need. */
  @Open()
  @Post('login')
  login(@Body() _credentials: LoginDto) {
    return { token: 'sample-token' };
  }
}
