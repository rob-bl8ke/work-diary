import { Module } from '@nestjs/common';
import { EntriesController } from './entries.controller';
import { EntriesService } from './entries.service';
import { ContentRootService } from '../content-root/content-root.service';

@Module({
  controllers: [EntriesController],
  providers: [EntriesService, ContentRootService],
  exports: [EntriesService, ContentRootService],
})
export class EntriesModule {}
