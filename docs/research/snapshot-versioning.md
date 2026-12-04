# Snapshot Versioning Mechanics

> **Ticket:** [rob-bl8ke/work-diary#24](https://github.com/rob-bl8ke/work-diary/issues/24)
> **Date:** 2026-11-29

---

## Decision Summary

A snapshot is a user-titled, verbatim copy of a live artifact at a meaningful point in time. It is a first-class file on disk (`type: snapshot`) with its own slug, linked back to the source artifact via `snapshot-of`. Snapshots are hidden from the default library view but accessible via type filter and through the owning artifact's context drawer. The body is frozen; a `## Annotations` section at the bottom is editable.

---

## Snapshot File Structure

### Frontmatter

```yaml
---
id: 2026-11-29T1430-pre-launch-baseline
date: 2026-11-29T14:30
type: snapshot
title: Pre-launch baseline
snapshot-of: 2026-09-28T0910-adr-use-nestjs
snapshot-date: 2026-11-29
tags: []
service: ""
---
```

`snapshot-of` uses the **slug** (filename stem) of the source artifact — consistent with the `source-events` slug convention established in `docs/research/artifact-event-linkage.md`.

### Body

```markdown
## Context

[verbatim copy of artifact body at snapshot time]

...

## Annotations

[user-editable area — added after frozen content]
```

The `## Annotations` heading is the read-only / editable boundary:
- Everything above `## Annotations` is the frozen verbatim copy. The app renders it read-only in Monaco.
- Everything from `## Annotations` downward is a free-form editable area for recording why the snapshot was taken, what was significant, or what changed afterward.

**Naming constraint:** Artifact body templates must not use `## Annotations` as a section heading to avoid ambiguity with this boundary convention. The ADR template (`## Context`, `## Decision`, `## Consequences`, `## Alternatives Considered`) has no conflict.

---

## Filename Convention

Snapshots follow the same `YYYY/MM/YYYY-MM-DDTHHMM-<user-title-kebab>.md` path as all other entries. The user provides a meaningful title at snapshot creation time (e.g. "Pre-launch baseline", "Post-auth refactor"); the slug is derived from that title.

The machine-readable relationship to the source artifact is carried by `snapshot-of` in frontmatter — not by the filename.

---

## Snapshot Trigger

**"Save snapshot" button in the context drawer** (right zone), shown when viewing or editing an artifact.

Flow:
1. User clicks "Save snapshot" in the context drawer.
2. An inline title prompt appears within the drawer.
3. User types a title and confirms.
4. NestJS `FileService` writes the snapshot file: frontmatter populated from the live artifact's frontmatter (with `type` changed to `snapshot`, `snapshot-of` and `snapshot-date` added) + verbatim body copy + empty `## Annotations` section appended.
5. The new snapshot appears in the "Version history" section of the context drawer.

---

## Version History UI

**Context drawer "Version history" section** on the artifact's reading and editing state.

- Chronological list (newest first) of all snapshots where `snapshot-of` = this artifact's slug.
- Each item shows: snapshot title + date.
- Clicking an item navigates to the snapshot's reading state (browser back returns to the artifact).

---

## Restore

A **"Restore this version"** button on the snapshot's reading state.

Flow:
1. User clicks "Restore this version".
2. The app automatically creates a new snapshot of the **current** live artifact titled "Pre-restore backup YYYY-MM-DD HH:MM" before overwriting. This prevents silent data loss.
3. The live artifact's body is replaced with the snapshot's frozen body (above `## Annotations`). Frontmatter fields (`title`, `tags`, `service`, body template) are restored from the snapshot.
4. The user is navigated to the restored live artifact in reading state.

---

## Library Visibility

Snapshots are **hidden from the default library view**. They do not appear in the chronological timeline or general search results.

They are accessible:
- Via explicit `type = snapshot` filter in the library
- Via the owning artifact's context drawer "Version history" section

This keeps the library focused on events and artifacts (the primary content) rather than versioning infrastructure.

---

## Index Behaviour

Snapshots **are** indexed in the FTS index:
- Visible when `type = snapshot` filter is active
- Body text (including `## Annotations` content) is searchable
- `snapshot-of` slug is stored in a dedicated column so "find all snapshots of artifact X" is an efficient exact-match query, not a text search

---

## Constraints Carried Forward

- Artifact body templates must not use `## Annotations` as a section heading.
- The `snapshot-of` slug must resolve to an existing entry. Orphaned `snapshot-of` references (source artifact deleted) should be handled gracefully in the context drawer — show snapshot title with a "source not found" indicator.
- Auto-snapshot before restore is mandatory; it must not be skippable via the UI.
- The `chokidar` watcher treats snapshot files identically to all other files — creation and updates are indexed automatically.
