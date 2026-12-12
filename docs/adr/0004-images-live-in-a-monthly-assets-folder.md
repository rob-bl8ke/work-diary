# Images live in an `assets` folder beside their documents

A document's images are files in the diary, at `YYYY/MM/assets/<name>.<ext>` beside `YYYY/MM/<slug>.md`, and linked from the body as `![alt](./assets/<name>.<ext>)`. The link is an ordinary relative one, so the image also shows in other Markdown editors and in Git hosting, and the diary stays a folder of files with nothing to look after.

A file is named after the one it came from, in lower-case kebab form, with its type judged by its content. An identical file is reused, a different one of the same name gets `-2`, and nothing is ever overwritten.

Two things follow from it:

- **The folder is shared by every document of the month.** Which documents use an image is only known from their bodies, so removing a link never deletes a file, and nothing may delete an image without first looking at them all.
- **A body is tied to its folder.** Copying it into another month's document breaks its image links unless the images are copied too.

## Considered Options

- **A folder per document** (`YYYY/MM/<slug>/`). Rejected: ownership would be plain, but entries would no longer be flat files named by slug, and the same screenshot used twice would be stored twice.
- **One `assets` folder for the whole diary.** Rejected: links would be `../../assets/…`, and the folder would grow without bound.
- **Images inside the Markdown** as data URLs. Rejected: they make the text unreadable in an editor and swell the search index and every AI request.
