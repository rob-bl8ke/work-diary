# Work Diary

A local web app for keeping a developer's work diary: quick notes of what happened, and the longer documents that grow out of them, such as architecture decisions, plans and reusable templates.

Everything is stored as plain Markdown files in a folder you choose. There is no account, no cloud service and no database to look after. The files stay readable without the app, and Git can version them.

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [User guide](#user-guide)
- [Configuration](#configuration)
- [Building and running](#building-and-running)
- [Project layout](#project-layout)
- [HTTP API](#http-api)
- [Troubleshooting](#troubleshooting)
- [Further reading](#further-reading)

## Features

- **Quick capture** from any page with a keyboard shortcut
- **Full-text search** with filters for type, tags and date
- **Markdown editor** (Monaco) with `[[` to link to another entry
- **Images** stored as ordinary files beside your documents
- **Rendered reading view** with GitHub-flavoured Markdown, syntax highlighting, and Mermaid and PlantUML diagrams
- **Traceability** between events and the documents written from them
- **Snapshots** to freeze a document at a milestone and restore it later
- **Starters** to give new notes a ready-made outline
- **Templates** with `{{placeholders}}` to fill in and copy out
- **AI Enhance** (optional) using Anthropic or OpenAI, with a preview before anything changes

## Quick start

You need [Node.js](https://nodejs.org/) 22.12 or later, with npm, and Git.

```sh
git clone https://github.com/rob-bl8ke/work-diary.git
cd work-diary
npm install
```

Choose where your diary lives. Copy `.env.example` to `.env` and set `WORK_DIARY_ROOT`:

```env
WORK_DIARY_ROOT=_work-diary
```

A relative path starts at the folder holding `.env`. Git ignores `_work-diary/` in this repository. You can also point at any other folder, such as a private Git repository of your own.

> **Set this before your first start.** Without it the diary is the folder you start the app from, which here would be the source repository itself.

Then start the app:

```sh
npm start
```

Open <http://localhost:5173>.

On first start with an empty diary, the app adds an example event, an example decision note, and two starters (**ADR** and **Plan**). It also adds `.work-diary/` and `.env` to the diary's `.gitignore`.

## User guide

### Entry types

| Type | What it is for |
|---|---|
| **Event** | A time-stamped record of something that happened: a decision moment, an observation, a standup note |
| **Note** | A living document you come back to: a decision record, a plan, an investigation |
| **Starter** | An outline that new notes are copied from |
| **Template** | A document with placeholders that you fill in and copy out |
| **Snapshot** | A frozen copy of a note, starter or template, taken from its context drawer |

Events are meant to be written once and left alone. Notes, starters and templates are expected to change.

### Create an entry

1. Press <kbd>Alt</kbd>+<kbd>N</kbd> (<kbd>⌥</kbd><kbd>N</kbd> on a Mac) on any page.
2. Press <kbd>E</kbd>, <kbd>N</kbd>, <kbd>S</kbd> or <kbd>T</kbd> for Event, Note, Starter or Template.
3. Type a title.
4. For a note, you can pick a starter under **Start from**.
5. Use **More fields** to add tags, then choose **Create**.

The new entry opens in the editor. You can change the shortcut under **Settings**.

### Find an entry

The **Library** lists nothing until you search or pick a filter.

- **Search** matches titles, tags and body text. Every word must match, and each word matches from its start, so `dep` finds `deployment`.
- **Filters** narrow by type, tags, and date (a preset or a custom range).
- **Show archived** includes archived entries.

The search and filters are held in the page address, so you can bookmark a view.

### Read and edit

Open an entry to read it. Choose **Edit**, change the title or body, then **Save**. Leaving with unsaved changes asks you first. Tags can be changed without entering edit mode.

**Link to another entry:** type `[[` in the editor and pick from the list. It inserts an ordinary Markdown link. A link whose target no longer exists is shown struck through.

**Code and diagrams:** fenced code blocks are highlighted and have a copy button. A `mermaid` block is drawn as a diagram, with a switch to show its source.

````markdown
```mermaid
graph LR
  Event --> Note --> Snapshot
```
````

A `plantuml` or `puml` block is drawn the same way, by a PlantUML server: one you run yourself, or the public one if you agree to it (see [PlantUML diagrams](#plantuml-diagrams)). Links inside diagrams are not clickable.

### Images

While editing, **Insert image** picks one or more files, or you can paste them into the editor or drop them on it. Each is saved to an `assets` folder beside the document and linked where the cursor was (a dropped file where you dropped it), with its file name selected as the alt text so you can type over it. A pasted screenshot is named after the document's title. Pasting text works as usual, even when the clipboard also holds a picture of it:

```markdown
![Login screen.png](./assets/login-screen.png)
```

An image over 200 KB is first shown with a choice: **Use optimized** (the default), **Keep original** or **Cancel**, which leaves that image out. The optimized copy is a WebP made in the browser: lossless for a PNG, failing that at quality 0.9, failing that also no wider than 1920 px, stopping at the first under 200 KB. If none is, the smallest is offered and the dialog says it is still large. GIF, SVG and animated images are not optimized, nor is anything where the browser cannot make WebP or the copy would be no smaller; those offer only **Keep original** and **Cancel**.

PNG, JPEG, GIF, WebP and SVG are taken, up to 20 MB each. An archived document takes none. Files are named after the originals in lower-case with hyphens. An identical file is reused, a different one of the same name gets `-2`, and nothing is overwritten. Removing a link leaves the file.

A link you write by hand works too, as `assets/name.png` or `assets\name.png`.

The **Images** section of the context drawer lists the images **In this document** and those **Unused in this folder** (the month's `assets` folder, files you added by hand included), each with a thumbnail, name and size. A size over 200 KB is marked. For each you can:

- **Insert** it at the cursor, while editing
- **Copy link**, as the Markdown that shows it
- **Show in folder**
- **Delete** it, after confirming. Only an image that no document or snapshot refers to can be deleted, nor one your unsaved text links, and none from an archived document

### Connect events to documents

The **context drawer** beside an open entry shows how entries relate.

- On a note, starter or template, **Source Events** lists the events it came from. Search there to link another.
- On an event, **Link an artifact** does the same from the other side.
- **Referenced In** lists everything that cites or links to the entry.

### Keep versions

In the drawer, under **Version history**, choose **Save snapshot** and name it. Open a snapshot to read it, add annotations below its frozen text, or choose **Restore this version**. Restoring first saves the current version as a "Pre-restore backup".

### Archive and delete

Both are in the **⋯** menu of an open entry, when you are not editing it. Snapshots have neither.

- **Archive** hides a finished document from the library and search, and makes it read-only. **Unarchive** undoes it. Events cannot be archived.
- **Delete** removes the entry and its snapshots permanently. It is refused while another entry refers to it, and tells you which ones. A refused delete removes nothing.
- Deleting also removes the images that the entry and its snapshots link and nothing else refers to; the confirmation says how many. An image named by any other Markdown file in the diary is kept, in any month, whether the name is written plainly or URL-encoded, and so is one where it cannot be told. Removing a link from a document never deletes the file; the drawer's **Images** section can, once nothing refers to it.

### Starters

A starter is copied **once** into a new note: its body, its tags and its guidance. Changing the starter later does not affect notes already made from it. To make your own, create a Starter, write the outline, add tags, and optionally set its guidance in the drawer.

### Templates

Write placeholders in a template's body:

```text
Release {{version}} of {{service | kebab_case}} by {{owner | default("the team")}}
```

Open the **Variables** tab, fill in the fields, and choose **Copy rendered Markdown**. Values are never saved, and filling a template in does not change it.

Placeholders can pipe a value through transforms, applied left to right:

| Group | Transforms |
|---|---|
| Case | `upper`, `lower`, `capitalize`, `title_case` |
| Whitespace | `trim`, `remove_spaces`, `collapse_spaces` |
| Naming | `snake_case`, `kebab_case`, `camel_case`, `pascal_case` |
| Substitution | `replace(search, replacement)`, `default(fallback)` |
| Length | `truncate(n)`, `pad_left(n, filler)`, `pad_right(n, filler)` |

If your content already uses `{{ }}` (Helm, Jinja, Handlebars), set a different pair of delimiters for that template under the **Variables** tab while editing.

### AI Enhance

Enhance asks an AI model to revise a note, starter or template. It is off until you [configure a provider](#configuration).

1. Open the entry. In the drawer's **AI** section, optionally say what should change this time.
2. Choose **Enhance** and watch the preview stream in.
3. **Refine** it, **Regenerate** it, **Discard** it, or **Apply** it.

Nothing changes until you choose **Apply**, which first saves a "Pre-Enhance backup" snapshot.

A note's **guidance** tells the AI what kind of note it is, for example an architecture decision record. It is saved with the note. A request applies to one run only.

> **Privacy:** Enhance sends the entry and the full text of its source events to the provider you configured. Nothing is sent otherwise.

### Your files

Entries are Markdown files with YAML frontmatter, written to `YYYY/MM/` under your diary folder, with their images in `YYYY/MM/assets/`:

```markdown
---
id: 2026-12-01T0900-use-an-outbox
date: '2026-12-01T09:00'
type: note
title: Use an outbox
tags:
  - adr
author: ''
---
## Context
```

You can edit them in any editor, and the running app picks up the changes. The file name is the entry's identity, so renaming a file breaks links to it.

To get at an entry's file, open the entry and use the **⋯** menu:

- **Show in folder** opens your file manager with the file selected (Windows and macOS). On Linux it opens the folder.
- **Copy file path** puts the file's absolute path on the clipboard.

Both work on every entry, including snapshots and while you are editing.

`.work-diary/index.db` is a search index built from the files. It is safe to delete while the app is stopped.

## Configuration

The API reads `.env` in the repository root at startup, so restart after changing it. Variables already set in your shell take priority. See [`.env.example`](.env.example).

| Variable | Default | Purpose |
|---|---|---|
| `WORK_DIARY_ROOT` | Folder you start from | Where your diary is stored |
| `PORT` | `3001` | API port. The UI expects `3001`, so if you change it, also change the proxy target in [`vite.config.ts`](packages/ui/vite.config.ts) and the port `npm start` waits for in [`package.json`](package.json) |
| `WORK_DIARY_AI_PROVIDER` | unset (AI off) | `anthropic` or `openai` |
| `WORK_DIARY_ANTHROPIC_API_KEY` | | Required for Anthropic |
| `WORK_DIARY_ANTHROPIC_MODEL` | | Required for Anthropic. Must support adaptive thinking |
| `WORK_DIARY_ANTHROPIC_MAX_TOKENS` | `64000` | Longest reply |
| `WORK_DIARY_OPENAI_API_KEY` | | Required for OpenAI |
| `WORK_DIARY_OPENAI_MODEL` | | Required for OpenAI |
| `WORK_DIARY_AI_TIMEOUT_MS` | `60000` | How long the provider may be silent |
| `WORK_DIARY_PLANTUML_URL` | unset | Full base address of your PlantUML server, including any path |
| `WORK_DIARY_PLANTUML_REMOTE` | `ask` | Whether diagram source may leave this machine: `ask`, `auto` or `off` |
| `WORK_DIARY_PLANTUML_PUBLIC_URL` | `https://www.plantuml.com/plantuml` | The public server used as the fallback |
| `WORK_DIARY_PLANTUML_TIMEOUT_MS` | `10000` | How long to wait for a diagram |

No model name is built into the app. `.env.example` suggests some.

> **Security:** the API has no authentication and listens only on `127.0.0.1`. Do not expose it to a network. Keep API keys in `.env`, which Git ignores.

### PlantUML diagrams

PlantUML diagrams are drawn by a PlantUML server. To keep them on your machine, run one there. With Docker:

```sh
docker run -d --name plantuml -p 127.0.0.1:9090:8080 -e PLANTUML_SECURITY_PROFILE=SANDBOX --restart unless-stopped plantuml/plantuml-server:jetty
```

Then set the address in `.env` and restart the app:

```env
WORK_DIARY_PLANTUML_URL=http://127.0.0.1:9090
```

- **`SANDBOX`** stops a diagram making the server read files or fetch from the network. A remote `!include` is refused and a remote `<img:...>` is not loaded. Bundled libraries such as `<C4/C4_Container>` and bundled themes still work. The default profile does fetch from the network.
- **`127.0.0.1:9090:8080`** publishes the server to this machine only. Without the `127.0.0.1`, anyone on your network could reach it.
- **Sharing the container:** other tools that use this server get the same restrictions.

The browser asks the Work Diary API, which asks the server. Redirects are not followed.

#### Servers elsewhere

A server on this machine (`localhost`, `127.x.x.x` or `[::1]`) always draws without asking. Every other server is **remote**: the public one, and a configured server at any other address. `WORK_DIARY_PLANTUML_REMOTE` governs them all:

| Value | What happens |
|---|---|
| `ask` (default) | The diagram shows its source, names the server, and waits for you to choose **Send and draw diagram**. One click covers that diagram once; it is not remembered |
| `auto` | The diagram is drawn without asking, and says that it was drawn remotely |
| `off` | Nothing is ever sent to a remote server |

Any other value behaves as `off` and is logged.

A configured server is tried first. The public server is used when none is configured, or when the configured one cannot be connected to or does not answer in time. A diagram the server rejects, or a configuration problem, never falls back.

A security-conscious setup, where nothing leaves the machine:

```env
WORK_DIARY_PLANTUML_URL=http://127.0.0.1:9090
WORK_DIARY_PLANTUML_REMOTE=off
```

A permissive setup, where the public server draws without asking:

```env
WORK_DIARY_PLANTUML_REMOTE=auto
```

> **Privacy:** a remote server receives the diagram's full source. The `SANDBOX` profile above restricts only your own container: it protects nothing sent elsewhere. `plantuml.com` takes the source only inside the address it is asked for, so it may appear in that server's logs, and a very large diagram may be too long for it. Every other server receives it in the body of the request.

## Building and running

All commands run from the repository root.

### Development

```sh
npm start
```

This builds the shared package, then runs the API in watch mode on port 3001 and the Vite dev server on <http://localhost:5173>. Press <kbd>Ctrl</kbd>+<kbd>C</kbd> to stop.

A change to `packages/shared` needs a restart to reach the API.

### Production build

```sh
npm run build
```

Then run the API and the built UI in two terminals:

```sh
npm start --workspace=packages/api
```

```sh
npm run preview --workspace=packages/ui
```

Open <http://localhost:4173>. The preview server forwards `/api` requests to the API. The API does not serve the UI itself.

### Tests and type checks

```sh
npm test
```

```sh
npm run typecheck --workspaces --if-present
```

The tests use temporary folders and stand-in AI providers, so they do not touch your diary or call a real model.

## Project layout

| Path | Contents |
|---|---|
| `packages/api` | NestJS server: file storage, SQLite full-text index, AI providers |
| `packages/ui` | React and Vite front end |
| `packages/shared` | Types and the rules both use, such as placeholders and links |
| `scripts` | Migration script for older diaries |
| `docs` | Decision records, research and design notes |

## HTTP API

The UI talks to a small JSON API under `/api`.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/entries` | List entries, newest first |
| `POST` | `/api/entries` | Create an entry |
| `GET`, `PUT`, `DELETE` | `/api/entries/:slug` | Read, update or delete an entry |
| `GET` | `/api/entries/:slug/file` | The absolute path of the entry's file |
| `POST` | `/api/entries/:slug/reveal` | Show the file in the file manager. Takes JSON only, addressed to `localhost`, `127.0.0.1` or `[::1]`, and from a browser only from the app's own page |
| `POST` | `/api/entries/:slug/assets?name=` | Save an image, sent as `application/octet-stream`, and get the name it was saved under. Guarded like `reveal` |
| `GET` | `/api/entries/:slug/assets` | The images of the entry's folder, with their sizes and whether they are used |
| `GET`, `DELETE` | `/api/entries/:slug/assets/:name` | Read or delete an image of the entry's folder. A delete is refused while any document refers to the file |
| `POST` | `/api/entries/:slug/assets/:name/reveal` | Show the image in the file manager. Guarded like `reveal` |
| `GET` | `/api/search` | Search with `q`, `type`, `tags`, `from`, `to` |
| `GET` | `/api/facets` | Types and tags in use |
| `POST` | `/api/ai/enhance/:slug` | Stream an AI revision without changing files |

[`docs/examples/curl-posts.md`](docs/examples/curl-posts.md) walks through the API with cURL.

## Troubleshooting

**Port 3001 is already in use.** A previous run may still be going. On Windows:

```powershell
.\kill-port.ps1 -Port 3001
```

**Enhance is greyed out.** The API terminal prints a warning that names the missing setting. Variables set in your shell override `.env`.

**The library is empty.** Search or pick a filter. If it still shows nothing, check that `WORK_DIARY_ROOT` points at the folder you expect.

**Upgrading a diary that has `adr` or `plan` entries.** See [Migrating a diary to starters](docs/migrating-to-starters.md). It needs Python 3.9 or later.

## Further reading

- [Glossary](GLOSSARY.md): what each term means
- [Decision records](docs/adr)
- [UI/UX design specification](docs/uix.md)
- Issues are tracked in [GitHub Issues](https://github.com/rob-bl8ke/work-diary/issues)
