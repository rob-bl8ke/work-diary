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
  type EntryLinksDto,
  type EntrySummaryDto,
  type SearchResultDto,
  type SourceEventDto,
} from '@work-diary/shared';
import { ContentRootService } from '../content-root/content-root.service';
import { markdownFiles } from '../content-root/markdown-files';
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
    service TEXT NOT NULL, -- JSON string or array
    author  TEXT NOT NULL,
    snapshot_of TEXT NOT NULL DEFAULT '' -- slug of the artifact a snapshot freezes
  );
  CREATE INDEX entries_snapshot_of ON entries (snapshot_of);

  -- Each row's rowid is the id of its row in entries.
  DROP TABLE IF EXISTS entries_fts;
  CREATE VIRTUAL TABLE entries_fts USING fts5(title, tags, service, body);

  DROP TABLE IF EXISTS links;
  CREATE TABLE links (
    artifact_path TEXT NOT NULL,
    artifact_slug TEXT NOT NULL,
    event_slug    TEXT NOT NULL,
    PRIMARY KEY (artifact_path, event_slug)
  );
  CREATE INDEX links_event_slug ON links (event_slug);
`;

const SUMMARY_FIELDS = [
  'slug',
  'date',
  'type',
  'title',
  'tags',
  'service',
  'author',
] as const satisfies readonly (keyof EntrySummaryDto)[];
const SUMMARY_COLUMNS = SUMMARY_FIELDS.map((field) => `entries.${field}`).join(', ');

/**
 * Events are what gets cited. A snapshot is a frozen copy, so its `source-events` would
 * duplicate the live artifact's links. Every other type, custom ones included, is linked.
 */
const TYPES_WITHOUT_LINKS = new Set(['event', 'snapshot']);

const BODY_COLUMN = 3; // position of body in entries_fts
const SNIPPET_TOKENS = 24;

export interface ListOptions {
  includeSnapshots?: boolean;
}

type SummaryRow = Omit<EntrySummaryDto, 'tags' | 'service'> & { tags: string; service: string };

function toSummary(row: SummaryRow): EntrySummaryDto {
  return { ...row, tags: JSON.parse(row.tags), service: JSON.parse(row.service) };
}

/** SQLite index over the markdown files in the content root. Derived data: the files are the truth. */
@Injectable()
export class EntryIndexService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(EntryIndexService.name);
  private readonly root: string;
  private readonly db: Database.Database;
  private watcher?: FSWatcher;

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
      if (isMarkdown(file)) this.syncIfOpen(file);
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

  /** A late event can arrive while the app is shutting down and the database is closed. */
  private syncIfOpen(file: string): void {
    if (!this.db.open) return;
    try {
      this.syncFile(file);
    } catch (err) {
      this.logger.warn(`Not re-indexed, cannot sync ${file}: ${err}`);
    }
  }

  /** All entries, newest first. Snapshots are versioning infrastructure, so they are left out unless asked for. */
  list(options: ListOptions = {}): EntrySummaryDto[] {
    const rows = this.db
      .prepare(
        `SELECT ${SUMMARY_COLUMNS} FROM entries
         ${options.includeSnapshots ? '' : `WHERE entries.type != 'snapshot'`}
         ORDER BY date DESC, slug DESC`,
      )
      .all() as SummaryRow[];
    return rows.map(toSummary);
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

  /** Entries matching every word of `query`, ranked by BM25. Snapshots are left out unless asked for. */
  search(query: string, options: ListOptions = {}): SearchResultDto[] {
    const match = toMatchQuery(query);
    if (match === undefined) return [];

    const rows = this.db
      .prepare(
        `SELECT ${SUMMARY_COLUMNS},
           snippet(entries_fts, ${BODY_COLUMN}, ?, ?, '…', ${SNIPPET_TOKENS}) AS snippet
         FROM entries_fts
         JOIN entries ON entries.id = entries_fts.rowid
         WHERE entries_fts MATCH ?
         ${options.includeSnapshots ? '' : `AND entries.type != 'snapshot'`}
         ORDER BY bm25(entries_fts), entries.date DESC`,
      )
      .all(SNIPPET_MATCH_START, SNIPPET_MATCH_END, match) as (SummaryRow & { snippet: string })[];
    return rows.map((row) => ({ ...toSummary(row), snippet: row.snippet }));
  }

  /**
   * Both directions of the `source-events` links of the entry with this slug, or undefined
   * if there is no such entry. A cited slug with no file is reported as not found rather
   * than dropped; a cited slug that is not an event is left out.
   */
  links(slug: string): EntryLinksDto | undefined {
    if (!this.db.prepare('SELECT 1 FROM entries WHERE slug = ? LIMIT 1').get(slug)) return undefined;
    const cited = this.db
      .prepare('SELECT event_slug FROM links WHERE artifact_slug = ? ORDER BY rowid')
      .all(slug) as { event_slug: string }[];
    const findEvent = this.db.prepare(
      'SELECT slug, title, date, type FROM entries WHERE slug = ? ORDER BY path LIMIT 1',
    );
    const sourceEvents = cited.flatMap(({ event_slug }): SourceEventDto[] => {
      const event = findEvent.get(event_slug) as
        | (Pick<EntrySummaryDto, 'slug' | 'title' | 'date'> & { type: string })
        | undefined;
      if (!event) return [{ found: false, slug: event_slug }];
      if (event.type !== 'event') return [];
      return [{ found: true, slug: event.slug, title: event.title, date: event.date }];
    });

    const referencedIn = (
      this.db
        .prepare(
          `SELECT ${SUMMARY_COLUMNS} FROM entries
           WHERE entries.path IN (SELECT artifact_path FROM links WHERE event_slug = ?)
           ORDER BY entries.date DESC, entries.slug DESC`,
        )
        .all(slug) as SummaryRow[]
    ).map(toSummary);

    return { sourceEvents, referencedIn };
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
    const { lastInsertRowid } = this.db
      .prepare(
        `INSERT INTO entries (path, ${SUMMARY_FIELDS.join(', ')}, snapshot_of)
         VALUES (@path, ${SUMMARY_FIELDS.map((field) => `@${field}`).join(', ')}, @snapshotOf)`,
      )
      .run({
        ...entry,
        path: indexPath,
        tags: JSON.stringify(entry.tags),
        service: JSON.stringify(entry.service),
      });

    this.db
      .prepare('INSERT INTO entries_fts (rowid, title, tags, service, body) VALUES (?, ?, ?, ?, ?)')
      .run(
        lastInsertRowid,
        entry.title,
        entry.tags.join(' '),
        [entry.service].flat().join(' '),
        entry.body,
      );

    if (TYPES_WITHOUT_LINKS.has(entry.type)) return;
    const link = this.db.prepare(
      'INSERT OR IGNORE INTO links (artifact_path, artifact_slug, event_slug) VALUES (?, ?, ?)',
    );
    for (const eventSlug of entry.sourceEvents) link.run(indexPath, entry.slug, eventSlug);
  }

  private deleteRows(indexPath: string): void {
    this.db
      .prepare('DELETE FROM entries_fts WHERE rowid IN (SELECT id FROM entries WHERE path = ?)')
      .run(indexPath);
    this.db.prepare('DELETE FROM entries WHERE path = ?').run(indexPath);
    this.db.prepare('DELETE FROM links WHERE artifact_path = ?').run(indexPath);
  }

  /** The key rows are stored under: relative to the content root, with forward slashes. */
  private toIndexPath(file: string): string {
    return path.relative(this.root, file).split(path.sep).join('/');
  }
}
