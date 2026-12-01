# Per-Artifact AI Assistance Surface

> **Ticket:** [rob-bl8ke/work-diary#22](https://github.com/rob-bl8ke/work-diary/issues/22)
> **Date:** 2026-11-29

---

## Design Principle

**AI is optional infrastructure — the app must work completely without it.**

The Enhance action requires a configured AI provider. If no provider is configured the button is greyed out with a one-line setup hint. All create, read, edit, search, snapshot, and linking functionality is fully available regardless of AI configuration. This ensures the app is usable in environments where AI API access is restricted or unavailable.

---

## Supported Artifact Types

| Type | Enhance supported | Rationale |
|---|---|---|
| `adr` | Yes | Primary use case — fill missing required sections, strengthen consequences |
| `plan` | Yes | Identify gaps, unstated assumptions, suggested next steps |
| `note` | Yes | Improve prose structure, suggest headings, add clarity |
| `event` | **No** | Events are immutable log records; AI rewriting would distort the historical record |
| `snapshot` | No | Frozen copies; only the `## Annotations` section is editable |

---

## Trigger

**"Enhance" button in the context drawer** (right zone), shown in the AI assistance section.

- Visible for `adr`, `plan`, and `note` types in reading and editing state.
- If no AI provider is configured: button is **greyed out** with a "Configure AI in .env to enable" hint beneath it. No runtime error on click.
- If a provider is configured: clicking the button fires the AI call.

---

## AI Context Sent

The prompt includes:

1. **Artifact frontmatter**: `type`, `title`, `tags`, `service`, `date`
2. **Artifact body**: full Markdown content
3. **Linked source events (full text)**: the complete frontmatter + body of every entry listed in `source-events`, fetched from disk via the NestJS `FileService`

Sending linked source events gives the AI the "why" behind the artifact — the raw log entries that informed the decision or plan. Prompt size is bounded by the number of linked events, which is typically small (1–5 for most artifacts).

---

## Type-Aware System Prompts

Each artifact type receives a targeted system prompt:

| Type | System prompt intent |
|---|---|
| `adr` | Identify any missing required sections (`## Context`, `## Decision`, `## Consequences`); suggest content for empty or thin sections; optionally propose `## Alternatives Considered` if absent |
| `plan` | Identify unstated assumptions, missing steps, unclear ownership, and unaddressed risks; suggest a revised or expanded plan structure |
| `note` | Improve prose clarity and structure; suggest a heading hierarchy if absent; propose a brief summary paragraph at the top if the note is long |

---

## Response Delivery

AI output streams token-by-token into the context drawer via **Server-Sent Events (SSE)**.

- NestJS pipes the provider's response stream to the client as an SSE endpoint.
- The React client renders the streaming Markdown in the context drawer preview area as tokens arrive.
- Perceived latency is eliminated — the user sees the output building in real time.
- Both OpenAI and Anthropic support SSE streaming; the provider abstraction exposes a single async iterable stream interface.

---

## Result Presentation and Actions

While streaming (and after completion), the context drawer shows:

- **Rendered Markdown preview** of the AI output
- Three actions in the preview footer:
  - **Apply** — writes the AI output to the artifact file (see Write-back below)
  - **Discard** — clears the preview; nothing is written; no snapshot created
  - **Regenerate** — clears the current preview and fires a new AI call with the same context; no instruction refinement input in v1

---

## Write-back

On **Apply**:

1. The app creates an automatic snapshot of the current artifact: title "Pre-Enhance backup YYYY-MM-DD HH:MM", using the same auto-snapshot mechanic as the restore flow in `docs/research/snapshot-versioning.md`.
2. The artifact's body is replaced in full with the AI output via `FileService.writeFile`.
3. The context drawer preview is dismissed.
4. The `chokidar` watcher picks up the file change and updates the FTS index.

The auto-snapshot fires **on Apply only** — not when the preview is shown or while streaming. Discarded Enhance attempts create no snapshots and leave no trace.

---

## Provider Configuration

Configured via environment variables in `.env` at the content root:

```env
WORK_DIARY_AI_PROVIDER=openai        # or: anthropic
WORK_DIARY_OPENAI_API_KEY=sk-...
WORK_DIARY_OPENAI_MODEL=gpt-4o       # required for openai
WORK_DIARY_ANTHROPIC_API_KEY=sk-ant-...
WORK_DIARY_ANTHROPIC_MODEL=claude-haiku-5-5  # required for anthropic
WORK_DIARY_ANTHROPIC_MAX_TOKENS=64000        # optional
```

The NestJS `AiService` reads these at startup and selects the appropriate provider adapter. Both adapters implement the same interface; swapping providers requires only an env var change.

**v1 providers**: OpenAI and Anthropic.
**Future**: Local model via Ollama (zero API cost, full privacy) — adding a third adapter requires no changes to the calling code.

---

## Failure Handling

If the AI call fails (network error, rate limit, invalid key):
- The streaming preview area shows a concise error message with a "Try again" link.
- No snapshot is created (the write-back never reached Apply).
- The artifact is unchanged.

---

## Constraints Carried Forward

- The `AiService` must start up successfully even when no provider is configured — it must not throw on missing env vars at boot time.
- The SSE endpoint must time out gracefully if the provider does not respond within a configurable window (default 60 s).
- Linked source event content sent to the AI must be treated as potentially sensitive; do not log prompt content at any log level above `debug`.
- v1 has no per-call cost controls or usage tracking — document this as a known gap for small-team deployment.
