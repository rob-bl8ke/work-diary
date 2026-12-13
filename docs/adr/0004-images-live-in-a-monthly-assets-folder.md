# Images live in an `assets` folder beside their documents

A document's images are files in the diary, at `YYYY/MM/assets/<name>.<ext>` beside `YYYY/MM/<slug>.md`, and linked from the body as `![alt](./assets/<name>.<ext>)`. The link is an ordinary relative one, so the image also shows in other Markdown editors and in Git hosting, and the diary stays a folder of files with nothing to look after.

A file is named after the one it came from, in lower-case kebab form, with its type judged by its content. An identical file is reused, a different one of the same name gets `-2`, and nothing is ever overwritten.

Two things follow from it:

- **The folder is shared by every document of the month.** Which documents use an image is only known from their bodies, so removing a link never deletes a file, and nothing may delete an image without first looking at them all.
- **A body is tied to its folder.** Copying it into another month's document breaks its image links unless the images are copied too.

## Copying a body

Saving a snapshot, restoring one and creating a note from a starter copy the files the body links into the `assets` folder of the document that receives it, by the same rule as an image being added: an identical file is reused, and a different one of the same name is left alone and the copy numbered. Only the links to a file that had to be renamed are rewritten; the rest of the body is carried over as written. A file that is missing leaves its link broken and does not fail the operation. The source's files stay where they are.

## Removing images with a document

Deleting a document removes the images that it and its snapshots link and nothing else refers to. Every Markdown file of the diary is read, not only those of the month, since a link can reach into another month's folder. A mention of the file's name keeps it, plain or percent-encoded, unless it is part of a longer name or of a plain relative path that leads to another folder. The rule errs towards keeping: a file left behind costs some space, one removed in error leaves a broken document. A delete that is refused removes nothing, and only files that are images by their content are removed.

## Removing images by hand

The context drawer deletes one image of a document's folder, by the same reading of every Markdown file: a file that any of them refers to, the document's own and its snapshots' included, is refused. The API cannot see an unsaved draft, so the UI disables delete for what the draft links. An archived artifact's drawer deletes nothing.

## Considered Options

- **A folder per document** (`YYYY/MM/<slug>/`). Rejected: ownership would be plain, but entries would no longer be flat files named by slug, and the same screenshot used twice would be stored twice.
- **One `assets` folder for the whole diary.** Rejected: links would be `../../assets/…`, and the folder would grow without bound.
- **Images inside the Markdown** as data URLs. Rejected: they make the text unreadable in an editor and swell the search index and every AI request.
