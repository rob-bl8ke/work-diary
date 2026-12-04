import { Module } from '@nestjs/common';
import { EntriesController } from './entries.controller';
import { EntriesService } from './entries.service';
import { ContentRootService } from '../content-root/content-root.service';
import { EntryIndexService } from '../search/entry-index.service';
import { SearchController } from '../search/search.controller';
import { FacetsController } from '../search/facets.controller';

@Module({
  controllers: [EntriesController, SearchController, FacetsController],
  providers: [EntriesService, ContentRootService, EntryIndexService],
  exports: [EntriesService, ContentRootService, EntryIndexService],
})
export class EntriesModule {}
