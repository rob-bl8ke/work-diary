import { Controller, Get, Query } from '@nestjs/common';
import type { SearchResponseDto } from '@work-diary/shared';
import { asksForArchived } from './archived-param';
import { EntryIndexService } from './entry-index.service';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The non-blank values of a query param: a repeated param arrives as an array. */
function queryValues(value: unknown): string[] {
  return [value].flat().filter((v): v is string => typeof v === 'string' && v !== '');
}

/** A date bound, if the param holds a YYYY-MM-DD day; anything else sets no bound. */
function dayBound(value: unknown): string | undefined {
  return queryValues(value).find((v) => DAY.test(v));
}

@Controller('search')
export class SearchController {
  constructor(private readonly index: EntryIndexService) {}

  /** Search text and filters together, e.g. /api/search?q=retry&type=adr&tags=ops&tags=kafka. */
  @Get()
  search(@Query() params: Record<string, unknown>): SearchResponseDto {
    return this.index.search({
      // A repeated ?q= arrives as an array, which is no search text.
      q: typeof params.q === 'string' ? params.q : undefined,
      type: queryValues(params.type),
      tags: queryValues(params.tags),
      from: dayBound(params.from),
      to: dayBound(params.to),
      artifactsOnly: params.only === 'artifacts',
      includeArchived: asksForArchived(params.archived),
    });
  }
}
