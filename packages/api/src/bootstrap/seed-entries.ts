export const SEED_EVENT = {
  title: 'Started using work-diary',
  tags: ['setup'],
  body: `Decided to start using work-diary to log daily work events and track
architectural decisions. The vault lives in this git repository;
work-diary runs locally and reads/writes markdown files directly.`,
};

export const SEED_ADR = {
  title: 'ADR: Use work-diary to track architectural decisions',
  slugTitle: 'ADR: Use work-diary for decision tracking',
  tags: ['tooling', 'process'],
  body: `## Context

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
- The \`source-events\` field links this decision back to the log entry
  that prompted it — demonstrating the cross-reference model.`,
};
