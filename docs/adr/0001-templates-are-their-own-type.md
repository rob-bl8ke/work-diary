# Templates are their own type, and their variables render on the client

A body with placeholders is an artifact of its own type, `template`, rather than a feature every note has. A template is something the author deliberately works with dynamically, while notes stay plain: braces in a note are only text, and the variables UI never appears on one. Finding and filling in placeholders belongs in `packages/shared`, so that the UI can render a filled-in template itself, without a round trip, and the API can reuse the same rules.

## Considered Options

- **Placeholders in notes.** Rejected: every note would be scanned for variables it was never meant to have, and the document pane of every note would carry controls for them.
- **Rendering in the API.** Rejected: each keystroke in a value field would need a request, and the rendered output is only previewed and copied, never saved.
