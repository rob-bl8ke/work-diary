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
  Query,
} from '@nestjs/common';
import type { CreateEntryDto, UpdateEntryDto, UpdateGuidanceDto, UpdateTagsDto } from '@work-diary/shared';
import { EntriesService } from './entries.service';
import { EntryIndexService } from '../search/entry-index.service';
import { asksForArchived } from '../search/archived-param';

@Controller('entries')
export class EntriesController {
  constructor(
    private readonly entries: EntriesService,
    private readonly index: EntryIndexService,
  ) {}

  /** Archived artifacts are listed only with ?archived=include. */
  @Get()
  findAll(@Query('archived') archived?: unknown) {
    return this.index.list(asksForArchived(archived));
  }

  @Post()
  create(@Body() dto: CreateEntryDto) {
    return this.entries.create(dto);
  }

  @Get(':slug')
  findOne(@Param('slug') slug: string) {
    return this.entries.findOne(slug);
  }

  /** Freezes the artifact into a titled snapshot. */
  @Post(':slug/snapshots')
  createSnapshot(@Param('slug') slug: string, @Body() dto: { title?: unknown }) {
    return this.entries.createSnapshot(slug, dto?.title);
  }

  /** The artifact's snapshots, newest first. */
  @Get(':slug/snapshots')
  async snapshots(@Param('slug') slug: string) {
    await this.entries.findOne(slug);
    return this.index.snapshotsOf(slug);
  }

  /** Restores the snapshot's frozen content into its artifact, after backing the artifact up. */
  @Post(':slug/restore')
  restore(@Param('slug') slug: string) {
    return this.entries.restoreSnapshot(slug);
  }

  /** What the entry cites, what refers to it, and which of its links are broken. */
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

  /** Marks the artifact as finished with but kept. Events and snapshots refuse. */
  @Post(':slug/archive')
  @HttpCode(200)
  archive(@Param('slug') slug: string) {
    return this.entries.setArchived(slug, true);
  }

  @Post(':slug/unarchive')
  @HttpCode(200)
  unarchive(@Param('slug') slug: string) {
    return this.entries.setArchived(slug, false);
  }

  /** Changes the entry's tags without rewriting its body. Snapshots refuse. */
  @Put(':slug/tags')
  updateTags(@Param('slug') slug: string, @Body() dto: Partial<UpdateTagsDto>) {
    return this.entries.updateTags(slug, dto?.tags);
  }

  /** Sets or removes what tells Enhance about a note, without rewriting its body. */
  @Put(':slug/guidance')
  setGuidance(@Param('slug') slug: string, @Body() dto: Partial<UpdateGuidanceDto>) {
    return this.entries.setGuidance(slug, dto?.guidance);
  }

  @Put(':slug')
  update(@Param('slug') slug: string, @Body() dto: UpdateEntryDto) {
    return this.entries.update(slug, dto);
  }

  /** What stands in the way of deleting the entry, and how many snapshots would go with it. */
  @Get(':slug/delete-check')
  checkDelete(@Param('slug') slug: string) {
    return this.entries.checkDelete(slug);
  }

  /** Deletes the entry and its snapshots. Answers 409 with the referrers while there are any. */
  @Delete(':slug')
  @HttpCode(204)
  remove(@Param('slug') slug: string) {
    return this.entries.remove(slug);
  }
}
