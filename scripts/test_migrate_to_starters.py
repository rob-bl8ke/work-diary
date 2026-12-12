"""Run with: python -m unittest discover -s scripts"""

import contextlib
import datetime
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import migrate_to_starters as migrate

NOW = datetime.datetime(2026, 12, 12, 10, 0)
ADR = "2026-10-01T0900-use-react"
OLD = "2026-09-01T0900-use-vue"
PLAN = "2026-11-02T0900-ship-it"


def entry(type_, title, extra="", body="Body.\n", tags="tags: []\n"):
    return f"---\ntype: {type_}\ntitle: {title}\n{tags}{extra}---\n{body}"


class VaultTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)

    def write(self, slug, text):
        path = self.root / slug[:4] / slug[5:7] / f"{slug}.md"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode("utf-8"))
        return path

    def read(self, path):
        return path.read_bytes().decode("utf-8")

    def run_migration(self, **options):
        plan = migrate.build_plan(self.root, now=NOW, **options)
        return plan, migrate.apply_plan(self.root, plan, now=NOW)

    def snapshot_of_vault(self):
        return {p.relative_to(self.root): p.read_bytes() for p in self.root.rglob("*.md") if ".work-diary" not in p.parts}


class ConversionTest(VaultTest):
    def test_retired_types_become_tagged_notes_with_guidance(self):
        adr = self.write(ADR, entry("adr", "Use React", "status: accepted\n"))
        plan = self.write(PLAN, entry("plan", "Ship it"))
        self.run_migration()
        for path, tag in ((adr, "adr"), (plan, "plan")):
            text = self.read(path)
            self.assertIn("type: note\n", text)
            self.assertIn(f"tags:\n  - {tag}\n", text)
            self.assertIn(f"enhance-instruction: {json.dumps(migrate.GUIDANCE[tag])}\n", text)
        self.assertIn("status: accepted\n", self.read(adr))

    def test_tags_in_every_shape(self):
        shapes = {
            "tags:\n- ui\n": "tags:\n- ui\n- adr\n",
            "tags:\n    - ui\n": "tags:\n    - ui\n    - adr\n",
            "tags: [ui, 'a b'] # mine\n": "tags: [ui, 'a b', adr] # mine\n",
            "tags: ui\n": "tags:\n  - ui\n  - adr\n",
            "": "tags:\n  - adr\n",
            "tags:\n  - ADR\n": "tags:\n  - ADR\n",
        }
        for before, after in shapes.items():
            with self.subTest(before):
                path = self.write(ADR, entry("adr", "T", tags=before))
                self.run_migration(guidance=False)
                self.assertIn(after, self.read(path))

    def test_line_endings_bom_comments_and_body_are_kept(self):
        before = "﻿---\r\n# why\r\ntype: 'adr'  # kind\r\ntitle: T\r\ntags:\r\n  - a\r\n---\r\nBody.  \r\n\r\ntype: adr\r\n"
        path = self.write(ADR, before)
        self.run_migration(guidance=False)
        self.assertEqual(
            self.read(path),
            before.replace("'adr'  # kind", "note  # kind").replace("  - a\r\n", "  - a\r\n  - adr\r\n"),
        )

    def test_link_fields_become_links(self):
        self.write(OLD, entry("adr", '"Use [Vue]"'))
        path = self.write(ADR, entry("adr", "Use React", f"superseded-by: {OLD}\nrelated-adrs:\n  - {PLAN}\n  - ADR-0005\n"))
        self.write(PLAN, entry("plan", "Ship it"))
        plan, _ = self.run_migration()
        text = self.read(path)
        self.assertNotIn("superseded-by:", text)
        self.assertNotIn("related-adrs:", text)
        self.assertTrue(
            text.endswith(
                "Body.\n\n## Related\n\n"
                f"- Superseded by: [Use \\[Vue\\]](../09/{OLD}.md)\n"
                f"- Related: [Ship it](../11/{PLAN}.md)\n"
                "- Related: `ADR-0005` (not found)\n"
            ),
            text,
        )
        self.assertEqual(len(plan.warnings), 1)

    def test_an_empty_link_field_is_just_removed(self):
        path = self.write(ADR, entry("adr", "React", "superseded-by: ''\nrelated-adrs: []\n"))
        plan, _ = self.run_migration()
        self.assertNotIn("superseded-by", self.read(path))
        self.assertNotIn("related-adrs", self.read(path))
        self.assertNotIn("## Related", self.read(path))
        self.assertEqual(plan.warnings, [])

    def test_a_link_already_in_the_body_is_not_repeated(self):
        self.write(OLD, entry("adr", "Vue"))
        path = self.write(ADR, entry("adr", "React", f"superseded-by: {OLD}\n", f"See [Vue](../09/{OLD}.md).\n"))
        self.run_migration()
        self.assertNotIn("## Related", self.read(path))

    def test_an_open_code_fence_leaves_the_file_alone(self):
        self.write(OLD, entry("adr", "Vue"))
        before = entry("adr", "React", f"superseded-by: {OLD}\n", "```\ncode\n")
        path = self.write(ADR, before)
        plan, _ = self.run_migration()
        self.assertEqual(self.read(path), before)
        self.assertNotIn(ADR, " ".join(plan.notes))
        self.assertNotIn(ADR, plan.converted)

    def test_a_shape_that_cannot_be_edited_leaves_the_file_alone(self):
        before = entry("adr", "T", tags="tags: [a,\n  b]\n")
        path = self.write(ADR, before)
        plan, backup = self.run_migration()
        self.assertEqual(self.read(path), before)
        self.assertIsNone(backup)
        self.assertEqual(len(plan.warnings), 1)

    def test_snapshots_get_the_tag_and_keep_their_frozen_fields(self):
        self.write(ADR, entry("adr", "T"))
        frozen = self.write(
            "2026-10-05T0900-before", entry("snapshot", "Before", f"snapshot-of: {ADR}\nsuperseded-by: {OLD}\n")
        )
        self.run_migration()
        text = self.read(frozen)
        self.assertIn("type: snapshot\n", text)
        self.assertIn("tags:\n  - adr\n", text)
        self.assertIn(f"superseded-by: {OLD}\n", text)
        self.assertNotIn("enhance-instruction", text)

    def test_other_entries_are_untouched(self):
        self.write("2026-01-01T0900-note", entry("note", "N"))
        self.write("2026-01-01T0901-event", entry("event", "E"))
        (self.root / "README.md").write_text("# No frontmatter\n\ntype: adr\n", encoding="utf-8")
        plan = migrate.build_plan(self.root)
        self.assertEqual((plan.changes, plan.created, plan.warnings), ({}, {}, []))

    def test_decision_date_is_dropped_only_when_asked(self):
        path = self.write(ADR, entry("adr", "T", "decision-date: 2026-10-01\n"))
        self.run_migration()
        self.assertIn("decision-date", self.read(path))
        self.run_migration(drop_legacy=True)
        self.assertNotIn("decision-date", self.read(path))


class StarterTest(VaultTest):
    def test_starters_are_added_once(self):
        plan, _ = self.run_migration(add_starters=True)
        self.assertEqual(sorted(plan.created), ["2026/12/2026-12-12T1000-adr.md", "2026/12/2026-12-12T1000-plan.md"])
        self.assertEqual(migrate.build_plan(self.root, add_starters=True, now=NOW).created, {})

    def test_starters_match_the_ones_a_new_diary_is_seeded_with(self):
        repo = Path(migrate.__file__).resolve().parent.parent
        seeds = (repo / "packages/api/src/bootstrap/seed-entries.ts").read_text(encoding="utf-8")
        for _, tag, body in migrate.STARTERS:
            self.assertIn(f"`{body}`", seeds)
            self.assertIn(f"`{migrate.GUIDANCE[tag]}`", seeds)


class SafetyTest(VaultTest):
    def populate(self):
        self.write(ADR, entry("adr", "T"))
        self.write(PLAN, entry("plan", "P"))
        (self.root / ".work-diary").mkdir()
        (self.root / ".work-diary" / "index.db").write_bytes(b"index")

    def test_a_dry_run_writes_nothing(self):
        self.populate()
        before = self.snapshot_of_vault()
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(migrate.main(["--root", str(self.root)]), 0)
        self.assertEqual(self.snapshot_of_vault(), before)
        self.assertTrue((self.root / ".work-diary" / "index.db").exists())

    def test_applying_deletes_the_index_and_a_second_run_does_nothing(self):
        self.populate()
        self.run_migration()
        self.assertFalse((self.root / ".work-diary" / "index.db").exists())
        _, backup = self.run_migration()
        self.assertIsNone(backup)

    def test_restore_puts_everything_back(self):
        self.populate()
        before = self.snapshot_of_vault()
        _, backup = self.run_migration(add_starters=True)
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(migrate.restore(self.root, backup), 0)
        self.assertEqual(self.snapshot_of_vault(), before)

    def test_restore_will_not_overwrite_a_later_edit(self):
        self.populate()
        _, backup = self.run_migration()
        edited = self.write(ADR, "edited since\n")
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(migrate.restore(self.root, backup), 1)
        self.assertEqual(self.read(edited), "edited since\n")

    def test_a_folder_above_the_diary_is_refused(self):
        (self.root / "content" / ".work-diary").mkdir(parents=True)
        err = io.StringIO()
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(err):
            self.assertEqual(migrate.main(["--root", str(self.root)]), 2)
        self.assertIn("content", err.getvalue())

    def test_applying_is_refused_while_the_app_answers(self):
        self.populate()
        before = self.snapshot_of_vault()
        with mock.patch.object(migrate, "app_is_running", return_value=3001):
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(migrate.main(["--root", str(self.root), "--apply"]), 2)
        self.assertEqual(self.snapshot_of_vault(), before)


if __name__ == "__main__":
    unittest.main()
