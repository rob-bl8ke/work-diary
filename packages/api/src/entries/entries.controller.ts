import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import type { CreateEntryDto, UpdateEntryDto } from '@work-diary/shared';
import { EntriesService } from './entries.service';
import { EntryIndexService } from '../search/entry-index.service';

@Controller('entries')
export class EntriesController {
  constructor(
    private readonly entries: EntriesService,
    private readonly index: EntryIndexService,
  ) {}

  @Get()
  findAll() {
    return this.index.list();
  }

  @Post()
  create(@Body() dto: CreateEntryDto) {
    return this.entries.create(dto);
  }

  @Get(':slug')
  findOne(@Param('slug') slug: string) {
    return this.entries.findOne(slug);
  }

  /** Source events cited by the entry, and artifacts that cite it. */
  @Get(':slug/links')
  links(@Param('slug') slug: string) {
    const links = this.index.links(slug);
    if (!links) throw new NotFoundException(`No entry with slug ${slug}`);
    return links;
  }

  /** Cites an event from the artifact's frontmatter; citing it twice changes nothing. */
  @Post(':slug/source-events')
  addSourceEvent(@Param('slug') slug: string, @Body() dto: { slug?: unknown }) {
    return this.entries.addSourceEvent(slug, dto?.slug);
  }

  /** Uncites an event, e.g. one linked in error; not citing it already changes nothing. */
  @Delete(':slug/source-events/:eventSlug')
  removeSourceEvent(@Param('slug') slug: string, @Param('eventSlug') eventSlug: string) {
    return this.entries.removeSourceEvent(slug, eventSlug);
  }

  @Put(':slug')
  update(@Param('slug') slug: string, @Body() dto: UpdateEntryDto) {
    return this.entries.update(slug, dto);
  }

  @Delete(':slug')
  @HttpCode(204)
  remove(@Param('slug') slug: string) {
    return this.entries.remove(slug);
  }
}
