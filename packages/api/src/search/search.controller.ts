import { Controller, Get, Query } from '@nestjs/common';
import { EntryIndexService } from './entry-index.service';

@Controller('search')
export class SearchController {
  constructor(private readonly index: EntryIndexService) {}

  @Get()
  search(@Query('q') q: unknown, @Query('include') include: unknown) {
    // A repeated ?q= arrives as an array.
    return typeof q === 'string' ? this.index.search(q, { includeSnapshots: include === 'snapshots' }) : [];
  }
}
