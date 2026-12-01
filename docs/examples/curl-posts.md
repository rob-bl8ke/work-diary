# Manual API exercise with cURL

This walkthrough checks, by hand, the acceptance criteria of the issues built so far:

- [#31](https://github.com/rob-bl8ke/work-diary/issues/31): monorepo scaffold and content-root file I/O
- [#32](https://github.com/rob-bl8ke/work-diary/issues/32): bootstrap and first-run seeding
- [#33](https://github.com/rob-bl8ke/work-diary/issues/33): SQLite FTS5 index and search endpoint

The [checklist](#checklist) at the end maps each criterion to a section.

| Method | Path | What it does | Success status |
|---|---|---|---|
| `GET` | `/entries` | Lists every indexed entry, newest first | `200` |
| `GET` | `/search?q=` | Full-text search, best match first, with a body `snippet` | `200` |
| `POST` | `/entries` | Creates a timestamped Markdown entry | `201` |
| `GET` | `/entries/:slug` | Reads one entry | `200` |
| `PUT` | `/entries/:slug` | Updates frontmatter and body | `200` |
| `DELETE` | `/entries/:slug` | Deletes one entry | `204` |

The examples assume PowerShell 7 and two terminals, both in the repo root:

- **API terminal:** runs the app.
- **Test terminal:** runs everything else. Keep the same one throughout so its variables persist.

Run the sections in order. Later ones use files and variables from earlier ones.

## Before you start

The walkthrough uses a throwaway vault in your temp folder, so your own entries are not touched. A vault outside any Git repository also lets you watch the API create its `.gitignore`.

Stop the app if it is already running. Then, in the **test terminal**, set the variables and clear any vault left by an earlier run:

```powershell
$vault = Join-Path $env:TEMP 'work-diary-walkthrough'
if (Test-Path $vault) { Remove-Item -Recurse -Force $vault }

$api = 'http://localhost:3001'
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
curl.exe -sS -o NUL -w 'UI proxy: %{http_code}\n' http://localhost:5173/entries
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

### 2.2 One event and one ADR were seeded

```powershell
$seeded = curl.exe -sS $base | ConvertFrom-Json
$seeded | Format-Table type, slug, title

$seedEventSlug = ($seeded | Where-Object type -eq 'event').slug
$seedAdrSlug = ($seeded | Where-Object type -eq 'adr').slug
```

Expected: exactly two rows, one `event` and one `adr`.

Read both files and check their frontmatter:

```powershell
$seeded | ForEach-Object {
    $entry = curl.exe -sS "$base/$($_.slug)" | ConvertFrom-Json
    "--- $($entry.slug)"
    $entry.frontmatter | Format-List
}
```

Expected:

- Both have `id`, `date`, `type`, `title`, `tags`, `service`, and `author`. `service` and `author` are empty.
- The ADR's `source-events` contains the event's slug.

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

## 3. Index existing files at startup

Now add Markdown files by hand. Each of the first five contains `hello` in a particular place, and the last one does not contain it at all. Their fixed dates make the ordering predictable.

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

New-Fixture '2026-01-04T0900-in-service' `
    "date: 2026-01-04T09:00`ntype: note`ntitle: Service match`nservice: hello-api" `
    'The word is only in the service name.'

New-Fixture '2026-01-05T0900-long-report' `
    "date: 2026-01-05T09:00`ntype: note`ntitle: Long report`nsource-events: [2026-01-06T0900-quiet-day]" `
    ('This report covers deployment, monitoring, alerting, and capacity planning. ' * 6 + 'One person said hello. ' + 'The remaining actions concern dashboards and on-call rotas. ' * 6)

New-Fixture '2026-01-06T0900-quiet-day' `
    "date: 2026-01-06T09:00`ntype: event`ntitle: Quiet day" `
    'Nothing to report.'

(curl.exe -sS $base | ConvertFrom-Json).Count
```

Expected: `2`. Files created outside the API are not indexed while it is running.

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

- `8` entries: the two seeded ones and six hand-made ones. The restart did not seed again.
- The seeded pair comes first. The hand-made files follow from `06` January down to `01` January. The seeded pair shares a date, so those two are ordered by slug.

## 4. `GET /search?q=` — full-text search

### 4.1 Matches in every field, ranked by relevance

```powershell
Search-Diary 'hello' | Format-Table slug, title
```

Expected:

- Five results. `quiet-day` and the two seeded entries are absent.
- The matches cover the title, tags, service, and body.
- `retry-notes` is first although it is the oldest, because it is short and mentions `hello` three times.
- `long-report` is last although it is the newest match, because it mentions `hello` once in a long body. This order comes from BM25, not from dates.

### 4.2 Each result has a snippet

```powershell
Search-Diary 'hello' | Format-List slug, snippet
```

Expected:

- Every result has a `snippet` taken from its body.
- For `retry-notes` and `long-report`, the snippet shows the text around `hello`. A leading or trailing `…` means text was cut.
- For the title, tag, and service matches, the snippet is the start of the body.
- The matched word is not highlighted.

### 4.3 How the query is read

```powershell
"Prefix 'hel':       $(@(Search-Diary 'hel').Count)"
"Both words:         $(@(Search-Diary 'hello handler').Count)"
"No match:           $(@(Search-Diary 'xylophone').Count)"
"Punctuation only:   $(@(Search-Diary '!!!').Count)"
"Unbalanced quote:   $(@(Search-Diary 'hello"').Count)"
```

Expected, in order: `5`, `1`, `0`, `0`, `5`.

Every word must match, and each is treated as the start of a word. Punctuation is not read as search syntax, so an odd query does not cause an error.

## 5. The `links` table

No endpoint reads `links` yet, so query the database directly. This opens it read-only, so you can leave the API running. Run it from the repo root, where Node can find `better-sqlite3`.

```powershell
function Show-Links {
    @'
const Database = require('better-sqlite3');
const db = new Database(process.env.WD_DB, { readonly: true });
console.table(db.prepare('SELECT artifact_slug, event_slug FROM links ORDER BY artifact_slug').all());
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
| the seeded ADR's slug | the seeded event's slug |

Section 6 checks links created through the API.

---

## 6. `POST /entries` — create entries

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

### 6.2 Note with tags, service, and body

The read, update, and delete steps use this entry:

```powershell
$status = curl.exe -sS -o $responseFile -w '%{http_code}' -X POST $base `
  -H "Content-Type: application/json" `
  -d '{"type":"note","title":"API walkthrough note","tags":["scratch","curl"],"service":"work-diary","author":"rob","body":"Remember the zebra."}'
"POST note status: $status"

$note = Get-Content $responseFile -Raw | ConvertFrom-Json
$slug = $note.slug
$note | Format-List
```

Expected: `201`, with `body : Remember the zebra.`

### 6.3 ADR that cites two events

```powershell
$payload = @{
    type            = 'adr'
    title           = 'Use Kafka Outbox for Domain Event Publishing'
    tags            = @('architecture', 'kafka')
    service         = 'orders-api'
    status          = 'proposed'
    'decision-date' = '2026-11-30'
    'source-events' = @($seedEventSlug, $standup.slug)
    body            = "## Context`n`nWe need reliable publishing.`n`n## Decision`n`nUse the outbox pattern."
} | ConvertTo-Json -Compress

$status = curl.exe -sS -o $responseFile -w '%{http_code}' -X POST $base `
  -H "Content-Type: application/json" -d $payload
"POST adr status: $status"

$adr = Get-Content $responseFile -Raw | ConvertFrom-Json
$adr.frontmatter | Format-List
```

Expected: `201`, with `status`, `decision-date`, and both `source-events` in the frontmatter.

### 6.4 Plan linked to the ADR

```powershell
$payload = @{
    type            = 'plan'
    title           = 'Consumer retry implementation'
    status          = 'draft'
    'related-adrs'  = @($adr.slug)
    'source-events' = @($standup.slug)
    body            = "1. Add retry policy.`n2. Add dead-letter handling."
} | ConvertTo-Json -Compress

$status = curl.exe -sS -o $responseFile -w '%{http_code}' -X POST $base `
  -H "Content-Type: application/json" -d $payload
"POST plan status: $status"

$plan = Get-Content $responseFile -Raw | ConvertFrom-Json
$plan.frontmatter | Format-List
```

Expected: `201`.

### 6.5 Snapshot of the ADR

This sends `source-events` to show that a snapshot adds no links:

```powershell
$payload = @{
    type            = 'snapshot'
    title           = 'ADR at v2 ship'
    'snapshot-of'   = $adr.slug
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

- `13` entries.
- The search finds the walkthrough note.
- Five link rows: the earlier two, two for the new ADR, and one for the plan. The snapshot has none.

---

## 7. `GET /entries/:slug` — read entries

```powershell
$standup.slug, $note.slug, $adr.slug, $plan.slug, $snapshot.slug | ForEach-Object {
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
service: work-diary
author: rob
---
Remember the zebra.
```

Your date and time will differ. The files are the source of truth; the database is an index built from them.

---

## 8. `PUT /entries/:slug` — update an entry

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
- `type`, `service`, `author`, `id`, and `date` are preserved.
- The slug does not change when the title changes.

The index follows the update:

```powershell
"zebra:   $(@(Search-Diary 'zebra').Count)"
"giraffe: $(@(Search-Diary 'giraffe').Count)"
```

Expected: `zebra: 0` and `giraffe: 1`.

---

## 9. `DELETE /entries/:slug` — remove an entry

Delete the note, then the plan:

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

Expected: `11` entries, `giraffe: 0`, and four link rows. The plan's link is gone.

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

Expected: `2` entries, and `.gitignore` is unchanged, with one `.work-diary/` line and one `.env` line.

---

## Clean up

Stop the app. In the **API terminal**, remove the override so the next start uses `.env` again:

```powershell
Remove-Item Env:WORK_DIARY_ROOT
```

In the **test terminal**:

```powershell
Remove-Item -Recurse -Force $vault
Remove-Item Env:WD_DB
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
| #32 | An empty vault gets one event and one ADR, linked by `source-events` | 2.2 |
| #32 | Seeded entries have valid base frontmatter | 2.2 |
| #32 | A populated vault is not seeded again | 3.1 |
| #32 | `.work-diary/` and `.env` are added to `.gitignore` | 2.3 |
| #32 | Bootstrapping twice does not duplicate them | 11 |
| #33 | The database is created at the expected path | 2.1 |
| #33 | Files present at startup are indexed | 3.1 |
| #33 | `GET /entries` is ordered by date, newest first | 3.1 |
| #33 | Search covers title, tags, service, and body, ranked by BM25 | 4.1 |
| #33 | Search results include a snippet | 4.2 |
| #33 | `links` is filled from `source-events` | 5, 6.6 |
