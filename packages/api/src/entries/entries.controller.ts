import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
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
    return this.index.links(slug);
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
