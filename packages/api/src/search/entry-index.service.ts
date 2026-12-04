import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import Database from 'better-sqlite3';
import { watch, type FSWatcher } from 'chokidar';
import { mkdirSync, readFileSync } from 'fs';
import * as path from 'path';
import {
  SNIPPET_MATCH_END,
  SNIPPET_MATCH_START,
  SEARCH_RESULT_CAP,
  normaliseTag,
  type EntryLinksDto,
  type FacetCountDto,
  type FacetsDto,
  type EntrySummaryDto,
  type ReferrerDto,
  type SearchResponseDto,
  type SourceEventDto,
} from '@work-diary/shared';
import { ContentRootService } from '../content-root/content-root.service';
import { markdownFiles } from '../content-root/markdown-files';
import { bodyLinks } from './body-links';
import { toMatchQuery } from './match-query';
import { parseEntry, parseUnreadableEntry, type ParsedEntry } from './parse-entry';

// The index is rebuilt on every start, so the schema is simply dropped and recreated.
// Rows are keyed by file path: slugs are meant to be unique, but nothing stops two
// hand-made files (say, two README.md) from sharing a filename.
const SCHEMA = `
  DROP TABLE IF EXISTS entries;
  CREATE TABLE entries (
    id      INTEGER PRIMARY KEY,
    path    TEXT NOT NULL UNIQUE,
    slug    TEXT NOT NULL,
    date    TEXT NOT NULL,
    type    TEXT NOT NULL,
    title   TEXT NOT NULL,
    tags    TEXT NOT NULL, -- JSON array
    tag_keys TEXT NOT NULL, -- JSON array of the tags' normalised names, for filtering
    author  TEXT NOT NULL,
    archived INTEGER NOT NULL, -- 1 for an archived artifact
    snapshot_of TEXT NOT NULL DEFAULT '' -- slug of the artifact a snapshot freezes
  );
  CREATE INDEX entries_snapshot_of ON entries (snapshot_of);

  -- Each row's rowid is the id of its row in entries.
  DROP TABLE IF EXISTS entries_fts;
  CREATE VIRTUAL TABLE entries_fts USING fts5(title, tags, body);

  -- The table refs replaced, which an index from an older version still holds.
  DROP TABLE IF EXISTS links;

  -- References written in frontmatter.
  DROP TABLE IF EXISTS refs;
  CREATE TABLE refs (
    source_path TEXT NOT NULL,
    source_slug TEXT NOT NULL,
    target_slug TEXT NOT NULL,
    kind        TEXT NOT NULL, -- a ReferenceKind
    PRIMARY KEY (source_path, kind, target_slug)
  );
  CREATE INDEX refs_target_slug ON refs (target_slug);

  -- Links written in bodies, snapshots' included: theirs can be broken, though they are no backlinks.
  DROP TABLE IF EXISTS body_links;
  CREATE TABLE body_links (
    source_path TEXT NOT NULL,
    source_slug TEXT NOT NULL,
    target_slug TEXT NOT NULL,
    PRIMARY KEY (source_path, target_slug)
  );
  CREATE INDEX body_links_source_slug ON body_links (source_slug);
  CREATE INDEX body_links_target_slug ON body_links (target_slug);
  CREATE INDEX entries_slug ON entries (slug);
`;

const SUMMARY_FIELDS = [
  'slug',
  'date',
  'type',
  'title',
  'tags',
  'author',
  'archived',
] as const satisfies readonly (keyof EntrySummaryDto)[];
const SUMMARY_COLUMNS = SUMMARY_FIELDS.map((field) => `entries.${field}`).join(', ');

/**
 * What sort of reference an entry's frontmatter makes: one kind for each field that holds them,
 * except that an event's `source-events` have their own. Events are what gets cited, so these are
 * no citations and appear in no traceability view; they only stand in the way of a delete.
 */
type ReferenceKind = 'source-event' | 'source-event-of-event' | 'related-adr' | 'superseded-by';

const IS_SOURCE_EVENT = `refs.kind = '${'source-event' satisfies ReferenceKind}'`;

/** Events and snapshots are no live artifacts. */
const NON_ARTIFACT_TYPES = new Set(['event', 'snapshot']);

/**
 * The references an entry's frontmatter makes. A snapshot makes none: it is a frozen copy whose
 * fields would repeat the live artifact's.
 */
function references(entry: ParsedEntry): [ReferenceKind, string[]][] {
  if (entry.type === 'snapshot') return [];
  return [
    [entry.type === 'event' ? 'source-event-of-event' : 'source-event', entry.sourceEvents],
    ['related-adr', entry.relatedAdrs],
    ['superseded-by', entry.supersededBy],
  ];
}

/** How long after a watcher event a file is read again: longer than chokidar swallows repeats for. */
const RESYNC_DELAY_MS = 100;

const BODY_COLUMN = 2; // position of body in entries_fts
const SNIPPET_TOKENS = 24;

/** What GET /api/search looks for. */
export interface SearchQuery {
  /** Search text: every word must match. */
  q?: string;
  /** Each filter matches an entry carrying any of its values; an entry must match every filter given. */
  type?: string[];
  /** Compared under their normalised names. */
  tags?: string[];
  /** Brings in archived artifacts, which are otherwise left out. */
  includeArchived?: boolean;
  /** Leaves out events, whatever else is asked for. */
  artifactsOnly?: boolean;
  /** Inclusive bounds on the entry's day, YYYY-MM-DD. An undated entry is outside any range. */
  from?: string;
  to?: string;
}

type SummaryRow = Omit<EntrySummaryDto, 'tags' | 'archived'> & { tags: string; archived: number };

function toSummary(row: SummaryRow): EntrySummaryDto {
  return { ...row, tags: JSON.parse(row.tags), archived: row.archived === 1 };
}

const NOT_ARCHIVED = 'entries.archived = 0';

function mostUsedFirst(counts: Map<string, number>): FacetCountDto[] {
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

/** SQLite index over the markdown files in the content root. Derived data: the files are the truth. */
@Injectable()
export class EntryIndexService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(EntryIndexService.name);
  private readonly root: string;
  private readonly db: Database.Database;
  private watcher?: FSWatcher;
  private readonly resyncs = new Map<string, NodeJS.Timeout>();

  constructor(contentRoot: ContentRootService) {
    this.root = contentRoot.getRoot();
    const dir = path.join(this.root, '.work-diary');
    mkdirSync(dir, { recursive: true });
    this.db = new Database(path.join(dir, 'index.db'));
    // Here, not in a lifecycle hook: first-run seeding indexes entries from its onModuleInit.
    this.db.transaction(() => this.db.exec(SCHEMA)).immediate();
  }

  /** Indexes what is already on disk, before the API starts listening. */
  async onApplicationBootstrap(): Promise<void> {
    for await (const file of markdownFiles(this.root)) {
      this.syncFile(file);
    }
    await this.startWatching();
  }

  async onModuleDestroy(): Promise<void> {
    await this.watcher?.close();
    for (const timer of this.resyncs.values()) clearTimeout(timer);
    this.resyncs.clear();
    this.db.close();
  }

  /**
   * Makes the index match the file on disk, including when the file is gone. Synchronous
   * on purpose: with no gap between reading and writing, an overlapping request cannot
   * leave older content, or a deleted entry, in the index.
   */
  syncFile(file: string): void {
    const entry = this.readEntry(file);
    const indexPath = this.toIndexPath(file);
    this.db.transaction(() => {
      this.deleteRows(indexPath);
      if (entry) this.insertRows(indexPath, entry);
    })();
  }

  /**
   * Keeps the index in step with .md files changed outside the app. Dot-directories and
   * node_modules are skipped, as at startup, and symlinks are not followed out of the root.
   * Resolves once the watcher is ready, so no change made after startup is missed.
   */
  private startWatching(): Promise<void> {
    const isMarkdown = (file: string) => file.endsWith('.md');
    const onMarkdownEvent = (file: string) => {
      if (!isMarkdown(file)) return;
      this.syncIfOpen(file);
      this.resyncLater(file);
    };
    const watcher = watch(this.root, {
      ignoreInitial: true,
      followSymlinks: false,
      ignored: (file: string) =>
        path
          .relative(this.root, file)
          .split(path.sep)
          .some((part) => part.startsWith('.') || part === 'node_modules'),
    });
    watcher.on('add', onMarkdownEvent).on('change', onMarkdownEvent).on('unlink', onMarkdownEvent);
    this.watcher = watcher;
    // An error before ready must not leave startup hanging: log it and carry on unwatched.
    return new Promise((resolve) => {
      watcher.once('ready', () => resolve());
      watcher.on('error', (err) => {
        this.logger.warn(`File watcher error: ${err}`);
        resolve();
      });
    });
  }

  /**
   * chokidar reports a file's first change and drops those that closely follow, so the read an
   * event triggers can see older or half-written content with no later event to correct it.
   */
  private resyncLater(file: string): void {
    clearTimeout(this.resyncs.get(file));
    this.resyncs.set(
      file,
      setTimeout(() => {
        this.resyncs.delete(file);
        this.syncIfOpen(file);
      }, RESYNC_DELAY_MS),
    );
  }

  /** A late event can arrive while the app is shutting down and the database is closed. */
  private syncIfOpen(file: string): void {
    if (!this.db.open) return;
    try {
      this.syncFile(file);
    } catch (err) {
      this.logger.warn(`Not re-indexed, cannot sync ${file}: ${err}`);
    }
  }

  /**
   * All entries but snapshots, which belong to their artifact alone, newest first. Archived
   * artifacts are among them only if asked for.
   */
  list(includeArchived = false): EntrySummaryDto[] {
    const rows = this.db
      .prepare(
        `SELECT ${SUMMARY_COLUMNS} FROM entries
         WHERE entries.type != 'snapshot' ${includeArchived ? '' : `AND ${NOT_ARCHIVED}`}
         ORDER BY date DESC, slug DESC`,
      )
      .all() as SummaryRow[];
    return rows.map(toSummary);
  }

  /**
   * Every tag and type in use outside snapshots and archived artifacts, with how many entries carry
   * it, most used first.
   */
  facets(): FacetsDto {
    const rows = this.db
      .prepare(`SELECT type, tags FROM entries WHERE type != 'snapshot' AND ${NOT_ARCHIVED}`)
      .all() as Pick<SummaryRow, 'type' | 'tags'>[];
    const tags = new Map<string, number>();
    const types = new Map<string, number>();
    const count = (counts: Map<string, number>, values: Iterable<string>) => {
      for (const value of new Set(values)) {
        if (value !== '') counts.set(value, (counts.get(value) ?? 0) + 1);
      }
    };
    for (const row of rows) {
      count(tags, (JSON.parse(row.tags) as string[]).map(normaliseTag));
      count(types, [row.type]);
    }
    return { tags: mostUsedFirst(tags), types: mostUsedFirst(types) };
  }

  /** The snapshots of the artifact with this slug, newest first. */
  snapshotsOf(slug: string): EntrySummaryDto[] {
    const rows = this.db
      .prepare(
        `SELECT ${SUMMARY_COLUMNS} FROM entries
         WHERE entries.type = 'snapshot' AND entries.snapshot_of = ?
         ORDER BY date DESC, slug DESC`,
      )
      .all(slug) as SummaryRow[];
    return rows.map(toSummary);
  }

  /**
   * The other entries that refer to the one with this slug, in frontmatter or by a body link,
   * newest first. Snapshots are not among them: a frozen copy holds nothing back.
   */
  referrersOf(slug: string): EntrySummaryDto[] {
    const rows = this.db
      .prepare(
        `SELECT ${SUMMARY_COLUMNS} FROM entries
         WHERE entries.path IN (
           SELECT source_path FROM refs WHERE target_slug = @slug AND source_slug != @slug
           UNION
           SELECT source_path FROM body_links WHERE target_slug = @slug AND source_slug != @slug
         )
         AND entries.type != 'snapshot'
         ORDER BY entries.date DESC, entries.slug DESC`,
      )
      .all({ slug }) as SummaryRow[];
    return rows.map(toSummary);
  }

  /** The files of the snapshots of the artifact with this slug, wherever they are. */
  snapshotFiles(slug: string): string[] {
    const paths = this.db
      .prepare(`SELECT path FROM entries WHERE type = 'snapshot' AND snapshot_of = ? AND slug != ?`)
      .pluck()
      .all(slug, slug) as string[];
    return paths.map((indexPath) => path.join(this.root, indexPath));
  }

  /**
   * Entries matching the search text and every filter, at most SEARCH_RESULT_CAP of them, with how
   * many matched in all: ranked by BM25 when there is text, newest first when there are only
   * filters. With neither, nothing matches. Snapshots never match, and archived artifacts only if
   * asked for.
   */
  search(query: SearchQuery): SearchResponseDto {
    const match = query.q === undefined ? undefined : toMatchQuery(query.q);
    const conditions: string[] = [`entries.type != 'snapshot'`];
    const params: Record<string, unknown> = {};

    if (!query.includeArchived) conditions.push(NOT_ARCHIVED);
    if (query.type?.length) {
      conditions.push(`entries.type IN (SELECT value FROM json_each(@type))`);
      params.type = JSON.stringify(query.type);
    }
    // Narrows a search without asking for anything itself, so it does not count as a filter below.
    if (query.artifactsOnly) {
      conditions.push(`entries.type NOT IN (SELECT value FROM json_each(@notArtifacts))`);
      params.notArtifacts = JSON.stringify([...NON_ARTIFACT_TYPES]);
    }
    if (query.tags?.length) {
      conditions.push(
        `EXISTS (SELECT 1 FROM json_each(entries.tag_keys) WHERE value IN (SELECT value FROM json_each(@tags)))`,
      );
      params.tags = JSON.stringify(query.tags.map(normaliseTag));
    }
    if (query.from || query.to) conditions.push(`entries.date != ''`);
    if (query.from) {
      conditions.push(`substr(entries.date, 1, 10) >= @from`);
      params.from = query.from;
    }
    if (query.to) {
      conditions.push(`substr(entries.date, 1, 10) <= @to`);
      params.to = query.to;
    }
    const filtered = Boolean(query.type?.length || query.tags?.length || query.from || query.to);
    if (match === undefined && !filtered) return { items: [], total: 0 };

    let from: string;
    let select: string;
    let order: string;
    if (match === undefined) {
      from = 'FROM entries';
      select = `${SUMMARY_COLUMNS}, '' AS snippet`;
      order = 'entries.date DESC, entries.slug DESC';
    } else {
      from = 'FROM entries_fts JOIN entries ON entries.id = entries_fts.rowid';
      conditions.unshift('entries_fts MATCH @match');
      params.match = match;
      select = `${SUMMARY_COLUMNS},
        snippet(entries_fts, ${BODY_COLUMN}, @start, @end, '…', ${SNIPPET_TOKENS}) AS snippet`;
      order = 'bm25(entries_fts), entries.date DESC';
    }
    const where = `${from} WHERE ${conditions.join(' AND ')}`;

    // FTS5's bm25() and snippet() cannot share a query with a window function, so the count is its own.
    const total = this.db.prepare(`SELECT COUNT(*) ${where}`).pluck().get(params) as number;
    if (match !== undefined) Object.assign(params, { start: SNIPPET_MATCH_START, end: SNIPPET_MATCH_END });
    const rows = this.db
      .prepare(`SELECT ${select} ${where} ORDER BY ${order} LIMIT ${SEARCH_RESULT_CAP}`)
      .all(params) as (SummaryRow & { snippet: string })[];
    return { items: rows.map((row) => ({ ...toSummary(row), snippet: row.snippet })), total };
  }

  /**
   * The links of the entry with this slug, or undefined if there is no such entry: what its
   * `source-events` cite, who cites or links to it, and which of its own links are broken.
   * A cited slug with no file is reported as not found rather than dropped.
   */
  links(slug: string): EntryLinksDto | undefined {
    if (this.typeOf(slug) === undefined) return undefined;
    const cited = this.db
      .prepare(`SELECT target_slug FROM refs WHERE source_slug = ? AND ${IS_SOURCE_EVENT} ORDER BY rowid`)
      .pluck()
      .all(slug) as string[];
    const findCited = this.db.prepare(
      'SELECT slug, title, date FROM entries WHERE slug = ? ORDER BY path LIMIT 1',
    );
    const sourceEvents = cited.map((eventSlug): SourceEventDto => {
      const found = findCited.get(eventSlug) as Pick<EntrySummaryDto, 'slug' | 'title' | 'date'> | undefined;
      return found ? { found: true, ...found } : { found: false, slug: eventSlug };
    });

    // The UNION lists a document once, however many ways it refers here.
    const referencedIn = (
      this.db
        .prepare(
          `SELECT ${SUMMARY_COLUMNS},
             EXISTS (
               SELECT 1 FROM refs WHERE source_path = entries.path AND target_slug = @slug AND ${IS_SOURCE_EVENT}
             ) AS cites
           FROM entries
           WHERE entries.path IN (
             SELECT source_path FROM refs WHERE target_slug = @slug AND ${IS_SOURCE_EVENT}
             UNION
             SELECT source_path FROM body_links WHERE target_slug = @slug AND source_slug != @slug
           )
           AND entries.type != 'snapshot'
           ORDER BY entries.date DESC, entries.slug DESC`,
        )
        .all({ slug }) as (SummaryRow & { cites: number })[]
    ).map(({ cites, ...row }): ReferrerDto => ({ ...toSummary(row), cites: cites === 1 }));

    const brokenLinks = this.db
      .prepare(
        `SELECT DISTINCT target_slug FROM body_links
         WHERE source_slug = ? AND NOT EXISTS (SELECT 1 FROM entries WHERE slug = target_slug)`,
      )
      .pluck()
      .all(slug) as string[];

    return { sourceEvents, referencedIn, brokenLinks };
  }

  /** The type of the entry with this slug ('' if its file gives none), or undefined if there is no such entry. */
  typeOf(slug: string): string | undefined {
    return this.db.prepare('SELECT type FROM entries WHERE slug = ? ORDER BY path LIMIT 1').pluck().get(slug) as
      | string
      | undefined;
  }

  /** One bad file must not stop the API from starting. */
  private readEntry(file: string): ParsedEntry | undefined {
    let raw: string;
    try {
      raw = readFileSync(file, 'utf-8');
    } catch (err) {
      if (!(err instanceof Error && 'code' in err && err.code === 'ENOENT')) {
        this.logger.warn(`Not indexed, cannot read ${file}: ${err}`);
      }
      return undefined;
    }

    try {
      return parseEntry(file, raw);
    } catch (err) {
      this.logger.warn(`Indexed without frontmatter, cannot parse ${file}: ${err}`);
      return parseUnreadableEntry(file, raw);
    }
  }

  private insertRows(indexPath: string, entry: ParsedEntry): void {
    // A snapshot's tags are not in use: indexed without them, they reach no facet or tag filter.
    const tags = entry.type === 'snapshot' ? [] : entry.tags;
    const { lastInsertRowid } = this.db
      .prepare(
        `INSERT INTO entries (path, ${SUMMARY_FIELDS.join(', ')}, tag_keys, snapshot_of)
         VALUES (@path, ${SUMMARY_FIELDS.map((field) => `@${field}`).join(', ')}, @tagKeys, @snapshotOf)`,
      )
      .run({
        ...entry,
        path: indexPath,
        tags: JSON.stringify(tags),
        archived: Number(entry.archived),
        tagKeys: JSON.stringify(tags.map(normaliseTag)),
      });

    this.db
      .prepare('INSERT INTO entries_fts (rowid, title, tags, body) VALUES (?, ?, ?, ?)')
      .run(lastInsertRowid, entry.title, tags.join(' '), entry.body);

    const bodyLink = this.db.prepare(
      'INSERT INTO body_links (source_path, source_slug, target_slug) VALUES (?, ?, ?)',
    );
    for (const target of bodyLinks(entry.body)) bodyLink.run(indexPath, entry.slug, target);

    const insertReference = this.db.prepare(
      'INSERT OR IGNORE INTO refs (source_path, source_slug, target_slug, kind) VALUES (?, ?, ?, ?)',
    );
    for (const [kind, targets] of references(entry)) {
      for (const target of targets) insertReference.run(indexPath, entry.slug, target, kind);
    }
  }

  private deleteRows(indexPath: string): void {
    this.db
      .prepare('DELETE FROM entries_fts WHERE rowid IN (SELECT id FROM entries WHERE path = ?)')
      .run(indexPath);
    this.db.prepare('DELETE FROM entries WHERE path = ?').run(indexPath);
    this.db.prepare('DELETE FROM refs WHERE source_path = ?').run(indexPath);
    this.db.prepare('DELETE FROM body_links WHERE source_path = ?').run(indexPath);
  }

  /** The key rows are stored under: relative to the content root, with forward slashes. */
  private toIndexPath(file: string): string {
    return path.relative(this.root, file).split(path.sep).join('/');
  }
}
