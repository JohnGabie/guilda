# Security notes

These notes state two limits of guilda 0.5.1. Neither limit is a secret boundary. Read them before you trust a check.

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
fails closed. When it cannot see that a command is safe, it treats the command as a queue script call and refuses it.
These forms are refused, although some of them do not touch the queue:

- A variable as a program word, for example `$RUNNER file`.
- A loop with a variable, for example `for f in a b; do $RUNNER $f; done`.
- A heredoc with an unquoted variable.
- `cmp <(printf ...)` and other process substitutions with a variable.
- `--session $SID`: a session id from a variable.

A split name stays refused too. For example, `a=que; node ${a}ue.mjs` builds the name of the script at run time.
The hook does not resolve a variable, because a resolved value can hide the queue script.

Safe form:

1. Write the commands in a script file with the Write tool.
2. Run the file with `node <script>`.
3. Pass the session id as a literal, for example `--session s1`, not as `$SID`.
