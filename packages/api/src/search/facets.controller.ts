import { Controller, Get } from '@nestjs/common';
import type { FacetsDto } from '@work-diary/shared';
import { EntryIndexService } from './entry-index.service';

/** The tags and types in use, for suggestions and filter options without the full entry list. */
@Controller('facets')
export class FacetsController {
  constructor(private readonly index: EntryIndexService) {}

  @Get()
  facets(): FacetsDto {
    return this.index.facets();
  }
}
