# Migrating a diary to starters

`scripts/migrate_to_starters.py` brings a diary written before [starters replaced the `adr` and `plan` types](adr/0003-starters-replace-adr-and-plan.md) up to the current format. It needs Python 3.9 or later and nothing else, on Windows, Linux or macOS. Use `python3` where `python` is not Python 3.

## Run it

1. Stop the app.
2. See what would change. This writes nothing:

   ```powershell
   python scripts/migrate_to_starters.py --root path/to/diary
   ```

3. Write the changes:

   ```powershell
   python scripts/migrate_to_starters.py --root path/to/diary --apply
   ```

4. Start the app. It rebuilds the search index.

The diary is the folder that holds `.work-diary/`. Without `--root` the script takes `WORK_DIARY_ROOT`, then the repository's `.env`, then the current folder.

## What changes

| Before | After |
|---|---|
| `type: adr` or `type: plan` | `type: note`, tagged `adr` or `plan`, with that type's old Enhance instruction as its guidance |
| `superseded-by`, `related-adrs` | Links under `## Related` at the end of the body. A target with no entry is kept there as text |
| A snapshot of an `adr` or `plan` | Gets the same tag, so that restoring it does not remove the tag |
| `.work-diary/index.db` | Deleted. It is built from the files |

`decision-date`, `status` and the rest of each entry stay as they are.

A bookmarked `type=adr` view is now `tags=adr`, and `type=plan` is now `tags=plan`.

## Options

| Option | Effect |
|---|---|
| `--add-starters` | Also adds the ADR and Plan starters that a new diary is seeded with, unless a starter of that name exists |
| `--no-guidance` | Leaves migrated entries without guidance. A later run does not add it |
| `--drop-legacy-fields` | Removes `decision-date` |
| `--restore BACKUP` | Undoes a run, using the backup folder it printed. Refuses if a migrated file was edited since, unless `--force` is given |
| `--ignore-running-app` | Writes even though something answers on the app's port |

## Safety

Each changed file is first copied to `.work-diary/migration-backup-<time>/`, so keep that folder until you are satisfied. A second run changes nothing.

A file listed under "Needs your attention" either holds something to check or was left alone because its frontmatter is written in a way the script will not edit. The exit code is then 1.

## Tests

```powershell
python -m unittest discover -s scripts
```
