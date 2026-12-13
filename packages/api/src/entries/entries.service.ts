import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import * as fs from 'fs/promises';
import * as path from 'path';
import { isDeepStrictEqual } from 'util';
import type {
  CreateEntryDto,
  UpdateEntryDto,
  EntryResponseDto,
  EntryFrontmatter,
  BaseFrontmatter,
  StarterFrontmatter,
  DeleteBlockedDto,
  DeleteCheckDto,
} from '@work-diary/shared';
import { ASSETS_FOLDER, DELIMITER_FIELDS, GUIDANCE_FIELD, delimiterProblem, guidanceOf, isArchivable, isArchived, isGuided, isUnsetDelimiter, reconcileTags, tagText, toTagList } from '@work-diary/shared';
import { ContentRootService } from '../content-root/content-root.service';
import { parseMarkdown, stringifyMarkdown } from '../content-root/frontmatter';
import { EntryIndexService } from '../search/entry-index.service';
import { toList } from '../search/parse-entry';
import { copyLinkedAssets } from './asset-files';
import { kebabName } from './file-names';
import { imagesUsedOnlyBy } from './unused-images';
import { spliceArchived, spliceGuidance, spliceSourceEvents, spliceTags, type SourceEventChange } from './frontmatter-splice';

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

function generateSlug(title: string, now: Date): string {
  const { year, month, day, hours, minutes } = dateParts(now);
  return `${year}-${month}-${day}T${hours}${minutes}-${kebabName(title) || 'untitled'}`;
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

const SNAPSHOT_TAGS_FROZEN = "A snapshot's tags cannot be changed";

const ANNOTATIONS_HEADING = /^## Annotations[ \t]*$/m;

/** The frozen part of a snapshot body: everything above its `## Annotations` heading. */
function frozenBody(snapshotBody: string): string {
  const match = ANNOTATIONS_HEADING.exec(snapshotBody);
  return (match ? snapshotBody.slice(0, match.index) : snapshotBody).trim();
}

/** What makes a snapshot the snapshot of that artifact at that time; it never changes. */
const FROZEN_FIELDS = ['type', 'snapshot-of', 'snapshot-date'] as const;

/** The types that may set delimiters: a template, and a snapshot, which keeps those its body was written with. */
const DELIMITED_TYPES: readonly unknown[] = ['template', 'snapshot'];

/** Frontmatter read as written: a hand-written file may hold anything in any field. */
type Fields = Record<string, unknown>;

function withoutField(fields: object, field: string): Fields {
  const { [field]: _dropped, ...rest } = fields as Fields;
  return rest;
}

/** An archived artifact is read-only: it is changed only once it is unarchived. */
function assertNotArchived(slug: string, frontmatter: Parameters<typeof isArchived>[0]): void {
  if (isArchived(frontmatter)) {
    throw new ConflictException(`"${slug}" is archived: unarchive it to change it`);
  }
}

const setsDelimiters = (fields: Fields) => DELIMITER_FIELDS.some((field) => !isUnsetDelimiter(fields[field]));

/** `frontmatter` without those of the delimiter fields in `fields` that hold nothing. */
function dropUnsetDelimiters(frontmatter: Fields, fields: readonly string[] = DELIMITER_FIELDS): Fields {
  const kept = { ...frontmatter };
  for (const field of fields) {
    if (isUnsetDelimiter(kept[field])) delete kept[field];
  }
  return kept;
}

/**
 * Refuses a request that would give delimiters to a type that has none, or leave a pair that
 * cannot be used. `next` is the frontmatter as it would be written. A file that already holds
 * either, written by hand, can still be edited by a request that leaves them alone.
 */
function assertDelimitersAllowed(next: Fields, requested: Fields, retyped: boolean): void {
  if (DELIMITED_TYPES.includes(next['type'])) {
    const named = DELIMITER_FIELDS.some((field) => requested[field] !== undefined);
    const problem = named ? delimiterProblem(next['delimiter-prefix'], next['delimiter-suffix']) : undefined;
    if (problem) throw new BadRequestException(problem);
  } else if (setsDelimiters(requested) || (retyped && setsDelimiters(next))) {
    throw new BadRequestException('Only a template can set delimiters');
  }
}

/** A snapshot may only gain annotations: its frozen body, its tags and the fields that identify it or read its body stay as they were. */
function assertSnapshotStaysFrozen(existing: EntryResponseDto, dto: UpdateEntryDto): void {
  const frozenFields = existing.frontmatter as unknown as Fields;
  for (const field of FROZEN_FIELDS) {
    const next = (dto.frontmatter as Fields | undefined)?.[field];
    if (next !== undefined && next !== frozenFields[field]) {
      throw new BadRequestException(`A snapshot's "${field}" cannot be changed`);
    }
  }
  for (const field of DELIMITER_FIELDS) {
    const next = (dto.frontmatter as Fields | undefined)?.[field];
    // Sent empty means removed, which changes nothing where there was none.
    const same = isUnsetDelimiter(next) ? isUnsetDelimiter(frozenFields[field]) : next === frozenFields[field];
    if (next !== undefined && !same) throw new BadRequestException(`A snapshot's "${field}" cannot be changed`);
  }
  const nextTags = dto.frontmatter?.tags;
  if (nextTags !== undefined && !isDeepStrictEqual(nextTags, frozenFields['tags'])) {
    throw new BadRequestException(SNAPSHOT_TAGS_FROZEN);
  }
  const keepsHeading = !ANNOTATIONS_HEADING.test(existing.body) || ANNOTATIONS_HEADING.test(dto.body);
  if (!keepsHeading || frozenBody(dto.body) !== frozenBody(existing.body)) {
    throw new BadRequestException('A snapshot is frozen: only its Annotations section can be edited');
  }
}

function toResponse(slug: string, frontmatter: EntryFrontmatter, body: string): EntryResponseDto {
  return { slug, frontmatter, body, archived: isArchived(frontmatter) };
}

/** Server-side overrides, not reachable through the HTTP API. */
export interface CreateOptions {
  /** Creation time; defaults to the current time. */
  now?: Date;
  /** Text the slug is derived from; defaults to the title. */
  slugTitle?: string;
  /** The entry's own guidance; a create request can only get it from a starter. */
  guidance?: string;
}

@Injectable()
export class EntriesService {
  private readonly logger = new Logger(EntriesService.name);

  constructor(
    private readonly contentRoot: ContentRootService,
    private readonly index: EntryIndexService,
  ) {}

  async create(dto: CreateEntryDto, options: CreateOptions = {}): Promise<EntryResponseDto> {
    const now = options.now ?? new Date();
    const starter = dto.starter === undefined ? undefined : await this.readStarter(dto.type, dto.starter);
    const starterTags = toTagList(starter?.frontmatter.tags);
    const base: Omit<BaseFrontmatter, 'id'> = {
      date: isoDate(now),
      type: dto.type,
      title: dto.title,
      // A starter's tags keep their spelling; those sent are normalised and merged into them.
      tags: reconcileTags(starterTags, [...starterTags, ...toTagList(dto.tags)]),
      author: dto.author ?? '',
    };

    const extra: Record<string, unknown> = {};
    if (dto.status !== undefined) extra['status'] = dto.status;
    if (dto['source-events'] !== undefined) extra['source-events'] = dto['source-events'];
    if (dto['snapshot-of'] !== undefined) extra['snapshot-of'] = dto['snapshot-of'];
    if (dto['snapshot-date'] !== undefined) extra['snapshot-date'] = dto['snapshot-date'];
    for (const field of DELIMITER_FIELDS) {
      if (!isUnsetDelimiter(dto[field])) extra[field] = dto[field];
    }
    assertDelimitersAllowed({ type: dto.type, ...extra }, extra, false);
    const guidance = options.guidance ?? starter?.frontmatter[GUIDANCE_FIELD];
    if (guidance !== undefined) extra[GUIDANCE_FIELD] = guidance;

    const baseSlug = generateSlug(options.slugTitle ?? dto.title, now);
    // Only a starter's own body brings its images: one that was sent was written for the new entry.
    const body =
      dto.body ?? (starter === undefined ? '' : await this.bodyCopiedTo(starter.body, starter.slug, baseSlug));
    const { slug, frontmatter } = await this.writeNew(
      baseSlug,
      body,
      (id) => ({ id, ...base, ...extra }) as EntryFrontmatter,
    );

    return toResponse(slug, frontmatter, body);
  }

  /** The starter a new entry is to be made from, refused unless it can be. */
  private async readStarter(
    type: string,
    slug: unknown,
  ): Promise<{ slug: string; frontmatter: StarterFrontmatter; body: string }> {
    if (type !== 'note') throw new BadRequestException('Only a note can be created from a starter');
    if (typeof slug !== 'string') throw new BadRequestException('"starter" must be a slug');
    const starter = await this.findOne(slug);
    if (starter.frontmatter.type !== 'starter') throw new BadRequestException(`"${slug}" is not a starter`);
    if (starter.archived) throw new BadRequestException(`"${slug}" is archived: unarchive it to start from it`);
    return { slug, frontmatter: starter.frontmatter, body: starter.body };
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

    const baseSlug = generateSlug(title.trim(), now);
    const body = `${await this.bodyCopiedTo(live.body, slug, baseSlug)}

## Annotations
`;
    const { slug: snapshotSlug, frontmatter } = await this.writeNew(
      baseSlug,
      body,
      (id) =>
        ({
          // A snapshot cannot be archived, even one of an archived artifact.
          ...withoutField(live.frontmatter, 'archived'),
          id,
          date: isoDate(now),
          type: 'snapshot',
          title: title.trim(),
          'snapshot-of': slug,
          'snapshot-date': isoDate(now).slice(0, 10),
        }) as EntryFrontmatter,
    );

    return toResponse(snapshotSlug, frontmatter, body.trim());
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
    const live = await this.findOne(liveSlug);
    // Before the backup: a refused restore leaves nothing behind.
    assertNotArchived(liveSlug, live.frontmatter);

    const stamp = isoDate(now).replace('T', ' ');
    await this.createSnapshot(liveSlug, `Pre-restore backup ${stamp}`, now);

    let restored: Fields = { ...live.frontmatter, tags: fm.tags };
    // The body's placeholders are written in the snapshot's delimiters, or in the defaults if it
    // sets none. Its fields are copied as they are: what a file holds is not judged on the way back.
    if (restored['type'] === 'template') {
      for (const field of DELIMITER_FIELDS) restored[field] = (fm as unknown as Fields)[field];
      restored = dropUnsetDelimiters(restored);
    }
    const body = await this.bodyCopiedTo(frozenBody(snapshot.body), snapshotSlug, liveSlug);
    return this.write(liveSlug, restored as unknown as EntryFrontmatter, body);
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

  /** The absolute path of the entry's file, whether or not its frontmatter can be parsed. */
  async filePathOf(slug: string): Promise<string> {
    await this.readRaw(slug);
    return this.slugToPath(slug);
  }

  /** The folder that holds the images of the entry. */
  async assetsFolderOf(slug: string): Promise<string> {
    return path.join(path.dirname(await this.filePathOf(slug)), ASSETS_FOLDER);
  }

  /** That folder, for adding to it: an archived artifact gains nothing. */
  async assetsFolderForWriting(slug: string): Promise<string> {
    assertNotArchived(slug, (await this.findOne(slug)).frontmatter);
    return this.assetsFolderOf(slug);
  }

  async findOne(slug: string): Promise<EntryResponseDto> {
    const parsed = parseMarkdown(await this.readRaw(slug));
    const body = parsed.content.trim();
    return toResponse(slug, parsed.data as EntryFrontmatter, body);
  }

  async update(slug: string, dto: UpdateEntryDto): Promise<EntryResponseDto> {
    const existing = await this.findOne(slug);
    assertNotArchived(slug, existing.frontmatter);
    const requested = (dto.frontmatter ?? {}) as Fields;
    // A delimiter field sent empty is removed.
    const next = dropUnsetDelimiters(
      { ...existing.frontmatter, ...requested },
      DELIMITER_FIELDS.filter((field) => requested[field] !== undefined),
    );
    if (existing.frontmatter.type === 'snapshot') {
      assertSnapshotStaysFrozen(existing, dto);
    } else {
      assertDelimitersAllowed(next, requested, next['type'] !== existing.frontmatter.type);
    }

    return this.write(slug, next as unknown as EntryFrontmatter, dto.body);
  }

  /**
   * Replaces the entry's tags (see `reconcileTags`), leaving the body alone. Where possible only
   * the `tags` lines of the file change; any other YAML shape is rewritten by the serializer.
   */
  async updateTags(slug: string, requested: unknown): Promise<EntryResponseDto> {
    if (!Array.isArray(requested) || !requested.every((tag) => typeof tag === 'string')) {
      throw new BadRequestException('"tags" must be a list of strings');
    }
    const raw = await this.readRaw(slug);
    const parsed = parseMarkdown(raw);
    if (parsed.data['type'] === 'snapshot') {
      throw new BadRequestException(SNAPSHOT_TAGS_FROZEN);
    }
    assertNotArchived(slug, parsed.data);
    const values: unknown[] = [parsed.data['tags'] ?? []].flat();
    if (values.some((value) => value !== null && value !== '' && tagText(value) === '')) {
      throw new BadRequestException('The "tags" field of this file holds something that is not a tag');
    }
    const current = toTagList(values);
    const next = reconcileTags(current, requested);

    if (!isDeepStrictEqual(next, current)) {
      // A tag that stays keeps the value it had, so one that is not text does not become text.
      const had = new Map(values.map((value) => [tagText(value), value]));
      const data = { ...parsed.data, tags: next.map((tag) => had.get(tag) ?? tag) };
      await this.writeFileText(slug, spliceTags(raw, current, next) ?? stringifyMarkdown(parsed.content, data));
      parsed.data = data;
    }
    return toResponse(slug, parsed.data as EntryFrontmatter, parsed.content.trim());
  }

  /**
   * Archives the artifact, or unarchives it by removing the field; already so is a no-op. Where
   * possible only the `archived` line of the file changes; any other YAML shape is rewritten by
   * the serializer. Its snapshots are left alone.
   */
  async setArchived(slug: string, archived: boolean): Promise<EntryResponseDto> {
    const raw = await this.readRaw(slug);
    const parsed = parseMarkdown(raw);
    if (!isArchivable(parsed.data['type'])) {
      throw new BadRequestException(`A ${parsed.data['type']} cannot be archived`);
    }

    const alreadyThere = archived ? parsed.data['archived'] === true : !('archived' in parsed.data);
    if (!alreadyThere) {
      const data = archived ? { ...parsed.data, archived } : withoutField(parsed.data, 'archived');
      await this.writeFileText(slug, spliceArchived(raw, archived) ?? stringifyMarkdown(parsed.content, data));
      parsed.data = data;
    }
    return toResponse(slug, parsed.data as EntryFrontmatter, parsed.content.trim());
  }

  /**
   * Sets the guidance of a note or starter, or removes it where blank; unchanged is a no-op.
   * Where possible only the `enhance-instruction` lines of the file change; any other YAML shape
   * is rewritten by the serializer.
   */
  async setGuidance(slug: string, requested: unknown): Promise<EntryResponseDto> {
    if (typeof requested !== 'string') throw new BadRequestException('"guidance" must be a string');
    const raw = await this.readRaw(slug);
    const parsed = parseMarkdown(raw);
    if (!isGuided(parsed.data['type'])) {
      throw new BadRequestException('Only a note or a starter has guidance');
    }
    assertNotArchived(slug, parsed.data);
    const guidance = requested.replace(/\r\n?/g, '\n').trim();

    const alreadyThere = guidance === '' ? !(GUIDANCE_FIELD in parsed.data) : guidance === guidanceOf(parsed.data);
    if (!alreadyThere) {
      const data =
        guidance === ''
          ? withoutField(parsed.data, GUIDANCE_FIELD)
          : { ...parsed.data, [GUIDANCE_FIELD]: guidance };
      await this.writeFileText(slug, spliceGuidance(raw, guidance) ?? stringifyMarkdown(parsed.content, data));
      parsed.data = data;
    }
    return toResponse(slug, parsed.data as EntryFrontmatter, parsed.content.trim());
  }

  /**
   * Appends `source` to an artifact's `source-events`, adding the field if absent. Already
   * present is a no-op. An entry that exists and is not an event cannot be cited; a slug with
   * no entry can, as its file may yet arrive. Where the field is a block list (or missing) only those lines are
   * spliced into the file, so comments, quoting and the body stay byte-for-byte; any other
   * YAML shape is rewritten by the serializer.
   */
  async addSourceEvent(slug: string, source: unknown): Promise<EntryResponseDto> {
    if (typeof source !== 'string' || source.trim() === '') {
      throw new BadRequestException('A source event slug is required');
    }
    const sourceType = this.index.typeOf(source);
    if (sourceType !== undefined && sourceType !== 'event') {
      throw new BadRequestException(`"${source}" is not an event`);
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
    assertNotArchived(slug, parsed.data);
    const current = parsed.data['source-events'];
    // A hand-written file may hold a single slug; the index counts that as a citation, so it must survive.
    const before: string[] = Array.isArray(current) ? current : toList(current);
    const after = next(before);

    if (after.length !== before.length) {
      const data =
        after.length > 0 ? { ...parsed.data, 'source-events': after } : withoutField(parsed.data, 'source-events');
      await this.writeFileText(
        slug,
        spliceSourceEvents(raw, current, change) ?? stringifyMarkdown(parsed.content, data),
      );
      parsed.data = data;
    }
    return toResponse(slug, parsed.data as EntryFrontmatter, parsed.content.trim());
  }

  /** What deleting the entry would take with it, and what stands in its way. */
  async checkDelete(slug: string): Promise<DeleteCheckDto> {
    // Only that the file is there: one that cannot be parsed can still be deleted.
    await this.readRaw(slug);
    const referrers = this.index.referrersOf(slug);
    const snapshotCount = this.index.snapshotFiles(slug).length;
    const imageCount = referrers.length > 0 ? 0 : (await this.imagesToRemove(slug)).length;
    return { referrers, snapshotCount, imageCount };
  }

  /**
   * Deletes the entry's file and its snapshots', and the images only they use, unless another
   * entry refers to it.
   */
  async remove(slug: string): Promise<void> {
    await this.readRaw(slug);
    // Found while the files that link them are still there to be read, and before the referrers
    // are asked for, so that reading the diary leaves no gap between that answer and the delete.
    const images = await this.imagesToRemove(slug);
    // Asked again here: a reference may have appeared since any check.
    const referrers = this.index.referrersOf(slug);
    if (referrers.length > 0) {
      const blocked: DeleteBlockedDto = { referrers };
      throw new ConflictException({ message: `"${slug}" cannot be deleted: other entries refer to it`, ...blocked });
    }
    // The entry goes last, so that a delete that fails partway can be asked for again.
    for (const file of this.filesDeletedWith(slug)) {
      await fs.rm(file, { force: true });
      this.index.syncFile(file);
    }
    // After the entries, so that none is ever left without an image it links.
    for (const image of images) {
      await fs.rm(image, { force: true }).catch((err: unknown) => this.logger.warn(`Image kept, cannot remove it: ${err}`));
    }
  }

  private filesDeletedWith(slug: string): string[] {
    return [...this.index.snapshotFiles(slug), this.slugToPath(slug)];
  }

  /** The images a delete of the entry would take with it: none where that cannot be told. */
  private async imagesToRemove(slug: string): Promise<string[]> {
    try {
      return await imagesUsedOnlyBy(this.contentRoot.getRoot(), this.filesDeletedWith(slug));
    } catch (err) {
      this.logger.warn(`Keeping the images of "${slug}", cannot tell which are used elsewhere: ${err}`);
      return [];
    }
  }

  /**
   * `body`, taken from the entry `from`, as the entry `to` is to hold it: the images it links are
   * copied beside `to`, which need not be written yet.
   */
  private bodyCopiedTo(body: string, from: string, to: string): Promise<string> {
    const assetsBeside = (slug: string) => path.join(path.dirname(this.slugToPath(slug)), ASSETS_FOLDER);
    return copyLinkedAssets(body, assetsBeside(from), assetsBeside(to));
  }

  /** Replaces an entry's file. */
  private async write(slug: string, frontmatter: EntryFrontmatter, body: string): Promise<EntryResponseDto> {
    await this.writeFileText(slug, stringifyMarkdown(body, frontmatter));
    return toResponse(slug, frontmatter, body);
  }

  /** Replaces an entry's file with this text, and indexes it. */
  private async writeFileText(slug: string, text: string): Promise<void> {
    const filePath = this.slugToPath(slug);
    await fs.writeFile(filePath, text, 'utf-8');
    this.index.syncFile(filePath);
  }

  /**
   * Writes a new entry file under `baseSlug`, or with `-2`, `-3`, … appended where that slug is
   * taken (same title, same minute). It never replaces a file, even when two writes race.
   */
  private async writeNew(
    baseSlug: string,
    body: string,
    frontmatterFor: (slug: string) => EntryFrontmatter,
  ): Promise<{ slug: string; frontmatter: EntryFrontmatter }> {
    await fs.mkdir(path.dirname(this.slugToPath(baseSlug)), { recursive: true });

    for (let n = 1; ; n++) {
      const slug = n === 1 ? baseSlug : `${baseSlug}-${n}`;
      const frontmatter = frontmatterFor(slug);
      const filePath = this.slugToPath(slug);
      try {
        // 'wx' fails rather than replaces an existing file.
        await fs.writeFile(filePath, stringifyMarkdown(body, frontmatter), { encoding: 'utf-8', flag: 'wx' });
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue;
        throw err;
      }
      this.index.syncFile(filePath);
      return { slug, frontmatter };
    }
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
