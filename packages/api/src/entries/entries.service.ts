import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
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

type SourceEventChange = { add: string } | { remove: string };

const yamlScalar = (value: string) => (/^[\w.-]+$/.test(value) ? value : JSON.stringify(value));

/**
 * Applies `change` to the `source-events` block list in the raw frontmatter, or returns null
 * when the field has a shape that cannot be spliced (flow list, scalar, no frontmatter).
 */
function spliceSourceEvents(raw: string, current: unknown, change: SourceEventChange): string | null {
  const match = /^---[ \t]*(\r?\n)([\s\S]*?)(\r?\n)---/.exec(raw);
  if (!match) return null;
  const [whole, eol, frontmatter, closingEol] = match;
  const lines = frontmatter.split(/\r?\n/);
  const start = lines.findIndex((l) => /^source-events:[ \t]*$/.test(l));

  if (start === -1) {
    if ('remove' in change || current !== undefined) return null;
    lines.push('source-events:', `  - ${yamlScalar(change.add)}`);
  } else {
    let end = start + 1;
    while (end < lines.length && /^\s*-(\s|$)/.test(lines[end])) end++;
    if ('add' in change) {
      const indent = end > start + 1 ? /^\s*/.exec(lines[end - 1])![0] : '  ';
      lines.splice(end, 0, `${indent}- ${yamlScalar(change.add)}`);
    } else {
      const items = lines.slice(start + 1, end);
      const kept = items.filter((l) => !itemIs(l, change.remove));
      if (kept.length === items.length) return null;
      lines.splice(start, items.length + 1, ...(kept.length > 0 ? [lines[start], ...kept] : []));
    }
  }
  return `---${eol}${lines.join(eol)}${closingEol}---${raw.slice(whole.length)}`;
}

/** Whether a block-list line holds exactly `value`, quoted or not. */
function itemIs(line: string, value: string): boolean {
  const text = line.replace(/^\s*-\s*/, '').trim();
  return text === value || text === JSON.stringify(value) || text === `'${value}'`;
}

const ANNOTATIONS_HEADING = /^## Annotations[ \t]*$/m;

/** The frozen part of a snapshot body: everything above its `## Annotations` heading. */
function frozenBody(snapshotBody: string): string {
  const match = ANNOTATIONS_HEADING.exec(snapshotBody);
  return (match ? snapshotBody.slice(0, match.index) : snapshotBody).trim();
}

/** What makes a snapshot the snapshot of that artifact at that time; it never changes. */
const FROZEN_FIELDS = ['type', 'snapshot-of', 'snapshot-date'] as const;

/** A snapshot may only gain annotations: its frozen body and the fields that identify it stay as they were. */
function assertSnapshotStaysFrozen(existing: EntryResponseDto, dto: UpdateEntryDto): void {
  const frozenFields = existing.frontmatter as unknown as Record<string, unknown>;
  for (const field of FROZEN_FIELDS) {
    const next = (dto.frontmatter as Record<string, unknown> | undefined)?.[field];
    if (next !== undefined && next !== frozenFields[field]) {
      throw new BadRequestException(`A snapshot's "${field}" cannot be changed`);
    }
  }
  const keepsHeading = !ANNOTATIONS_HEADING.test(existing.body) || ANNOTATIONS_HEADING.test(dto.body);
  if (!keepsHeading || frozenBody(dto.body) !== frozenBody(existing.body)) {
    throw new BadRequestException('A snapshot is frozen: only its Annotations section can be edited');
  }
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

  /**
   * Freezes the artifact as it is now into a `type: snapshot` entry of its own: the live
   * frontmatter and body, verbatim, followed by an empty `## Annotations` section.
   */
  async createSnapshot(slug: string, title: unknown, now: Date = new Date()): Promise<EntryResponseDto> {
    if (typeof title !== 'string' || title.trim() === '') {
      throw new BadRequestException('A snapshot title is required');
    }
    const live = await this.findOne(slug);
    const liveType = live.frontmatter.type;
    if (liveType === 'event' || liveType === 'snapshot') {
      throw new BadRequestException(`A ${liveType} cannot be snapshotted`);
    }

    const base = generateSlug(title.trim(), now);
    const body = `${live.body}

## Annotations
`;
    await fs.mkdir(path.dirname(this.slugToPath(base)), { recursive: true });

    // Same title in the same minute (e.g. two quick restores) must not overwrite the first:
    // 'wx' fails rather than replaces, so concurrent saves cannot clobber each other either.
    for (let n = 1; ; n++) {
      const snapshotSlug = n === 1 ? base : `${base}-${n}`;
      const frontmatter = {
        ...live.frontmatter,
        id: snapshotSlug,
        date: isoDate(now),
        type: 'snapshot',
        title: title.trim(),
        'snapshot-of': slug,
        'snapshot-date': isoDate(now).slice(0, 10),
      } as EntryFrontmatter;
      const filePath = this.slugToPath(snapshotSlug);
      try {
        await fs.writeFile(filePath, stringifyMarkdown(body, frontmatter), { encoding: 'utf-8', flag: 'wx' });
      } catch (err: any) {
        if (err.code === 'EEXIST') continue;
        throw err;
      }
      this.index.syncFile(filePath);
      return { slug: snapshotSlug, frontmatter, body: body.trim() };
    }
  }

  /**
   * Puts a snapshot's frozen content back into its live artifact. The live artifact is
   * snapshotted first ("Pre-restore backup"), so nothing is lost; there is no way to skip that.
   */
  async restoreSnapshot(snapshotSlug: string, now: Date = new Date()): Promise<EntryResponseDto> {
    const snapshot = await this.findOne(snapshotSlug);
    const fm = snapshot.frontmatter;
    if (fm.type !== 'snapshot') throw new BadRequestException(`"${snapshotSlug}" is not a snapshot`);
    const liveSlug = fm['snapshot-of'];
    if (typeof liveSlug !== 'string' || liveSlug === '') {
      throw new BadRequestException(`Snapshot "${snapshotSlug}" does not say what it is of`);
    }
    // Throws 404 before anything is written when the artifact is gone.
    await this.findOne(liveSlug);

    const stamp = isoDate(now).replace('T', ' ');
    await this.createSnapshot(liveSlug, `Pre-restore backup ${stamp}`, now);

    return this.update(liveSlug, {
      frontmatter: { tags: fm.tags, service: fm.service } as Partial<EntryFrontmatter>,
      body: frozenBody(snapshot.body),
    });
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
    if (existing.frontmatter.type === 'snapshot') assertSnapshotStaysFrozen(existing, dto);

    const updatedFrontmatter = {
      ...existing.frontmatter,
      ...dto.frontmatter,
    } as EntryFrontmatter;

    const fileContent = stringifyMarkdown(dto.body, updatedFrontmatter);
    await fs.writeFile(filePath, fileContent, 'utf-8');
    this.index.syncFile(filePath);

    return { slug, frontmatter: updatedFrontmatter, body: dto.body };
  }

  /**
   * Appends `source` to an artifact's `source-events`, adding the field if absent. Already
   * present is a no-op. Where the field is a block list (or missing) only those lines are
   * spliced into the file, so comments, quoting and the body stay byte-for-byte; any other
   * YAML shape is rewritten by the serializer.
   */
  async addSourceEvent(slug: string, source: unknown): Promise<EntryResponseDto> {
    if (typeof source !== 'string' || source.trim() === '') {
      throw new BadRequestException('A source event slug is required');
    }
    return this.changeSourceEvents(slug, { add: source }, (list) =>
      list.includes(source) ? list : [...list, source],
    );
  }

  /** Removes `source` from an artifact's `source-events`; dropping the last one drops the field. */
  async removeSourceEvent(slug: string, source: string): Promise<EntryResponseDto> {
    return this.changeSourceEvents(slug, { remove: source }, (list) => list.filter((s) => s !== source));
  }

  private async changeSourceEvents(
    slug: string,
    change: SourceEventChange,
    next: (list: string[]) => string[],
  ): Promise<EntryResponseDto> {
    const raw = await this.readRaw(slug);
    const parsed = parseMarkdown(raw);
    if (parsed.data['type'] === 'event') {
      throw new BadRequestException('Events are immutable and cannot cite source events');
    }
    const current = parsed.data['source-events'];
    const before: string[] = Array.isArray(current) ? current : [];
    const after = next(before);

    if (after.length !== before.length) {
      const { 'source-events': _old, ...rest } = parsed.data;
      const data = after.length > 0 ? { ...parsed.data, 'source-events': after } : rest;
      const filePath = this.slugToPath(slug);
      const written = spliceSourceEvents(raw, current, change) ?? stringifyMarkdown(parsed.content, data);
      await fs.writeFile(filePath, written, 'utf-8');
      this.index.syncFile(filePath);
      parsed.data = data;
    }
    return { slug, frontmatter: parsed.data as EntryFrontmatter, body: parsed.content.trim() };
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
