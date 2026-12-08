# Manual API exercise with cURL

This walkthrough checks, by hand, the acceptance criteria of the issues built so far:

- [#31](https://github.com/rob-bl8ke/work-diary/issues/31): monorepo scaffold and content-root file I/O
- [#32](https://github.com/rob-bl8ke/work-diary/issues/32): bootstrap and first-run seeding
- [#33](https://github.com/rob-bl8ke/work-diary/issues/33): SQLite FTS5 index and search endpoint
- [#34](https://github.com/rob-bl8ke/work-diary/issues/34): AI Enhance over server-sent events, against a real model. Its configuration differs from the issue's acceptance criteria; see [this comment](https://github.com/rob-bl8ke/work-diary/issues/34#issuecomment-7307073454).
- [#86](https://github.com/rob-bl8ke/work-diary/issues/86): ADR and Plan starters in a new diary. It replaces the seeded ADR of #32 with a note.

The [checklist](#checklist) at the end maps each criterion to a section.

| Method | Path | What it does | Success status |
|---|---|---|---|
| `GET` | `/api/entries` | Lists every indexed entry, newest first | `200` |
| `GET` | `/api/search?q=` | Full-text search, best match first, with a body `snippet` | `200` |
| `POST` | `/api/entries` | Creates a timestamped Markdown entry | `201` |
| `GET` | `/api/entries/:slug` | Reads one entry | `200` |
| `PUT` | `/api/entries/:slug` | Updates frontmatter and body | `200` |
| `DELETE` | `/api/entries/:slug` | Deletes one entry | `204` |
| `POST` | `/api/ai/enhance/:slug` | Streams an AI revision of a `note`, `starter`, or `template`; changes no files | `200` |

The examples assume PowerShell 7 and two terminals, both in the repo root:

- **API terminal:** runs the app.
- **Test terminal:** runs everything else. Keep the same one throughout so its variables persist.

Run the sections in order. Later ones use files and variables from earlier ones. The exception is [section 12](#12-post-apiaienhanceslug--enhance-with-a-real-model), which creates its own entries: to run only that, do [Before you start](#before-you-start), then go to it.

## Before you start

The walkthrough uses a throwaway vault in your temp folder, so your own entries are not touched. A vault outside any Git repository also lets you watch the API create its `.gitignore`.

Stop the app if it is already running. Then, in the **test terminal**, set the variables and clear any vault left by an earlier run:

```powershell
$vault = Join-Path $env:TEMP 'work-diary-walkthrough'
if (Test-Path $vault) { Remove-Item -Recurse -Force $vault }

$api = 'http://localhost:3001/api'
$base = "$api/entries"
$responseFile = Join-Path $env:TEMP 'work-diary-response.json'
$db = Join-Path $vault '.work-diary\index.db'

function Search-Diary([string]$q) {
    curl.exe -sS -G "$api/search" --data-urlencode "q=$q" | ConvertFrom-Json
}
```

Each cURL command that changes or reads a single entry writes the response body to `$responseFile` and prints only the HTTP status. Use `curl.exe`, not `curl`, which PowerShell can alias to `Invoke-WebRequest`.

## 1. Install, typecheck, and test

In the **test terminal**:

```powershell
npm install
```

```powershell
npm run build
```

```powershell
npm run typecheck --workspaces --if-present
```

```powershell
npm test
```

Expected:

- `npm install` finishes without manual steps. npm may warn about the `better-sqlite3` install script.
- The build and typecheck pass. Both `api` and `ui` compile against the DTOs in `packages/shared`.
- All backend HTTP tests pass. They create and remove their own temporary content roots.

## 2. First start against an empty vault

In the **API terminal**, point the app at the throwaway vault and start it:

```powershell
$env:WORK_DIARY_ROOT = Join-Path $env:TEMP 'work-diary-walkthrough'
```

```powershell
npm start
```

A variable set in your shell takes priority over `.env`, so you do not need to edit that file.

Wait for `Work Diary API listening on http://localhost:3001`. The Vite dev server starts alongside it. In the **test terminal**, check both:

```powershell
curl.exe -sS -o NUL -w 'API: %{http_code}\n' "$api/entries"
curl.exe -sS -o NUL -w 'UI:  %{http_code}\n' http://localhost:5173
curl.exe -sS -o NUL -w 'UI proxy: %{http_code}\n' http://localhost:5173/api/entries
```

Expected: three `200` results. If Vite reports that port 5173 is busy, use the port it prints.

The API has no authentication, so it should listen only on this machine:

```powershell
Get-NetTCPConnection -LocalPort 3001 -State Listen | Select-Object LocalAddress, LocalPort
```

Expected: only `127.0.0.1`.

### 2.1 The index database exists

```powershell
Test-Path $db
```

Expected: `True`. The database is at `<content root>\.work-diary\index.db`.

### 2.2 Four entries were seeded

```powershell
$seeded = curl.exe -sS $base | ConvertFrom-Json
$seeded | Format-Table type, slug, title

$seedEventSlug = ($seeded | Where-Object type -eq 'event').slug
$adrStarterSlug = ($seeded | Where-Object title -eq 'ADR').slug
```

Expected: exactly four rows:

| `type` | `title` |
|---|---|
| `event` | Started using work-diary |
| `note` | ADR: Use work-diary to track architectural decisions |
| `starter` | ADR |
| `starter` | Plan |

Read the files and check their frontmatter and bodies:

```powershell
$seeded | ForEach-Object {
    $entry = curl.exe -sS "$base/$($_.slug)" | ConvertFrom-Json
    "--- $($entry.slug)"
    $entry.frontmatter | Format-List
    $entry.body
}
```

Expected:

- All have `id`, `date`, `type`, `title`, `tags`, and `author`. `author` is empty.
- The note is tagged `adr`, and its `source-events` contains the event's slug.
- The starters are tagged `adr` and `plan`, and each has an `enhance-instruction`.
- The ADR starter's body is the headings Context, Decision, Consequences, and Alternatives Considered. The Plan starter's is Goal, Steps, and Risks.

### 2.3 `.gitignore` protects the index and the API key

```powershell
Get-Content (Join-Path $vault '.gitignore')
```

Expected:

```text
# work-diary — generated index and local config
.work-diary/
.env
```

When the vault is inside a Git repository, the API appends to the nearest `.gitignore` in that repository instead.

### 2.4 A note from the ADR starter

This creates a note, shows it, and deletes it again, so that later counts are not affected:

```powershell
$payload = @{ type = 'note'; title = 'From the ADR starter'; starter = $adrStarterSlug } | ConvertTo-Json -Compress
$started = curl.exe -sS -X POST $base -H "Content-Type: application/json" -d $payload | ConvertFrom-Json
$started.frontmatter | Format-List
$started.body

curl.exe -sS -o NUL -w 'DELETE: %{http_code}\n' -X DELETE "$base/$($started.slug)"
```

Expected:

- The note is tagged `adr` and has the starter's `enhance-instruction`.
- The body is the headings `## Context`, `## Decision`, `## Consequences`, and `## Alternatives Considered`.
- `DELETE: 204`.

## 3. Index existing files at startup

Now add Markdown files by hand. Each of the first four contains `hello` in a particular place, and the last one does not contain it at all. Their fixed dates make the ordering predictable.

In the **test terminal**:

```powershell
function New-Fixture($slug, $frontmatter, $body) {
    $dir = Join-Path $vault '2026\01'
    New-Item -ItemType Directory -Force $dir | Out-Null
    Set-Content (Join-Path $dir "$slug.md") "---`n$frontmatter`n---`n`n$body"
}

New-Fixture '2026-01-01T0900-retry-notes' `
    "date: 2026-01-01T09:00`ntype: note`ntitle: Retry notes" `
    'Hello again. The hello handler logs hello.'

New-Fixture '2026-01-02T0900-in-title' `
    "date: 2026-01-02T09:00`ntype: note`ntitle: Hello from the title" `
    'The word is only in the title.'

New-Fixture '2026-01-03T0900-in-tags' `
    "date: 2026-01-03T09:00`ntype: note`ntitle: Tag match`ntags: [hello]" `
    'The word is only in a tag.'

New-Fixture '2026-01-05T0900-long-report' `
    "date: 2026-01-05T09:00`ntype: note`ntitle: Long report`nsource-events: [2026-01-06T0900-quiet-day]" `
    ('This report covers deployment, monitoring, alerting, and capacity planning. ' * 6 + 'One person said hello. ' + 'The remaining actions concern dashboards and on-call rotas. ' * 6)

New-Fixture '2026-01-06T0900-quiet-day' `
    "date: 2026-01-06T09:00`ntype: event`ntitle: Quiet day" `
    'Nothing to report.'

(curl.exe -sS $base | ConvertFrom-Json).Count
```

Expected: `4`. Files created outside the API are not indexed while it is running.

**Restart the app:** in the **API terminal**, press `Ctrl+C`, then run:

```powershell
npm start
```

### 3.1 All files are indexed, newest first

Wait for the API to start. Then, in the **test terminal**:

```powershell
$all = curl.exe -sS $base | ConvertFrom-Json
$all.Count
$all | Format-Table slug, type, title
```

Expected:

- `9` entries: the four seeded ones and five hand-made ones. The restart did not seed again.
- The seeded four come first. The hand-made files follow from `06` January down to `01` January. The seeded four share a date, so they are ordered by slug.

## 4. `GET /api/search?q=` — full-text search

### 4.1 Matches in every field, ranked by relevance

```powershell
Search-Diary 'hello' | Format-Table slug, title
```

Expected:

- Four results. `quiet-day` and the seeded entries are absent.
- The matches cover the title, tags, and body.
- `retry-notes` is first although it is the oldest, because it is short and mentions `hello` three times.
- `long-report` is last although it is the newest match, because it mentions `hello` once in a long body. This order comes from BM25, not from dates.

### 4.2 Each result has a snippet

```powershell
Search-Diary 'hello' | Format-List slug, snippet
```

Expected:

- Every result has a `snippet` taken from its body.
- For `retry-notes` and `long-report`, the snippet shows the text around `hello`. A leading or trailing `…` means text was cut.
- For the title and tag matches, the snippet is the start of the body.
- The matched word is not highlighted.

### 4.3 How the query is read

```powershell
"Prefix 'hel':       $(@(Search-Diary 'hel').Count)"
"Both words:         $(@(Search-Diary 'hello handler').Count)"
"No match:           $(@(Search-Diary 'xylophone').Count)"
"Punctuation only:   $(@(Search-Diary '!!!').Count)"
"Unbalanced quote:   $(@(Search-Diary 'hello"').Count)"
```

Expected, in order: `4`, `1`, `0`, `0`, `4`.

Every word must match, and each is treated as the start of a word. Punctuation is not read as search syntax, so an odd query does not cause an error.

## 5. Indexed `source-events`

To see what was indexed, query the database directly. This opens it read-only, so you can leave the API running. Run it from the repo root, where Node can find `better-sqlite3`.

```powershell
function Show-Links {
    @'
const Database = require('better-sqlite3');
const db = new Database(process.env.WD_DB, { readonly: true });
console.table(db.prepare("SELECT source_slug AS artifact_slug, target_slug AS event_slug FROM refs WHERE kind = 'source-event' ORDER BY source_slug").all());
db.close();
'@ | node -
}

$env:WD_DB = $db
Show-Links
```

Expected: two rows, both created during startup indexing:

| `artifact_slug` | `event_slug` |
|---|---|
| `2026-01-05T0900-long-report` | `2026-01-06T0900-quiet-day` |
| the seeded note's slug | the seeded event's slug |

Section 6 checks links created through the API.

---

## 6. `POST /api/entries` — create entries

`id`, `date`, and the slug are generated by the server; do not send them. The slug is built from the date, time to the minute, and title. Posting the same title twice within a minute overwrites the first file.

### 6.1 Event

```powershell
$status = curl.exe -sS -o $responseFile -w '%{http_code}' -X POST $base `
  -H "Content-Type: application/json" `
  -d '{"type":"event","title":"API walkthrough standup","author":"rob","tags":["manual-test"]}'
"POST event status: $status"

$standup = Get-Content $responseFile -Raw | ConvertFrom-Json
$standup | Format-List
```

Expected: `201`, with a generated `slug` and an empty `body`.

### 6.2 Note with tags and body

The read, update, and delete steps use this entry:

```powershell
$status = curl.exe -sS -o $responseFile -w '%{http_code}' -X POST $base `
  -H "Content-Type: application/json" `
  -d '{"type":"note","title":"API walkthrough note","tags":["scratch","curl"],"author":"rob","body":"Remember the zebra."}'
"POST note status: $status"

$note = Get-Content $responseFile -Raw | ConvertFrom-Json
$slug = $note.slug
$note | Format-List
```

Expected: `201`, with `body : Remember the zebra.`

### 6.3 Decision note that cites two events

```powershell
$payload = @{
    type            = 'note'
    title           = 'Use Kafka Outbox for Domain Event Publishing'
    tags            = @('architecture', 'kafka')
    status          = 'proposed'
    'source-events' = @($seedEventSlug, $standup.slug)
    body            = "## Context`n`nWe need reliable publishing.`n`n## Decision`n`nUse the outbox pattern."
} | ConvertTo-Json -Compress

$status = curl.exe -sS -o $responseFile -w '%{http_code}' -X POST $base `
  -H "Content-Type: application/json" -d $payload
"POST decision status: $status"

$decision = Get-Content $responseFile -Raw | ConvertFrom-Json
$decision.frontmatter | Format-List
```

Expected: `201`, with `status` and both `source-events` in the frontmatter.

### 6.4 Plan note that links to the decision

A Markdown link in the body is how one document refers to another:

```powershell
$decisionPath = "../../$($decision.slug.Substring(0, 4))/$($decision.slug.Substring(5, 2))/$($decision.slug).md"

$payload = @{
    type            = 'note'
    title           = 'Consumer retry implementation'
    status          = 'draft'
    'source-events' = @($standup.slug)
    body            = "Implements [the decision]($decisionPath).`n`n1. Add retry policy.`n2. Add dead-letter handling."
} | ConvertTo-Json -Compress

$status = curl.exe -sS -o $responseFile -w '%{http_code}' -X POST $base `
  -H "Content-Type: application/json" -d $payload
"POST plan status: $status"

$plan = Get-Content $responseFile -Raw | ConvertFrom-Json
$plan.frontmatter | Format-List
```

Expected: `201`.

### 6.5 Snapshot of the decision note

This sends `source-events` to show that a snapshot adds no links:

```powershell
$payload = @{
    type            = 'snapshot'
    title           = 'Decision at v2 ship'
    'snapshot-of'   = $decision.slug
    'snapshot-date' = '2026-11-30'
    'source-events' = @($standup.slug)
    body            = 'Frozen decision text goes here.'
} | ConvertTo-Json -Compress

$status = curl.exe -sS -o $responseFile -w '%{http_code}' -X POST $base `
  -H "Content-Type: application/json" -d $payload
"POST snapshot status: $status"

$snapshot = Get-Content $responseFile -Raw | ConvertFrom-Json
$snapshot.frontmatter | Format-List
```

Expected: `201`.

### 6.6 New entries are indexed and linked at once

No restart is needed:

```powershell
(curl.exe -sS $base | ConvertFrom-Json).Count
Search-Diary 'zebra' | Format-Table slug, snippet
Show-Links
```

Expected:

- `14` entries.
- The search finds the walkthrough note.
- Five link rows: the earlier two, two for the decision note, and one for the plan note. The snapshot has none.

---

## 7. `GET /api/entries/:slug` — read entries

```powershell
$standup.slug, $note.slug, $decision.slug, $plan.slug, $snapshot.slug | ForEach-Object {
    $status = curl.exe -sS -o $responseFile -w '%{http_code}' "$base/$_"
    "GET $_ -> $status"
}
```

Expected: five `200` lines.

### 7.1 The file on disk

New entries are written to `<content root>\YYYY\MM\<slug>.md`:

```powershell
$file = Join-Path $vault "$($slug.Substring(0, 4))\$($slug.Substring(5, 2))\$slug.md"
"File: $file"
Get-Content $file
```

Expected: YAML frontmatter, then the body:

```markdown
---
id: 2026-12-01T0900-api-walkthrough-note
date: '2026-12-01T09:00'
type: note
title: API walkthrough note
tags:
  - scratch
  - curl
author: rob
---
Remember the zebra.
```

Your date and time will differ. The files are the source of truth; the database is an index built from them.

---

## 8. `PUT /api/entries/:slug` — update an entry

The request needs both `frontmatter`, which is merged with what exists, and `body`, which replaces the whole body.

```powershell
$status = curl.exe -sS -o $responseFile -w '%{http_code}' -X PUT "$base/$slug" `
  -H "Content-Type: application/json" `
  -d '{"frontmatter":{"title":"API walkthrough note - updated","tags":["scratch","curl","verified"],"status":"reviewed"},"body":"Updated: remember the giraffe."}'
"PUT status: $status"

Get-Content $responseFile -Raw | ConvertFrom-Json | Format-List
Get-Content $file
```

Expected:

- `200`, with the new title, tags, status, and body, both in the response and on disk.
- `type`, `author`, `id`, and `date` are preserved.
- The slug does not change when the title changes.

The index follows the update:

```powershell
"zebra:   $(@(Search-Diary 'zebra').Count)"
"giraffe: $(@(Search-Diary 'giraffe').Count)"
```

Expected: `zebra: 0` and `giraffe: 1`.

---

## 9. `DELETE /api/entries/:slug` — remove an entry

Delete the note, then the plan note:

```powershell
$status = curl.exe -sS -o $responseFile -w '%{http_code}' -X DELETE "$base/$slug"
"DELETE note status: $status"
"Response body bytes: $((Get-Item $responseFile).Length)"
Test-Path $file

$status = curl.exe -sS -o $responseFile -w '%{http_code}' -X DELETE "$base/$($plan.slug)"
"DELETE plan status: $status"
```

Expected: both statuses are `204`, the response body is `0` bytes, and `Test-Path` prints `False`.

The index follows the deletes:

```powershell
(curl.exe -sS $base | ConvertFrom-Json).Count
"giraffe: $(@(Search-Diary 'giraffe').Count)"
Show-Links
```

Expected: `12` entries, `giraffe: 0`, and four link rows. The plan note's link is gone.

---

## 10. Error responses

### 10.1 Unknown slug

```powershell
$ghost = '2026-01-01T1200-ghost-entry'

$status = curl.exe -sS -o $responseFile -w '%{http_code}' "$base/$ghost"
"GET missing -> $status"

$status = curl.exe -sS -o $responseFile -w '%{http_code}' -X PUT "$base/$ghost" `
  -H "Content-Type: application/json" `
  -d '{"frontmatter":{},"body":""}'
"PUT missing -> $status"

$status = curl.exe -sS -o $responseFile -w '%{http_code}' -X DELETE "$base/$ghost"
"DELETE missing -> $status"
Get-Content $responseFile -Raw
```

Expected: three `404` statuses and this body:

```json
{"message":"Entry \"2026-01-01T1200-ghost-entry\" not found","error":"Not Found","statusCode":404}
```

### 10.2 Malformed JSON

```powershell
$status = curl.exe -sS -o $responseFile -w '%{http_code}' -X POST $base `
  -H "Content-Type: application/json" `
  -d '{not json}'
"POST malformed status: $status"
Get-Content $responseFile -Raw
```

Expected: `400` with a JSON parse error message.

There is no `ValidationPipe`, so the TypeScript DTOs are checked only at compile time. A request with a missing `type` is not rejected for that reason.

---

## 11. Seeding again does not duplicate `.gitignore` lines

The API updates `.gitignore` only when it seeds. To make it seed a second time, remove every entry from the throwaway vault.

**Stop the app** (`Ctrl+C` in the API terminal). Then, in the **test terminal**:

```powershell
Get-ChildItem $vault -Recurse -Filter *.md | Remove-Item
```

Run this again in the **API terminal**:

```powershell
npm start
```

Wait for it to start. Then, in the **test terminal**:

```powershell
(curl.exe -sS $base | ConvertFrom-Json).Count
Get-Content (Join-Path $vault '.gitignore')
```

Expected: `4` entries, and `.gitignore` is unchanged, with one `.work-diary/` line and one `.env` line.

---

## 12. `POST /api/ai/enhance/:slug` — enhance with a real model

> **This section calls a real AI provider.** The requests in 12.3 and 12.4 are billed to your API key, as may be the cut-off reply in 12.6. Each sends an entry, and the full text of its source events, to the provider. The entries below are made up. Do not point this section at your own vault unless you are happy to send its contents.

The automated tests use a local stand-in for each provider, so this is the check against the real one. A model's wording differs from run to run: judge what it says, not the exact text.

In this section, **restart** means: press `Ctrl+C` in the API terminal, run any commands shown for that terminal, run `npm start`, and wait for the API to start.

### 12.1 Not configured

This costs nothing. The override disables AI even if your `.env` enables it. If the app is running, stop it. Then, in the **API terminal**:

```powershell
$env:WORK_DIARY_ROOT = Join-Path $env:TEMP 'work-diary-walkthrough'
```

```powershell
$env:WORK_DIARY_AI_PROVIDER = 'none'
```

```powershell
npm start
```

Expected: the app starts, and the API terminal warns `AI is disabled: WORK_DIARY_AI_PROVIDER must be one of anthropic, openai, not none`.

In the **test terminal**, create the entries this section uses. The decision note and, later, the plan note start from the seeded ADR and Plan starters, which give them their guidance. Each source event holds a fact that appears nowhere else, and the third event is linked to nothing:

```powershell
function New-Entry([hashtable]$fields) {
    curl.exe -sS -X POST $base -H "Content-Type: application/json" -d ($fields | ConvertTo-Json -Compress) |
        ConvertFrom-Json
}

$outage = New-Entry @{
    type  = 'event'
    title = 'Orders queue outage'
    body  = 'The orders queue restarted during a deploy and 47 orders were lost.'
}

$rejected = New-Entry @{
    type  = 'event'
    title = 'Two-phase commit rejected'
    body  = 'We rejected two-phase commit because the billing database cannot take part in it.'
}

$unrelated = New-Entry @{
    type  = 'event'
    title = 'Office move'
    body  = 'The team moves to the Marigold room next week.'
}

$starters = curl.exe -sS $base | ConvertFrom-Json | Where-Object type -eq 'starter'

$aiDecision = New-Entry @{
    type            = 'note'
    starter         = ($starters | Where-Object title -eq 'ADR').slug
    title           = 'Publish order events reliably'
    'source-events' = @($outage.slug, $rejected.slug)
    body            = "## Context`n`nOrder events sometimes go missing. We will use a transactional outbox."
}
```

Ask for an enhancement:

```powershell
curl.exe -sS -i -X POST "$api/ai/enhance/$($aiDecision.slug)"
```

Expected: `503 Service Unavailable` with the body `{"reason":"not_configured"}`. Everything else works as before.

### 12.2 Configure a provider

In your editor, open the `.env` file in the repo root, or create it from [.env.example](../../.env.example). Git ignores it. Set one provider, with its key and its model.

For Anthropic:

```env
WORK_DIARY_AI_PROVIDER=anthropic
WORK_DIARY_ANTHROPIC_API_KEY=<your Anthropic API key>
WORK_DIARY_ANTHROPIC_MODEL=claude-haiku-5-5
```

For OpenAI:

```env
WORK_DIARY_AI_PROVIDER=openai
WORK_DIARY_OPENAI_API_KEY=<your OpenAI API key>
WORK_DIARY_OPENAI_MODEL=gpt-4o
```

- Keep the key in `.env`. Do not put it in this file or type it in a terminal.
- No model name is built into the app, so the model line is required. The names above are the suggestions from `.env.example`; check that your account can use the one you pick.
- An Anthropic model must support adaptive thinking. For one with an output limit below 64,000 tokens, also set `WORK_DIARY_ANTHROPIC_MAX_TOKENS`.

**Restart** the app, removing the override first. In the **API terminal**, after `Ctrl+C`:

```powershell
Remove-Item Env:WORK_DIARY_AI_PROVIDER
```

```powershell
npm start
```

Expected: no `AI is disabled` warning. If there is one, it names the setting that is missing. Variables set in your shell take priority over `.env`, so if the app behaves unlike your file, list them:

```powershell
Get-ChildItem Env: | Where-Object Name -match '^(WORK_DIARY|ANTHROPIC|OPENAI)_' | Select-Object Name
```

Besides `WORK_DIARY_ROOT`, the list should normally be empty. In particular, the providers' SDKs honor `ANTHROPIC_BASE_URL` and `OPENAI_BASE_URL`, which send requests, with your key, somewhere other than the provider's usual address.

### 12.3 Watch a reply stream

In the **test terminal**, define a helper. It shows the stream as it arrives, then returns how it ended and the reply put back together:

```powershell
function Invoke-Enhance([string]$entrySlug) {
    # curl writes UTF-8; this stops PowerShell garbling characters outside ASCII.
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    curl.exe -sS -N -X POST "$api/ai/enhance/$entrySlug" |
        Tee-Object -Variable lines |
        Out-Host

    $name = ''
    $reply = ''
    $outcome = 'no done or error event'
    foreach ($line in $lines) {
        if ($line.StartsWith('event: ')) {
            $name = $line.Substring(7)
        } elseif ($line.StartsWith('data: ')) {
            if ($name) { $outcome = "$name $($line.Substring(6))" }
            else { $reply += ($line.Substring(6) | ConvertFrom-Json).text }
        } elseif ($line -eq '') {
            $name = ''
        }
    }
    [pscustomobject]@{ Outcome = $outcome; Reply = $reply }
}
```

Note the file's hash, then enhance the decision note:

```powershell
$decisionFile = Join-Path $vault "$($aiDecision.slug.Substring(0, 4))\$($aiDecision.slug.Substring(5, 2))\$($aiDecision.slug).md"
$before = (Get-FileHash $decisionFile).Hash

$result = Invoke-Enhance $aiDecision.slug
$result.Outcome
$result.Reply
```

Expected:

- Nothing may appear at first, while the model reads or thinks. Then `data: {"text":"..."}` lines arrive a few at a time, not all at once at the end. A piece of text can be several words.
- The stream ends with `event: done` and `data: {}`, so `Outcome` is `done {}`.

The endpoint only previews a revision, so the file is unchanged:

```powershell
(Get-FileHash $decisionFile).Hash -eq $before
```

Expected: `True`.

### 12.4 Check what the model was given and told

First check `$result.Reply` from the decision note. These show that the whole artifact and its linked events reached the model, with the ADR starter's guidance:

- It is a complete Markdown body: no frontmatter, no introduction or closing remark, and no code fence around the whole reply.
- It keeps the transactional outbox decision.
- It has `## Context`, `## Decision`, and `## Consequences`.
- It uses facts found only in the linked events, such as the 47 lost orders or why two-phase commit was rejected. The latter will probably appear under `## Alternatives Considered`.
- It does not mention the Marigold room, from the unlinked event:

```powershell
$result.Reply -match 'Marigold'
```

Expected: `False`.

Now try a note with the Plan guidance, and one with none. The plan leaves out ownership and risks. The other note is rough, and also cites an event that does not exist:

```powershell
$aiPlan = New-Entry @{
    type            = 'note'
    starter         = ($starters | Where-Object title -eq 'Plan').slug
    title           = 'Roll out the outbox'
    'source-events' = @($outage.slug)
    body            = "1. Add an outbox table.`n2. Publish from it.`n3. Switch over."
}
$planResult = Invoke-Enhance $aiPlan.slug
$planResult.Outcome
$planResult.Reply
```

```powershell
$aiNote = New-Entry @{
    type            = 'note'
    title           = 'Retry thoughts'
    'source-events' = @('2026-01-01T1200-ghost-entry')
    body            = 'retries... we should maybe back off? the consumer hammers the db when it fails, dead letters would help but who reads them. also idempotency, check that first'
}
$noteResult = Invoke-Enhance $aiNote.slug
$noteResult.Outcome
$noteResult.Reply
```

Expected: both outcomes are `done {}`. The plan reply deals with gaps such as assumptions, missing steps, ownership, and risks, and says what is still open rather than inventing it. The note reply says the same things as the original in clearer prose, with headings. The missing event does not stop the request.

### 12.5 Entries that cannot be enhanced

These are refused before the provider is called, so they cost nothing:

```powershell
$aiSnapshot = New-Entry @{
    type            = 'snapshot'
    title           = 'Outbox decision snapshot'
    'snapshot-of'   = $aiDecision.slug
    'snapshot-date' = '2026-11-30'
    body            = 'Frozen text.'
}

$outage.slug, $aiSnapshot.slug, '2026-01-01T1200-ghost-entry' | ForEach-Object {
    $status = curl.exe -sS -o $responseFile -w '%{http_code}' -X POST "$api/ai/enhance/$_"
    "$_ -> $status"
}
```

Expected: `400` for the event, `400` for the snapshot, and `404` for the missing entry.

### 12.6 Provider failures

Each check overrides one setting in the **API terminal**. **Restart** after each override, then run this in the **test terminal**:

```powershell
(Invoke-Enhance $aiNote.slug).Outcome
```

Once the stream has started, the status is already `200`, so a failure arrives as an `error` event. A reply that ends this way is incomplete and must not be applied.

**A rejected key.** This override is a deliberately invalid value, not your key:

```powershell
$env:WORK_DIARY_ANTHROPIC_API_KEY = 'invalid-key-for-testing'
```

For OpenAI, override `WORK_DIARY_OPENAI_API_KEY` instead. Expected: `error {"reason":"provider_error","message":"The AI provider request failed"}`. The API terminal warns `AI request failed: AuthenticationError (HTTP 401)`.

**A silent provider.** Remove the previous override, then allow only 1 ms of silence:

```powershell
Remove-Item Env:WORK_DIARY_ANTHROPIC_API_KEY
$env:WORK_DIARY_AI_TIMEOUT_MS = '1'
```

If you are testing OpenAI, remove `Env:WORK_DIARY_OPENAI_API_KEY` instead. Expected: `error {"reason":"timeout","message":"The AI provider stopped responding"}`.

**A cut-off reply (Anthropic only).** Remove the previous override, then set a very low output limit:

```powershell
Remove-Item Env:WORK_DIARY_AI_TIMEOUT_MS
$env:WORK_DIARY_ANTHROPIC_MAX_TOKENS = '20'
```

Expected: an outcome starting `error {"reason":"provider_error"`, never `done {}`. There may be little or no text before it, because the limit includes thinking.

When you finish, remove the last override. For Anthropic:

```powershell
Remove-Item Env:WORK_DIARY_ANTHROPIC_MAX_TOKENS
```

If you stopped after the timeout check, remove `Env:WORK_DIARY_AI_TIMEOUT_MS` instead.

The API terminal also prints a `DEBUG` line with the details of each failure. A provider's error message can quote the entry, which is why the details appear only at that level.

---

## Clean up

Stop the app. In the **API terminal**, remove the override so the next start uses `.env` again:

```powershell
Remove-Item Env:WORK_DIARY_ROOT
```

If you set AI settings in `.env` only for this walkthrough, remove them. Otherwise Enhance stays enabled for your own entries.

In the **test terminal**:

```powershell
Remove-Item -Recurse -Force $vault
Remove-Item Env:WD_DB -ErrorAction Ignore
```

---

## Checklist

| Issue | Acceptance criterion | Section |
|---|---|---|
| #31 | `npm install` works at the root | 1 |
| #31 | `npm start` launches the API and Vite | 2 |
| #31 | `POST`, `GET`, `PUT`, and `DELETE` work on files under `YYYY/MM/` | 6–9 |
| #31 | `ui` and `api` both import the shared DTOs | 1 (build and typecheck) |
| #31 | `.env.example` lists the variables | Read [.env.example](../../.env.example) |
| #31, #33 | Backend HTTP tests pass against a temporary content root | 1 |
| #32, #86 | An empty vault gets an event, a note citing it through `source-events`, and ADR and Plan starters | 2.2 |
| #32 | Seeded entries have valid base frontmatter | 2.2 |
| #32 | A populated vault is not seeded again | 3.1 |
| #32 | `.work-diary/` and `.env` are added to `.gitignore` | 2.3 |
| #32 | Bootstrapping twice does not duplicate them | 11 |
| #33 | The database is created at the expected path | 2.1 |
| #33 | Files present at startup are indexed | 3.1 |
| #33 | `GET /api/entries` is ordered by date, newest first | 3.1 |
| #33 | Search covers title, tags, and body, ranked by BM25 | 4.1 |
| #33 | Search results include a snippet | 4.2 |
| #33 | Links are indexed from `source-events` | 5, 6.6 |
| #34 | A configured provider, key, and model stream a server-sent event response | 12.3 |
| #34 | The prompt includes the artifact's frontmatter and body, and the full text of linked source events | 12.4 (judged from the reply; exact contents are covered by the automated tests) |
| #34 | What the model is told depends on the artifact: here, on a note's guidance | 12.4 (judged from the replies) |
| #34 | An `event` or `snapshot` returns `400` | 12.5 |
| #34 | With no provider configured, `503` and `{"reason":"not_configured"}` | 12.1 |
| #34 | Backend tests pass with a stand-in provider and make no real calls | 1 |
| #86 | A note created from the seeded ADR starter has its headings, tag, and guidance | 2.4 |
