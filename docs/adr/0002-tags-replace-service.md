# Tags replace the Service field

Entries no longer have a `service` frontmatter field: the service, project or system an entry concerns is a plain tag, like any other. Service was a second free-text classification with weaker handling than tags: it was not normalised, had no autocomplete, and was filtered by exact match, so a typo quietly split one service into two. Keeping it would have meant building every tag feature (autocomplete, cleanup) twice. The cost is losing the "primary service" distinction: `my-api` now sits beside `kafka` with nothing marking it as special. A prefix such as `svc:my-api` can bring that back if it is ever missed.

## Considered Options

- **Keep Service and give it tag-like handling.** Rejected: two classification fields with the same behaviour, and no use for the difference between them.
- **Migrate existing `service:` values into tags.** Not needed: the app was not yet in use, so the content root was started afresh. A `service` field left in a hand-written file is ignored like any other custom field.
