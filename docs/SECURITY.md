# Security notes

These notes state three limits of guilda 0.5.1. No limit is a secret boundary. Read them before you trust a check.

## Bus pending

`node scripts/bus.mjs <dir> pending --address <address>` prints the pending messages of that address, one JSON line
for each message. It also takes `--session <id>`.

- `pending` prints the pending messages of any address. It does not check who runs it.
- The hook does not check the caller of `pending`. The R34 check covers only the `--from` of a `send`, the write of
  `.guilda/bus/` and the key folder.
- A session that can read the files in `.guilda/bus/` reads the same messages with a plain read, for example `cat`.
  So a check on `pending` alone protects nothing.

This is the R34 limit: the bus is not a secret store. Do not put a secret in a bus message. A later change can close
both doors together (a check on `pending` and a refusal of the mailbox read). The user decides that change.

## Commands that R32 refuses

R32 is a law: only the holder of the claim runs the queue scripts. The hook reads each shell command as text and
refuses when it is unsure. Take a command with `node` or a variable as the program word. A later word of that command
can be only a variable, or can end in a variable. That word can be the name of a queue script.
The hook then reads the command as a queue script call.
These forms are refused, although some of them do not touch the queue:

- A variable as a program word followed by a variable word, for example `$RUNNER $f`.
- A loop with a variable, for example `for f in a b; do $RUNNER $f; done`.
- A heredoc with an unquoted variable, when the same form is in its text, for example `node $F`.
- `cmp <(node $F) ...` and other process substitutions with the same form.
- `--session $SID`: a session id from a variable, after `node`.

A variable as the only program word, for example `$RUNNER file`, is not read as a queue script call.

A split name stays refused too. For example, `a=que; node ${a}ue.mjs` builds the name of the script at run time.
The hook does not resolve a variable, because a resolved value can hide the queue script.

Safe form:

1. Write the commands in a script file with the Write tool.
2. Run the file with `node <script>`.
3. Pass the session id as a literal, for example `--session s1`, not as `$SID`.

## Supervisor role limits

R36 and R40 read each shell command of the supervisor run as text. So they do not see an interpreter form (`node -e`, `python3 -c`), or a script file that the Write tool made and the run then runs.
They also do not see a `claude` binary that has another name.
They do not see an env reset by `systemd-run`, `sudo` or `pkexec`, which can drop `GUILDA_ROLE` for the child.
They do not see a Write or an Edit on `.git/config` or `.git/hooks`. The deny list of the supervisor run refuses a Write or an Edit into `.git`.
They do not see a git helper binary, for example `git-push` under the git exec path.
The role runs `node` only as `node --test` or as one of 8 named scripts of the plugin.
These are queue, tick, watch, bus, trace, status, ste-check and check-turn-budget.
It runs `supervisor-launch` only with `status`. But `node --test` runs a test file that the Write tool made, and that file can do anything.

The role allows one simple command at a time. The program allow list is: `node`, `git`, `ls`, `cat`, `pwd`, `echo`, `grep`, `head`, `tail`, `wc`, `diff`, `mkdir`, `find`, `claude plugin eval` and the plugin `task-brief` script.

Write rules of a run: Write and Edit only in the worktree roots (`.guilda/worktrees` and the sibling `<repo>.worktrees`), never in the project folder. The `.git` and `.claude` folders of those roots, and the guilda state paths, are denied.

Known limits:

- After a SIGKILL of a run, a Bash child (for example `node --test`) can keep running until it ends by itself.
- A Reviewer under the supervisor role cannot make mutant copies (no `mktemp` or `cp`). So the mutant checks of a `full` review need a review outside the supervisor run.
