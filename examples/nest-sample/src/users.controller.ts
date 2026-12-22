import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { CreateUserDto, ListUsersQuery, UpdateUserDto } from './users.dto';

const ROUTES = { users: 'users', posts: ':id/posts' } as const;

@Controller({ path: ROUTES.users, version: '1' })
export class UsersController {
  @Get()
  findAll(@Query() query: ListUsersQuery) {
    return { query };
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return { id };
  }

  @Get(`${ROUTES.posts}/:postId`)
  findPost(@Param('id', ParseIntPipe) id: number, @Param('postId', ParseUUIDPipe) postId: string) {
    return { id, postId };
  }

  @Post()
  create(@Body() body: CreateUserDto) {
    return body;
  }

  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() body: UpdateUserDto) {
    return { id, ...body };
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseIntPipe) _id: number) {}
}
