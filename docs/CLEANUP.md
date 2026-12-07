# Cleanup commands

These commands are for the user. Run them by hand. Agents must not remove these folders. Agents never run the remove
commands of this file.

Always read the list first. Run the remove command only on the paths that you checked in the list.

## Test temp parents

`npm test` keeps the temp folders of one run in one parent folder. A direct `node --test` run of a test file that
imports `tests/helpers.mjs` does the same for each test process. The parent folders are named `guilda-test-run-*`
and are in the OS temp folder.

The test runner and the helpers remove their own parent at the end of the run. They remove it only when each check
passes: the parent is directly in the OS temp folder, its name has the prefix, it is a folder and not a symbolic
link, and its marker file holds the token of the run. When a check fails, the run prints
`guilda test temp folder kept: <path> (<reason>)` and removes nothing.

A parent stays in these cases: a run with `--keep` or `GUILDA_TEST_KEEP=1` (the run prints
`guilda test temp folder: <path>`), a run that was stopped before its end, a failed check, and the runs of older
versions, which removed nothing. Remove these leftovers by hand.

List first:

```sh
find "${TMPDIR:-/tmp}" -maxdepth 1 -name 'guilda-test-run-*'
```

Warning: read the list first. Check that each path is a test parent that you want to remove.

Then remove (only the paths of the list):

```sh
rm -rf -- <each path of the list>
```

## Live QA folders and reviewer copies

A live QA run can leave folders named `t9q*` in the user cache folder. A reviewer can leave temp copies of a project
in the OS temp folder.

List first:

```sh
find "${XDG_CACHE_HOME:-$HOME/.cache}" -maxdepth 2 -name 't9q*'
```

Reviewer temp copies are made with mkdtemp. Read the list of the OS temp folder first, and remove only the folders
that you know are reviewer copies.

Warning: read the list first. If a path is not a QA folder, do not remove it.

Then remove (only the paths of the list):

```sh
rm -rf -- <each path of the list>
```
