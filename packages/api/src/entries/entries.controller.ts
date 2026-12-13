import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { CreateEntryDto, EntryFileDto, UpdateEntryDto, UpdateGuidanceDto, UpdateTagsDto } from '@work-diary/shared';
import { EntriesService } from './entries.service';
import { FileManagerService } from './file-manager.service';
import { ImagesService } from './images.service';
import { EntryIndexService } from '../search/entry-index.service';
import { asksForArchived } from '../search/archived-param';

/** An image is shown, never run: opened by itself, an SVG gets no script and no origin. */
const IMAGE_POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";

/** The names this machine is reached by. */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * For a request that does something on this machine, which no other website may set off. Its page
 * can send a form or plain text unasked, but not JSON or a stream of bytes; one that has pointed its own name here still
 * sends that name; and a browser says when a page of another origin is asking, which holds behind the
 * UI's proxy too.
 */
function assertFromThisApp(req: Request, contentType = 'application/json'): void {
  if (!req.is(contentType)) throw new UnsupportedMediaTypeException(`The request must be ${contentType}`);
  const host = (req.headers.host ?? '').replace(/:\d+$/, '');
  if (!LOOPBACK_HOSTS.has(host)) throw new ForbiddenException('The request must be addressed to this machine');
  // Absent from what is not a browser.
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin') throw new ForbiddenException('The request must come from the app');
}

@Controller('entries')
export class EntriesController {
  constructor(
    private readonly entries: EntriesService,
    private readonly index: EntryIndexService,
    private readonly fileManager: FileManagerService,
    private readonly images: ImagesService,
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

  /** Where the entry's file is. */
  @Get(':slug/file')
  async file(@Param('slug') slug: string): Promise<EntryFileDto> {
    return { path: await this.entries.filePathOf(slug) };
  }

  /** Shows the entry's file in the file manager of the machine the API runs on. */
  @Post(':slug/reveal')
  @HttpCode(204)
  async reveal(@Param('slug') slug: string, @Req() req: Request): Promise<void> {
    assertFromThisApp(req);
    await this.fileManager.reveal(await this.entries.filePathOf(slug));
  }

  /** Saves the image sent as the body beside the entry, under a name made from `?name=`. */
  @Post(':slug/assets')
  addImage(@Param('slug') slug: string, @Query('name') name: unknown, @Req() req: Request) {
    assertFromThisApp(req, 'application/octet-stream');
    return this.images.add(slug, name, req.body);
  }

  /** The images of the entry's folder. */
  @Get(':slug/assets')
  imagesOf(@Param('slug') slug: string) {
    return this.images.list(slug);
  }

  /** Deletes an image of the entry's folder. Answers 409 while any document refers to it. */
  @Delete(':slug/assets/:name')
  @HttpCode(204)
  removeImage(@Param('slug') slug: string, @Param('name') name: string) {
    return this.images.remove(slug, name);
  }

  /** Shows the image in the file manager of the machine the API runs on. */
  @Post(':slug/assets/:name/reveal')
  @HttpCode(204)
  async revealImage(@Param('slug') slug: string, @Param('name') name: string, @Req() req: Request): Promise<void> {
    assertFromThisApp(req);
    await this.fileManager.reveal(await this.images.fileOf(slug, name));
  }

  @Get(':slug/assets/:name')
  async image(
    @Param('slug') slug: string,
    @Param('name') name: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { content, contentType } = await this.images.read(slug, name);
    res.setHeader('Content-Security-Policy', IMAGE_POLICY);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(content, { type: contentType, length: content.length });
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
