#!/usr/bin/env python3
"""Migrates a diary written before starters replaced the `adr` and `plan` types (issues #83-#87).

A dry run unless --apply is given. Needs Python 3.9 or later and nothing outside the standard
library. See docs/migrating-to-starters.md.

Frontmatter is edited line by line, as the app's frontmatter-splice.ts does, so that comments,
quoting, line endings and the body stay as written. A file whose fields have a shape that cannot
be edited that way is left alone and reported.
"""

from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import os
import posixpath
import re
import shutil
import socket
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import quote, unquote

BOM = "\ufeff"
INDEX_DIR = ".work-diary"
INDEX_FILES = ("index.db", "index.db-journal", "index.db-wal", "index.db-shm")
BACKUP_PREFIX = "migration-backup-"
RETIRED_TYPES = ("adr", "plan")
LINK_FIELDS = (("superseded-by", "Superseded by"), ("related-adrs", "Related"))
GUIDANCE_FIELD = "enhance-instruction"

# What AI Enhance was told about each retired type, and what the app now seeds each starter with.
# Kept the same as packages/api/src/bootstrap/seed-entries.ts, which a test checks.
GUIDANCE = {
    "adr": (
        "The artifact is an architecture decision record. Identify any of the required sections "
        "## Context, ## Decision and ## Consequences that are missing, and add them. Write content "
        "for sections that are empty or thin. If there is no ## Alternatives Considered section and "
        "the evidence shows other options, add one."
    ),
    "plan": (
        "The artifact is an implementation plan. Identify unstated assumptions, missing steps, "
        "unclear ownership and unaddressed risks, and work them into a revised plan, expanding or "
        "restructuring it where that helps."
    ),
}
STARTERS = (
    ("ADR", "adr", "## Context\n\n## Decision\n\n## Consequences\n\n## Alternatives Considered"),
    ("Plan", "plan", "## Goal\n\n## Steps\n\n## Risks"),
)

FRONTMATTER = re.compile(r"\A(\ufeff?---[ \t]*)(\r?\n)(.*?)(\r?\n)---", re.S)
SLUG = re.compile(r"\d{4}-\d{2}-\d{2}T\d{4}-[^/\\]*")


class Unsupported(Exception):
    """A field written in a way this script will not risk editing."""


# --- Frontmatter -------------------------------------------------------------------------------


class Document:
    def __init__(self, raw: str):
        match = FRONTMATTER.match(raw)
        self.has_frontmatter = match is not None
        if match:
            self.opening, self.eol, frontmatter, self.closing_eol = match.groups()
            self.lines = re.split(r"\r?\n", frontmatter)
            self.body = raw[match.end() :]
        else:
            self.eol, self.lines, self.body = "\n", [], raw

    def text(self) -> str:
        frontmatter = self.eol.join(self.lines)
        return f"{self.opening}{self.eol}{frontmatter}{self.closing_eol}---{self.body}"

    def span(self, key: str) -> tuple[int, int] | None:
        """The lines `key` and its value take up, or None where the field is absent."""
        pattern = re.compile(rf"{re.escape(key)}:(\s|$)")
        starts = [i for i, line in enumerate(self.lines) if pattern.match(line)]
        if not starts:
            return None
        if len(starts) > 1:
            raise Unsupported(f"`{key}` is written more than once")
        start = starts[0]
        value = self.lines[start][len(key) + 1 :].strip()
        opens_list = value == "" or value.startswith("#")
        block = value[:1] in ("|", ">")
        end = start + 1
        for i in range(start + 1, len(self.lines)):
            line = self.lines[i]
            if not line.strip():
                continue
            if line[0] in " \t" or (opens_list and re.match(r"-(\s|$)", line)):
                # An indented comment is not part of a plain value.
                if block or not line.lstrip().startswith("#"):
                    end = i + 1
            elif not line.startswith("#"):
                break
        return start, end

    def values(self, key: str) -> tuple[str, list[str]]:
        """The field's shape ('absent', 'scalar', 'flow' or 'block') and its values as text."""
        span = self.span(key)
        if span is None:
            return "absent", []
        start, end = span
        value = self.lines[start][len(key) + 1 :].strip()
        rest = [l for l in self.lines[start + 1 : end] if l.strip() and not l.lstrip().startswith("#")]
        if value == "" or value.startswith("#"):
            items = []
            for line in rest:
                item = re.match(r"\s*-(?:\s+(.*))?$", line)
                if not item:
                    raise Unsupported(f"`{key}` is not a simple list")
                parsed = scalar(item.group(1) or "", key)
                if parsed is not None:
                    items.append(parsed)
            if rest:
                return "block", items
            return "scalar", []
        if rest:
            raise Unsupported(f"`{key}` runs over several lines")
        if value.startswith("["):
            return "flow", flow_items(value, key)
        parsed = scalar(value, key)
        return "scalar", [] if parsed is None else [parsed]

    def one(self, key: str) -> str:
        """The field as a single piece of text; '' where it is absent or is not one."""
        try:
            shape, items = self.values(key)
        except Unsupported:
            return ""
        return items[0] if shape == "scalar" and items else ""

    def replace(self, key: str, new_lines: list[str]) -> None:
        """Puts `new_lines` in place of the field, or at the end where it is absent."""
        span = self.span(key)
        start, end = span if span else (len(self.lines), len(self.lines))
        self.lines[start:end] = new_lines


def scalar(text: str, key: str) -> str | None:
    text = text.strip()
    quoted = re.match(r"""("(?:\\.|[^"\\])*"|'(?:''|[^'])*')\s*(?:#.*)?$""", text)
    if quoted:
        token = quoted.group(1)
        if token.startswith("'"):
            return token[1:-1].replace("''", "'")
        try:
            return json.loads(token)
        except ValueError:
            raise Unsupported(f"`{key}` uses a quoting this script cannot read") from None
    text = re.sub(r"(^|\s)#.*$", "", text).strip()
    if text[:1] in ('"', "'", "[", "{", "|", ">", "&", "*", "!") or re.search(r":(\s|$)", text):
        raise Unsupported(f"`{key}` is not a plain value")
    return None if text in ("", "~", "null", "Null", "NULL") else text


def flow_items(value: str, key: str) -> list[str]:
    match = re.match(r"""\[((?:"(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^\[\]{}"'#])*)\]\s*(?:#.*)?$""", value)
    if not match:
        raise Unsupported(f"`{key}` is not a simple list")
    tokens = re.findall(r"""(?:"(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^,"'])+""", match.group(1))
    return [item for item in (scalar(t, key) for t in tokens) if item is not None]


def yaml_string(value: str) -> str:
    """`value` as a YAML scalar: bare where that reads back as the same text."""
    reserved = {"true", "false", "null", "yes", "no", "on", "off"}
    if re.fullmatch(r"[A-Za-z][\w.-]*", value, re.ASCII) and value.lower() not in reserved:
        return value
    return json.dumps(value, ensure_ascii=False)


def normalise_tag(tag: str) -> str:
    """As normaliseTag in packages/shared."""
    return re.sub(r"\s+", "-", tag.strip().lower())


def add_tag(doc: Document, tag: str) -> bool:
    shape, tags = doc.values("tags")
    if any(normalise_tag(t) == tag for t in tags):
        return False
    if shape == "block":
        _, end = doc.span("tags")
        items = [l for l in doc.lines[: end] if re.match(r"\s*-(\s|$)", l)]
        indent = re.match(r"\s*", items[-1]).group()
        doc.lines.insert(end, f"{indent}- {tag}")
    elif shape == "flow" and tags:
        start, _ = doc.span("tags")
        doc.lines[start] = re.sub(r"\](\s*(#.*)?)$", lambda m: f", {tag}]{m.group(1)}", doc.lines[start])
    else:
        doc.replace("tags", ["tags:", *(f"  - {yaml_string(t)}" for t in [*tags, tag])])
    return True


# --- Links -------------------------------------------------------------------------------------


def without_code(body: str) -> tuple[str, bool]:
    """The body with its code taken out, and whether a code fence is left open at its end."""
    kept, fence = [], None
    for line in body.splitlines():
        marker = re.match(r" {0,3}(`{3,}|~{3,})(.*)$", line)
        if fence is None and marker:
            fence = marker.group(1)
        elif fence is not None:
            if marker and marker.group(1).startswith(fence) and not marker.group(2).strip():
                fence = None
        else:
            kept.append(line)
    return re.sub(r"(`+)(?:(?!\1).)+?\1", "", "\n".join(kept), flags=re.S), fence is not None


def linked_slug(href: str) -> str | None:
    """As linkedSlug in packages/shared."""
    if re.match(r"[a-z][a-z0-9+.-]*:", href, re.I) or href.startswith("/"):
        return None
    name = unquote(re.split(r"[?#]", href)[0].split("/")[-1])
    stem = name[:-3] if name.endswith(".md") else ""
    return stem if SLUG.fullmatch(stem) else None


def linked_slugs(body: str) -> set[str]:
    text, _ = without_code(body)
    hrefs = re.findall(r"\]\(\s*<?([^)\s>]+)", text)
    hrefs += re.findall(r"^ {0,3}\[[^\]]+\]:\s*<?([^\s>]+)", text, re.M)
    return {slug for slug in map(linked_slug, hrefs) if slug}


# --- The vault ---------------------------------------------------------------------------------


def markdown_files(root: Path, symlinks: list[Path]):
    """Every .md file below `root`, skipping dot-directories and node_modules as the app does."""
    for folder, dirs, files in os.walk(root):
        dirs[:] = sorted(d for d in dirs if not d.startswith(".") and d != "node_modules")
        for name in sorted(files):
            if name.endswith(".md"):
                path = Path(folder, name)
                if path.is_symlink():
                    symlinks.append(path)
                else:
                    yield path


class Entry:
    def __init__(self, root: Path, path: Path, raw: str):
        self.path = path
        self.rel = path.relative_to(root).as_posix()
        self.slug = path.stem
        self.raw = raw
        self.doc = Document(raw)
        self.type = self.doc.one("type")
        self.title = self.doc.one("title") or self.slug


class Plan:
    """What a migration would do, worked out before anything is written."""

    def __init__(self) -> None:
        self.changes: dict[str, str] = {}  # path relative to the root -> new text
        self.originals: dict[str, bytes] = {}
        self.created: dict[str, str] = {}
        self.notes: dict[str, list[str]] = {}
        self.warnings: list[str] = []
        self.converted: set[str] = set()

    def note(self, rel: str, message: str) -> None:
        self.notes.setdefault(rel, []).append(message)

    def warn(self, message: str) -> None:
        self.warnings.append(message)


def read_entries(root: Path, plan: Plan) -> list[Entry]:
    entries, symlinks = [], []
    for path in markdown_files(root, symlinks):
        data = path.read_bytes()
        try:
            entry = Entry(root, path, data.decode("utf-8"))
        except UnicodeDecodeError:
            plan.warn(f"{path.relative_to(root).as_posix()}: not UTF-8, left alone")
            continue
        except Unsupported as err:
            plan.warn(f"{path.relative_to(root).as_posix()}: {err}, left alone")
            continue
        plan.originals[entry.rel] = data
        entries.append(entry)
    for path in symlinks:
        plan.warn(f"{path.relative_to(root).as_posix()}: a symlink, left alone")
    return entries


def related_section(entry: Entry, targets: dict[str, Entry], plan: Plan) -> None:
    """Moves the entry's `superseded-by` and `related-adrs` into links at the end of its body."""
    doc = entry.doc
    present = [(field, label) for field, label in LINK_FIELDS if doc.span(field)]
    if not present:
        return
    if without_code(doc.body)[1]:
        raise Unsupported("its body ends inside a code fence, so a link added there would not be one")

    linked = linked_slugs(doc.body)
    lines, missing = [], []
    for field, label in present:
        _, values = doc.values(field)
        for value in filter(str.strip, values):  # the old app wrote unset fields as ''
            slug = value[:-3] if value.endswith(".md") else value
            target = targets.get(slug)
            if target and SLUG.fullmatch(slug):
                if slug in linked:
                    continue
                linked.add(slug)
                title = re.sub(r"([\\\[\]])", r"\\\1", " ".join(target.title.split()))
                href = quote(posixpath.relpath(target.rel, posixpath.dirname(entry.rel) or "."))
                lines.append(f"- {label}: [{title}]({href})")
            else:
                shown = " ".join(value.replace("`", "'").split())
                lines.append(f"- {label}: `{shown}` (not found)")
                missing.append(f"{field} -> {shown}")

    for field, _ in present:
        doc.replace(field, [])
        plan.note(entry.rel, f"remove `{field}`")
    if lines:
        eol = doc.eol
        doc.body = doc.body.rstrip("\r\n") + eol * 2 + "## Related" + eol * 2 + eol.join(lines) + eol
        plan.note(entry.rel, f"add {len(lines)} line(s) under `## Related`")
    for item in missing:
        plan.warn(f"{entry.rel}: {item} has no entry to link to; kept as text")


def migrate_entry(entry: Entry, targets: dict[str, Entry], plan: Plan, guidance: bool, drop: bool) -> None:
    doc = entry.doc
    retired = entry.type in RETIRED_TYPES
    if not retired and entry.type != "note":
        leftover = [f for f, _ in LINK_FIELDS if any(l.startswith(f"{f}:") for l in doc.lines)]
        if leftover and entry.type != "snapshot":
            plan.warn(f"{entry.rel}: a `{entry.type}` entry holds {', '.join(leftover)}; left as it is")
        return

    if retired:
        start, end = doc.span("type")
        doc.lines[start] = re.sub(rf"""(["']?){entry.type}\1""", "note", doc.lines[start], count=1)
        plan.note(entry.rel, f"type {entry.type} -> note")
        if add_tag(doc, entry.type):
            plan.note(entry.rel, f"add tag `{entry.type}`")
        if guidance and not doc.span(GUIDANCE_FIELD):
            doc.replace(GUIDANCE_FIELD, [f"{GUIDANCE_FIELD}: {json.dumps(GUIDANCE[entry.type])}"])
            plan.note(entry.rel, "add guidance")

    related_section(entry, targets, plan)

    if drop and doc.span("decision-date"):
        doc.replace("decision-date", [])
        plan.note(entry.rel, "remove `decision-date`")


def starter_file(slug: str, date: str, title: str, tag: str, body: str) -> str:
    return "\n".join(
        [
            "---",
            f"id: {slug}",
            f"date: '{date}'",
            "type: starter",
            f"title: {title}",
            "tags:",
            f"  - {tag}",
            "author: ''",
            f"{GUIDANCE_FIELD}: {json.dumps(GUIDANCE[tag])}",
            "---",
            body,
            "",
        ]
    )


def build_plan(
    root: Path,
    guidance: bool = True,
    drop_legacy: bool = False,
    add_starters: bool = False,
    now: datetime.datetime | None = None,
) -> Plan:
    plan = Plan()
    entries = read_entries(root, plan)

    # A link names a file by its slug alone. Where two files share one, the app's own layout wins.
    targets: dict[str, Entry] = {}
    for entry in sorted(entries, key=lambda e: e.rel != f"{e.slug[:4]}/{e.slug[5:7]}/{e.slug}.md"):
        targets.setdefault(entry.slug, entry)

    def attempt(entry: Entry, change) -> bool:
        """Runs `change` on the entry, keeping all of its edits or none."""
        notes = len(plan.notes.get(entry.rel, []))
        warnings = len(plan.warnings)
        try:
            change()
        except Unsupported as err:
            del plan.notes.get(entry.rel, [])[notes:]
            if not plan.notes.get(entry.rel):
                plan.notes.pop(entry.rel, None)
            del plan.warnings[warnings:]
            plan.warn(f"{entry.rel}: {err}, left alone")
            return False
        if entry.doc.has_frontmatter and entry.doc.text() != entry.raw:
            plan.changes[entry.rel] = entry.doc.text()
        return True

    for entry in entries:
        if entry.type == "snapshot":
            continue
        retired = entry.type if entry.type in RETIRED_TYPES else None
        if attempt(entry, lambda: migrate_entry(entry, targets, plan, guidance, drop_legacy)) and retired:
            plan.converted.add(entry.slug)

    # Restoring a snapshot gives the live entry the snapshot's tags, so they need the tag as well.
    tags_of_retired = {e.slug: e.type for e in entries if e.slug in plan.converted}
    for entry in entries:
        tag = tags_of_retired.get(entry.doc.one("snapshot-of")) if entry.type == "snapshot" else None
        if tag:

            def tag_snapshot() -> None:
                if add_tag(entry.doc, tag):
                    plan.note(entry.rel, f"add tag `{tag}` (snapshot)")

            attempt(entry, tag_snapshot)

    if add_starters:
        now = now or datetime.datetime.now()
        existing = {e.title.strip().lower() for e in entries if e.type == "starter"}
        stamp = now.strftime("%Y-%m-%dT%H%M")
        for title, tag, body in STARTERS:
            if title.lower() in existing:
                continue
            n = 1
            while True:
                slug = f"{stamp}-{tag}" + (f"-{n}" if n > 1 else "")
                rel = f"{stamp[:4]}/{stamp[5:7]}/{slug}.md"
                if slug not in targets and not (root / rel).exists():
                    break
                n += 1
            plan.created[rel] = starter_file(slug, now.strftime("%Y-%m-%dT%H:%M"), title, tag, body)
            plan.note(rel, f"create the {title} starter")

    return plan


# --- Writing -----------------------------------------------------------------------------------


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def write_atomically(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(handle, "wb") as file:
            file.write(data)
        if path.exists():
            shutil.copymode(path, temporary)
        elif os.name != "nt":
            os.chmod(temporary, 0o644)  # mkstemp's files are private to their owner
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.remove(temporary)


def delete_index(root: Path) -> None:
    """The index is derived from the files, and the app builds it anew each time it starts."""
    for name in INDEX_FILES:
        try:
            (root / INDEX_DIR / name).unlink()
        except FileNotFoundError:
            pass
        except PermissionError:
            raise SystemExit(f"error: {name} is in use. Stop the app, then run this again.") from None


def apply_plan(root: Path, plan: Plan, now: datetime.datetime | None = None) -> Path | None:
    """Writes the plan out, having first copied every file it changes. Returns the backup folder."""
    if not plan.changes and not plan.created:
        return None
    delete_index(root)  # first: it fails while the app holds the index open on Windows

    stamp = (now or datetime.datetime.now()).strftime("%Y%m%d-%H%M%S")
    backup, n = root / INDEX_DIR / f"{BACKUP_PREFIX}{stamp}", 1
    while backup.exists():
        n += 1
        backup = root / INDEX_DIR / f"{BACKUP_PREFIX}{stamp}-{n}"

    for rel in plan.changes:
        if (root / rel).read_bytes() != plan.originals[rel]:
            raise SystemExit(f"error: {rel} changed while this was running. Nothing was written.")
        write_atomically(backup / "files" / rel, plan.originals[rel])

    changes = {rel: text.encode("utf-8") for rel, text in plan.changes.items()}
    created = {rel: text.encode("utf-8") for rel, text in plan.created.items()}
    # Before the first change, so that a run cut short can still be undone.
    manifest = {
        "changed": {rel: digest(data) for rel, data in changes.items()},
        "created": {rel: digest(data) for rel, data in created.items()},
    }
    write_atomically(backup / "manifest.json", json.dumps(manifest, indent=2).encode("utf-8"))

    for rel, data in {**changes, **created}.items():
        write_atomically(root / rel, data)
    return backup


def restore(root: Path, backup: Path, force: bool = False) -> int:
    manifest = json.loads((backup / "manifest.json").read_text(encoding="utf-8"))
    originals = {rel: (backup / "files" / rel).read_bytes() for rel in manifest["changed"]}

    edited = []
    for rel, after in {**manifest["changed"], **manifest["created"]}.items():
        path = root / rel
        if not path.exists():
            continue
        current = path.read_bytes()
        if digest(current) != after and current != originals.get(rel):
            edited.append(rel)
    if edited and not force:
        print("Changed since the migration, so nothing was restored (--force overwrites them):")
        for rel in edited:
            print(f"  {rel}")
        return 1

    delete_index(root)
    for rel, data in originals.items():
        write_atomically(root / rel, data)
    for rel in manifest["created"]:
        if (root / rel).exists():
            (root / rel).unlink()
    print(f"Restored {len(originals)} file(s) and removed {len(manifest['created'])}.")
    return 0


# --- Command line ------------------------------------------------------------------------------


def env_file_value(name: str) -> str | None:
    """One variable of the .env file the app reads, at the repository's root."""
    try:
        text = (Path(__file__).resolve().parent.parent / ".env").read_text(encoding="utf-8-sig")
    except (FileNotFoundError, UnicodeDecodeError):
        return None
    match = re.search(rf"^[ \t]*(?:export[ \t]+)?{name}[ \t]*=[ \t]*(.*)$", text, re.M)
    if not match:
        return None
    value = match.group(1).strip()
    quoted = re.match(r"""(["'])(.*?)\1""", value)
    return (quoted.group(2) if quoted else value.split("#")[0].strip()) or None


def resolve_root(argument: str | None) -> tuple[Path, str]:
    if argument:
        return Path(argument).expanduser().resolve(), "--root"
    if os.environ.get("WORK_DIARY_ROOT"):
        return Path(os.environ["WORK_DIARY_ROOT"]).resolve(), "WORK_DIARY_ROOT"
    configured = env_file_value("WORK_DIARY_ROOT")
    if configured:
        repo = Path(__file__).resolve().parent.parent
        return (repo / configured).resolve(), ".env"
    return Path.cwd(), "the current folder"


def diaries_within(root: Path) -> list[Path]:
    """Folders just below `root` that the app has used as a diary, where `root` itself is none."""
    if (root / INDEX_DIR).is_dir():
        return []
    return sorted(child.parent for child in root.glob(f"*/{INDEX_DIR}") if child.is_dir())


def app_is_running() -> int | None:
    """The port the app's API answers on, if it does."""
    try:
        port = int(os.environ.get("PORT") or env_file_value("PORT") or 3001)
        with socket.create_connection(("127.0.0.1", port), timeout=1):
            return port
    except (OSError, ValueError):
        return None


def uncommitted_changes(root: Path) -> bool:
    try:
        result = subprocess.run(
            ["git", "-C", str(root), "status", "--porcelain", "--", "."],
            capture_output=True,
            timeout=30,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0 and bool(result.stdout.strip())


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Migrate a diary from the `adr` and `plan` types to starters.")
    parser.add_argument("--root", help="the diary folder (default: WORK_DIARY_ROOT, then .env, then here)")
    parser.add_argument("--apply", action="store_true", help="write the changes; without it, only report them")
    parser.add_argument("--no-guidance", action="store_true", help="do not give migrated entries guidance")
    parser.add_argument("--add-starters", action="store_true", help="also add the ADR and Plan starters")
    parser.add_argument("--drop-legacy-fields", action="store_true", help="remove `decision-date`")
    parser.add_argument("--restore", metavar="BACKUP", help="put back the files a migration changed")
    parser.add_argument("--force", action="store_true", help="with --restore, overwrite later edits")
    parser.add_argument("--ignore-running-app", action="store_true", help="write although the app's port answers")
    args = parser.parse_args(argv)
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="replace")  # a title may hold what the console cannot show

    root, source = resolve_root(args.root)
    if not root.is_dir():
        print(f"error: {root} is not a folder", file=sys.stderr)
        return 2
    print(f"Diary: {root} (from {source})")

    inner = diaries_within(root)
    if inner:
        found = " or ".join(f'--root "{folder}"' for folder in inner)
        print(f"error: the diary is a folder further down. Run again with {found}.", file=sys.stderr)
        return 2

    if (args.apply or args.restore) and not args.ignore_running_app:
        port = app_is_running()
        if port:
            print(
                f"error: something answers on port {port}. Stop the app first, "
                "or pass --ignore-running-app if that is something else.",
                file=sys.stderr,
            )
            return 2

    if args.restore:
        backup = Path(args.restore).expanduser().resolve()
        if not (backup / "manifest.json").is_file():
            print(f"error: {backup} is not a migration backup", file=sys.stderr)
            return 2
        return restore(root, backup, args.force)

    plan = build_plan(root, not args.no_guidance, args.drop_legacy_fields, args.add_starters)
    for rel in sorted(plan.notes):
        print(f"  {rel}: {'; '.join(plan.notes[rel])}")
    if plan.warnings:
        print("\nNeeds your attention:")
        for message in plan.warnings:
            print(f"  {message}")

    total = f"{len(plan.changes)} file(s) to change, {len(plan.created)} to create"
    if not plan.changes and not plan.created:
        print("\nNothing to migrate.")
    elif not args.apply:
        print(f"\nDry run: {total}. Nothing was written. Add --apply to write.")
    else:
        if uncommitted_changes(root):
            print("\nNote: the diary has uncommitted git changes. The backup covers the files changed here.")
        backup = apply_plan(root, plan)
        print(f"\nDone: {total.replace('to change', 'changed').replace('to create', 'created')}.")
        print(f"Backup: {backup}")
        print("Start the app to rebuild the search index.")

    if plan.converted:
        print("\nBookmarked filters: type=adr is now tags=adr, and type=plan is now tags=plan.")
    return 1 if plan.warnings else 0


if __name__ == "__main__":
    sys.exit(main())
