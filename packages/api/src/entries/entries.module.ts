import { Module } from '@nestjs/common';
import { spawn } from 'child_process';
import { EntriesController } from './entries.controller';
import { EntriesService } from './entries.service';
import { FileManagerService, PROCESS_HOST, type ProcessHost } from './file-manager.service';
import { ImagesService } from './images.service';
import { ContentRootService } from '../content-root/content-root.service';
import { EntryIndexService } from '../search/entry-index.service';
import { SearchController } from '../search/search.controller';
import { FacetsController } from '../search/facets.controller';

@Module({
  controllers: [EntriesController, SearchController, FacetsController],
  providers: [
    EntriesService,
    ContentRootService,
    EntryIndexService,
    FileManagerService,
    ImagesService,
    { provide: PROCESS_HOST, useValue: { platform: process.platform, spawn } satisfies ProcessHost },
  ],
  exports: [EntriesService, ContentRootService, EntryIndexService],
})
export class EntriesModule {}
