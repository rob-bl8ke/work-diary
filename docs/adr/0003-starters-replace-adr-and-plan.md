# Starters replace the `adr` and `plan` types

What made an ADR or a plan different from a note was mostly how it began and how Enhance was to treat it. Both are things a user can write down, so they become data: a `starter` is an artifact whose body, tags and guidance (`enhance-instruction`) are copied once into a new `note`. An ADR is then a note started from an ADR starter, and any other recurring kind of note can be had the same way without a change to the app. The `adr` and `plan` types are retired; until they are removed they exist beside starters.

Two things are given up:

- **An enforced single status.** The `adr` type had a lifecycle of its own in one `status` field with a `decision-date` beside it. A note may still carry `status`, but nothing says what it should hold. Status expressed as tags can be doubled or left out.
- **Dedicated link fields.** `superseded-by` and `related-adrs` said what kind of relation a link was. A Markdown link in the body still shows as a reference and still blocks deletion, but only the prose around it says what it means.

## Considered Options

- **Keep `adr` and `plan` as types.** Rejected: every further kind of note would need its own type, key, fields and Enhance instruction in the code.
- **Use Templates for this.** Rejected: a template is filled in and copied out, and its placeholders have no meaning in a note's opening outline. See [Templates are their own type](0001-templates-are-their-own-type.md).
- **Have the new note point at its starter** and follow its later changes. Rejected: a note is the user's own writing from the moment it exists, and editing or deleting a starter should not reach into notes already written.
