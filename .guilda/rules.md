# Project rules

## What must never happen

### P1 — Machine paths in the repository
Rule:  Never write an absolute machine path, personal data or a real secret in any file.
Why:   The repository is public, and a leaked path or secret cannot be recalled.
Check: gate — The commit scan blocks a staged secret, and the Reviewer rejects a machine path.

## Project adjustments

### P2 — Scripts never delete
Rule:  Never add delete code to a script or a test, except the checked removal of a test parent folder.
Why:   A wrong path in a delete call can destroy data on the machine of the user.
Check: judgment — The Reviewer reads each diff for delete calls, because no hook can see the intent. The one exception is the user's decision of 2026-12-07: `scripts/test-run.mjs` and `tests/helpers.mjs` remove only the parent temp folder that they made. They remove it only after each check of `checkRemovable` in `scripts/lib/test-temp.mjs` passes.

### P3 — Plugin files stay agnostic
Rule:  Never put a name, term, route, example or design from a user project in a plugin file.
Why:   The plugin serves all projects, and a copied example leaks the design of one project to the public.
Check: gate — The Reviewer rejects a diff whose examples or terms come from a user project.
