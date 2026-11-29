# Day-One App Bootstrap Content

> **Ticket:** [rob-bl8ke/work-diary#26](https://github.com/rob-bl8ke/work-diary/issues/26)
> **Date:** 2026-11-29

---

## Decision Summary

On first `npm start`, the app detects an empty content root, seeds two example entries (one event + one ADR referencing it), creates `.work-diary/` for the SQLite index, and writes protective `.gitignore` entries — all automatically, with no init command or browser wizard required. A `.env.example` ships in the app repo root.

---

## Bootstrap Trigger

**Detection condition**: on startup, the NestJS `FileService` checks whether the content root contains any `.md` files (`glob('**/*.md', { cwd: contentRoot })`). If the result is empty (no markdown files found), bootstrapping runs.

The bootstrap is **idempotent**: if files are present the check passes silently and nothing is written.

If the content root directory does not exist, the app creates it before the check.

---

## Seed Entries

Two files are written at the current timestamp on first start:

### Entry 1 — Event

```
{content-root}/YYYY/MM/YYYY-MM-DDTHHMM-started-using-work-diary.md
```

```yaml
---
id: YYYY-MM-DDTHHMM-started-using-work-diary
date: YYYY-MM-DDTHH:MM
type: event
title: Started using work-diary
tags: [setup]
service: ""
---

Decided to start using work-diary to log daily work events and track
architectural decisions. The vault lives in this git repository;
work-diary runs locally and reads/writes markdown files directly.
```

### Entry 2 — ADR

```
{content-root}/YYYY/MM/YYYY-MM-DDTHHMM-adr-use-work-diary-for-decision-tracking.md
```

```yaml
---
id: YYYY-MM-DDTHHMM-adr-use-work-diary-for-decision-tracking
date: YYYY-MM-DDTHH:MM
type: adr
title: "ADR: Use work-diary to track architectural decisions"
tags: [tooling, process]
service: ""
status: accepted
decision-date: YYYY-MM-DD
superseded-by: ""
source-events:
  - YYYY-MM-DDTHHMM-started-using-work-diary
---

## Context

A lightweight system is needed for recording architectural decisions,
daily work events, and plans in a format that is both human-readable
and searchable. The system should be git-backed and require no
external database or cloud service.

## Decision

Use work-diary: a locally-served React + TypeScript web app that
stores all content as markdown files on disk. A sqlite FTS index
provides fast full-text search. Git is the source of truth.

## Consequences

- All entries are plain markdown files; they remain readable without
  the work-diary app.
- The FTS index is derived from the files and can be rebuilt at any
  time by restarting the app.
- The `source-events` field links this decision back to the log entry
  that prompted it — demonstrating the cross-reference model.
```

Both files use the actual `Date.now()` timestamp at seeding time, formatted as `YYYY-MM-DDTHHMM`.

---

## Artifact Templates

The ADR body template (`## Context`, `## Decision`, `## Consequences`, with optional `## Alternatives Considered`) is **baked into the NestJS `FileService`** as a TypeScript constant. No `templates/` folder exists in the content root.

This applies whenever a new `type: adr` entry is created via the quick-capture modal. `plan`, `note`, and `snapshot` receive an empty body.

Template customisation is a v2 concern.

---

## SQLite Index Location

```
{content-root}/.work-diary/index.db
```

The `.work-diary/` directory is created by the app on startup if it does not exist. The `chokidar` watcher and `better-sqlite3` database both operate within this directory.

This keeps the vault and its derived index self-contained: moving the content root directory moves both together.

---

## `.gitignore` — Auto-Written on First Start

On bootstrap, the app appends to `{content-root}/.gitignore` (creating it if absent) with the following entries, checking for each before writing (idempotent):

```gitignore
# work-diary — generated index and local config
.work-diary/
.env
```

This prevents accidental commits of the SQLite index database and API keys. No user action required.

---

## `.env.example` — Ships in App Repo Root

A `.env.example` file ships at the root of the app repository (not inside the content root). It documents every supported environment variable with inline comments:

```env
# Path to the markdown vault directory.
# Defaults to the current working directory if not set.
# WORK_DIARY_ROOT=/path/to/your/vault

# AI provider selection. Omit to disable AI features.
# WORK_DIARY_AI_PROVIDER=openai   # or: anthropic

# OpenAI configuration (required if AI_PROVIDER=openai)
# WORK_DIARY_OPENAI_API_KEY=sk-...
# WORK_DIARY_OPENAI_MODEL=gpt-4o

# Anthropic configuration (required if AI_PROVIDER=anthropic)
# WORK_DIARY_ANTHROPIC_API_KEY=sk-ant-...
# WORK_DIARY_ANTHROPIC_MODEL=claude-3-5-sonnet-20241022
```

The user copies `.env.example` to `.env` in the app root and uncomments the variables they need.

---

## First-Start Sequence (Summary)

1. `npm start` → `concurrently` starts Vite dev server + NestJS (`nest start --watch`)
2. NestJS resolves content root (`WORK_DIARY_ROOT` → `--root` → `cwd`)
3. Creates content root directory if absent
4. Checks for `.md` files → none found → runs bootstrap
5. Creates `{content-root}/.work-diary/` directory
6. Writes two seed entries to `YYYY/MM/`
7. Appends `.work-diary/` and `.env` to `.gitignore`
8. `chokidar` watcher starts; picks up seed files; FTS index built
9. App ready — library shows two entries

---

## Constraints Carried Forward

- Bootstrap must be idempotent: re-running against an existing vault must be a no-op.
- Seed entry slugs contain the real timestamp and must not collide if two instances start simultaneously against the same empty vault (extremely unlikely; not worth guarding against in v1).
- `.gitignore` writes must use append + deduplication, not overwrite.
- The `.work-diary/` directory should be excluded from the `chokidar` watch glob to prevent the index database triggering recursive index updates.
