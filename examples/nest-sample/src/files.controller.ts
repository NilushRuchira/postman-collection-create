import { Body, Controller, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';

@Controller('files')
export class FilesController {
  @Post()
  @UseInterceptors(FileInterceptor('document'))
  upload(@UploadedFile() file: { size: number } | undefined, @Body('title') title: string) {
    return { title, size: file?.size ?? 0 };
  }
}
