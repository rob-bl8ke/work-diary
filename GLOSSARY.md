# Glossary

## Event

A time-stamped, immutable log entry recording something that happened: a decision moment, an observation, a quick note, or a standup record. Events are written once and never updated. They are the raw material from which artifacts may be derived.

Immutability covers what the event records, not how it is filed: its tags may change. An event that should never have been written can be deleted outright, as long as no other entry references it. Events are never archived.

**Frontmatter type value**: `event`

## Artifact

A structured, living document purposefully composed and revisited over time. Examples: ADRs, implementation plans, architectural notes, decision histories. An artifact may have a lifecycle status and may reference the events it emerged from. Unlike events, artifacts evolve — they are edited, their status changes, and they may be snapshotted. An artifact that is finished with may be archived. One that should never have existed may be deleted, along with its snapshots, as long as no other entry references it.

**Frontmatter type values**: `note`, `starter`, `template`, `snapshot`, or any custom string

## Image

A picture a document shows: a PNG, JPEG, GIF, WebP or SVG file in the `assets` folder beside it, linked from its body. It is not an entry. The folder is shared by the documents of a month, so one image may be linked from several, and removing a link does not delete the file. Deleting a document removes those of its images, and its snapshots', that nothing else refers to. One that nothing refers to can also be deleted by hand, from the context drawer of a document beside it.

_Avoid_: attachment, upload

## Archived

The state of an artifact that is finished with but kept. An archived artifact is hidden from the library and search unless asked for, is read-only, and can still be opened through any link to it. Archiving is undone by unarchiving. It is independent of the artifact's lifecycle status: an ADR keeps `status: accepted` while archived.

**Key field**: `archived: true`  
_Avoid_: deleted, retired, closed

## Template

An artifact whose body holds placeholders, to be filled in on demand to produce rendered Markdown. Filling a template in never changes the template itself. It is a type of its own, not a kind of note.

The research notes (`docs/research/bootstrap-content.md`) use "template" for the opening body of a new ADR. That is a different idea, now called a Starter: it is copied into a new entry once, and is not a Template.

**Frontmatter type value**: `template`

## Starter

An artifact that gives a new note its beginning. A note created from a starter gets a copy of its body, its tags (alongside any given for the note) and its guidance (the optional `enhance-instruction` field), under a title of its own; the images its body links are copied with it, and nothing else is. The copy is made once: the note keeps no pointer to the starter, and later changes to either leave the other alone. An archived starter cannot be started from.

A starter is not a Template: it is copied once into a new note, whereas a Template is filled in and copied out. `{{name}}` in a starter is plain text.

**Frontmatter type value**: `starter`
_Avoid_: template, boilerplate, skeleton

## Guidance

The saved instruction that tells AI Enhance what kind of note it is looking at. A note's guidance takes the place of the default note instruction; the rules shared by every Enhance still apply. A starter's guidance is meant for the notes made from it, so enhancing the starter itself ignores it. The AI never writes it: the user does, apart from what the starters seeded into a new diary come with.

**Key field**: `enhance-instruction`, on notes and starters
_Avoid_: prompt, instruction (in the UI)

## Request

What the user wants changed by one run of AI Enhance. Unlike Guidance it is never saved with the entry, though the user may copy it into a note's guidance. It outranks the type instruction or guidance, but not the shape of the reply or a template's placeholders. Refine is a further request made of a preview that has not been applied.

_Avoid_: prompt

## Placeholder

A spot in a template's body, written `{{name}}` by default, that stands for a value supplied when the template is filled in. The same name may appear in several placeholders. It may pipe the value through transforms: `{{name | trim | upper}}`.

## Delimiters

The prefix and suffix that open and close a template's placeholders: `{{` and `}}` unless the template sets its own pair, as one whose content already uses `{{ }}` (Helm, Jinja, Handlebars) does. A snapshot keeps the delimiters its frozen body was written with.

**Key fields**: `delimiter-prefix` and `delimiter-suffix`, both or neither

## Transform

A built-in change a placeholder makes to its variable's value on the way in, such as `upper` or `replace(".", "_")`. Transforms apply left to right, and each placeholder has its own. There are no user-defined ones.

## Variable

A named value that a template asks for. Each distinct placeholder name is one variable, and its value goes into every placeholder of that name, through that placeholder's transforms. Values are never saved.

## Snapshot

A frozen, point-in-time copy of an artifact at a meaningful milestone (e.g. "the state of this ADR when we shipped v2"). The live artifact continues evolving in its own file; the snapshot preserves the state at the moment it was taken, with its own copy of the images the body links. Git history provides automatic version tracking; explicit snapshots mark semantically significant points.

A snapshot belongs to its artifact alone: it is reached only through that artifact, never listed in the library or search, and its tags are not counted among the tags in use. A single snapshot can be deleted from its artifact, as long as no entry other than a snapshot refers to it. Deleting the artifact deletes its snapshots; archiving the artifact leaves them as they are. A reference written in a snapshot never stands in the way of deleting what it points at: it becomes a broken link.

**Frontmatter type value**: `snapshot`  
**Key field**: `snapshot-of` — the slug of the artifact being snapshotted

## Tag

A free-form label on an entry, and the only way of classifying one, including by the service, project, or system it concerns. A tag exists only while some entry carries it: there is no list of tags apart from their uses.

**Key field**: `tags`  
_Avoid_: service, category, label

## Slug

The stable filename identifier for a note, derived from its creation date, time, and title: `YYYY-MM-DDTHHMM-kebab-title`. Example: `2026-10-02T1430-decided-on-react`. A long title is cut at a word boundary to at most 80 characters, a title with no Latin letters or digits becomes `untitled`, and a slug already taken gains `-2`, `-3`, …; the full title stays in the frontmatter. Used as the note's `id` value and as the reference key in cross-linking fields (`source-events`, `snapshot-of`) and in the file path of a Markdown link from one document's body to another. Slugs should not be changed after creation — renaming a file breaks all references to it.

---

## Reserved Frontmatter Field Names

The following frontmatter field names are reserved for future team and governance features. Custom fields in user-authored notes should not use these names to avoid semantic collision when team features land. Reservation is documented here; enforcement is a v2 concern.

| Field | Anticipated use |
|---|---|
| `author` | Entry author display name — **present in the v1 base schema** (`author: ""`) |
| `team` | Owning team or group |
| `visibility` | Access scope (`private` / `shared` / `public`) |
| `permissions` | Fine-grained access control |
| `collaborators` | Co-authors or contributors |
| `schema-version` | Per-file schema version for migration tooling |
