import { Injectable, NotFoundException } from '@nestjs/common';
import * as fs from 'fs/promises';
import * as path from 'path';
import type {
  CreateEntryDto,
  UpdateEntryDto,
  EntryResponseDto,
  EntryFrontmatter,
  BaseFrontmatter,
} from '@work-diary/shared';
import { ContentRootService } from '../content-root/content-root.service';
import { parseMarkdown, stringifyMarkdown } from '../content-root/frontmatter';
import { EntryIndexService } from '../search/entry-index.service';

function padded(n: number): string {
  return String(n).padStart(2, '0');
}

function dateParts(now: Date) {
  return {
    year: now.getFullYear(),
    month: padded(now.getMonth() + 1),
    day: padded(now.getDate()),
    hours: padded(now.getHours()),
    minutes: padded(now.getMinutes()),
  };
}

function toSlug(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function generateSlug(title: string, now: Date): string {
  const { year, month, day, hours, minutes } = dateParts(now);
  return `${year}-${month}-${day}T${hours}${minutes}-${toSlug(title)}`;
}

function isoDate(now: Date): string {
  const { year, month, day, hours, minutes } = dateParts(now);
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

/**
 * A slug is a filename stem. A separator or a leading dot could name a file outside the
 * vault, and no filename holds a NUL.
 */
function isPlainSlug(slug: string): boolean {
  return !slug.startsWith('.') && !['/', path.win32.sep, '\0'].some((c) => slug.includes(c));
}

function entryNotFound(slug: string): NotFoundException {
  return new NotFoundException(`Entry "${slug}" not found`);
}

/** Server-side overrides, not reachable through the HTTP API. */
export interface CreateOptions {
  /** Creation time; defaults to the current time. */
  now?: Date;
  /** Text the slug is derived from; defaults to the title. */
  slugTitle?: string;
}

@Injectable()
export class EntriesService {
  constructor(
    private readonly contentRoot: ContentRootService,
    private readonly index: EntryIndexService,
  ) {}

  async create(dto: CreateEntryDto, options: CreateOptions = {}): Promise<EntryResponseDto> {
    const now = options.now ?? new Date();
    const slug = generateSlug(options.slugTitle ?? dto.title, now);
    const filePath = this.slugToPath(slug);

    await fs.mkdir(path.dirname(filePath), { recursive: true });

    const base: BaseFrontmatter = {
      id: slug,
      date: isoDate(now),
      type: dto.type,
      title: dto.title,
      tags: dto.tags ?? [],
      service: dto.service ?? '',
      author: dto.author ?? '',
    };

    const extra: Record<string, unknown> = {};
    if (dto.status !== undefined) extra['status'] = dto.status;
    if (dto['source-events'] !== undefined) extra['source-events'] = dto['source-events'];
    if (dto['related-adrs'] !== undefined) extra['related-adrs'] = dto['related-adrs'];
    if (dto['decision-date'] !== undefined) extra['decision-date'] = dto['decision-date'];
    if (dto['superseded-by'] !== undefined) extra['superseded-by'] = dto['superseded-by'];
    if (dto['snapshot-of'] !== undefined) extra['snapshot-of'] = dto['snapshot-of'];
    if (dto['snapshot-date'] !== undefined) extra['snapshot-date'] = dto['snapshot-date'];

    const frontmatter = { ...base, ...extra } as EntryFrontmatter;
    const body = dto.body ?? '';
    const fileContent = stringifyMarkdown(body, frontmatter);

    await fs.writeFile(filePath, fileContent, 'utf-8');
    this.index.syncFile(filePath);

    return { slug, frontmatter, body };
  }

  /** The entry's file exactly as written, whether or not its frontmatter can be parsed. */
  async readRaw(slug: string): Promise<string> {
    try {
      return await fs.readFile(this.slugToPath(slug), 'utf-8');
    } catch (err: any) {
      if (err.code === 'ENOENT') {
        throw entryNotFound(slug);
      }
      throw err;
    }
  }

  async findOne(slug: string): Promise<EntryResponseDto> {
    const parsed = parseMarkdown(await this.readRaw(slug));
    const body = parsed.content.trim();
    return { slug, frontmatter: parsed.data as EntryFrontmatter, body };
  }

  async update(slug: string, dto: UpdateEntryDto): Promise<EntryResponseDto> {
    const existing = await this.findOne(slug);
    const filePath = this.slugToPath(slug);

    const updatedFrontmatter = {
      ...existing.frontmatter,
      ...dto.frontmatter,
    } as EntryFrontmatter;

    const fileContent = stringifyMarkdown(dto.body, updatedFrontmatter);
    await fs.writeFile(filePath, fileContent, 'utf-8');
    this.index.syncFile(filePath);

    return { slug, frontmatter: updatedFrontmatter, body: dto.body };
  }

  async remove(slug: string): Promise<void> {
    const filePath = this.slugToPath(slug);

    try {
      await fs.unlink(filePath);
    } catch (err: any) {
      if (err.code === 'ENOENT') {
        throw entryNotFound(slug);
      }
      throw err;
    }
    this.index.syncFile(filePath);
  }

  /** Every file access by slug goes through here. A slug that is not plain names no entry. */
  private slugToPath(slug: string): string {
    if (!isPlainSlug(slug)) throw entryNotFound(slug);
    const root = this.contentRoot.getRoot();
    const year = slug.substring(0, 4);
    const month = slug.substring(5, 7);
    return path.join(root, year, month, `${slug}.md`);
  }
}
