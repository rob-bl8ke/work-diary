# Small-Team Reversibility Conventions

> **Ticket:** [rob-bl8ke/work-diary#28](https://github.com/rob-bl8ke/work-diary/issues/28)
> **Date:** 2026-11-29

---

## Decision Summary

The solo-first data model is designed so that small-team features can be added without breaking changes to existing vault files. Four conventions enforce this: an `author` field in the base schema (empty by default), the existing `service` field staying free-form, the slug/directory conventions staying unchanged, and a documented reserved frontmatter namespace. SQLite migrations are the assumed extension path; no reserved columns in v1.

---

## Base Schema Amendment

The `author` field is added to the base schema (amends ticket #4):

```yaml
---
id: YYYY-MM-DDTHHMM-kebab-title
date: YYYY-MM-DDTHH:MM
type: event | adr | plan | note | snapshot
title: ""
tags: []
service: ""
author: ""           # ← new: empty for solo use
---
```

**Format**: free-form display name string (e.g. `"Alice Johnson"`). No machine-identifiable format is enforced; teams may adopt email or Git author format by convention.

**Solo behaviour**: `author` defaults to `""` in all templates, seed entries, and quick-capture output. The field is present but invisible to the solo user.

**Team behaviour**: each user populates `author` with their display name. The app can filter and display by author once team features land — no frontmatter migration needed.

---

## `service` Field

Stays free-form (`string | string[]`). A team can introduce a configured service registry in v2 that validates against known values — the registry is enforced at write time by the app, not by changing the frontmatter format. Existing entries with arbitrary service strings remain valid.

---

## Slug and Directory Structure

The `YYYY/MM/YYYY-MM-DDTHHMM-kebab-title.md` path convention is **unchanged for team use**. All authors write to the same directory tree.

**Slug collision in shared vaults**: two authors creating entries in the same minute with an identical title would produce the same slug. For a small team (2–5 people) this is an extremely rare edge case. Resolution: git surfaces the conflict at commit time; the second author renames their file. This is a known gap — not worth changing the slug format over.

Introducing per-author directory subtrees (e.g. `alice/YYYY/MM/`) would be a breaking change and is explicitly ruled out.

---

## SQLite Schema Extension Strategy

Schema migration is the assumed path for adding team fields:

```sql
-- example future migration
ALTER TABLE entries ADD COLUMN author TEXT DEFAULT '';
ALTER TABLE entries ADD COLUMN team   TEXT DEFAULT '';
```

`better-sqlite3` supports `ALTER TABLE ADD COLUMN` with defaults; applying these to an existing database is a one-statement operation. No reserved nullable columns in the v1 schema — they would add noise to every query plan and every type definition in `packages/shared`.

---

## Reserved Frontmatter Namespace

The following field names are **reserved for future team and governance features**. User-defined custom frontmatter should not use these names to avoid semantic collision when team features land.

| Field name | Anticipated use |
|---|---|
| `author` | Entry author (display name) — **added to base schema in v1** |
| `team` | Owning team or group |
| `visibility` | Access scope (`private` / `shared` / `public`) |
| `permissions` | Fine-grained access control |
| `collaborators` | Co-authors or contributors |
| `schema-version` | Frontmatter schema version for migration tooling |

These names are documented in `GLOSSARY.md` and are not enforced by the v1 app. The enforcement mechanism (validation on write) is a v2 concern.

---

## Schema Version Field

A `schema-version` field is **not added in v1**. Migrations will be handled by scripts that update all vault files at once. This is a known gap: without a per-file version, migration scripts must assume all files are at the same schema version. Acceptable for a small team with a single shared vault.

---

## Known Gaps for Team Extension

The following v1 constraints must be revisited before small-team deployment:

1. **Authentication**: v1 is localhost-only with no auth. Team deployment requires at minimum a single-token or session-based auth layer (documented as a constraint in `docs/research/web-app-architecture.md`).
2. **Cost controls**: v1 has no per-user AI usage tracking or rate limiting.
3. **Slug collision**: accepted edge case; teams should establish a git workflow that catches concurrent slug collisions before merge.
4. **Schema version**: absence of `schema-version` means migration scripts must treat all files as being on the same schema version.
