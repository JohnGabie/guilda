# guilda

`guilda` is a Claude Code plugin. It gives a project shared engineering rules, roles and checks.

This repository has four plugins. They share one version.

- `guilda`: the core. It has the rules, the hooks, the agents, `guilda:init` and the Architect. It has no dependency.
- `guilda-skills`: the extension, with eight skills: `data`, `ai-engineering`, `ai-evals`, `lab-experiment`,
  `devops`, `ai-data`, `agent-creator` and `security-zones`. It needs `superpowers` and `skill-creator`.
- `ios-on-linux`: control a real iPhone from a Linux PC.
- `guilda-panel`: the panel plugin for the queue and the agents of a project. Its panel module is the `guilda-panel` mod. See "The bus and the panel".

## Install

```
claude plugin marketplace add anthropics/claude-plugins-official
claude plugin marketplace add JohnGabie/guilda
claude plugin install guilda@guilda
claude plugin install guilda-skills@guilda
claude plugin install ios-on-linux@guilda
claude plugin install guilda-panel@guilda
```

The core `guilda` works alone. `ios-on-linux` works alone. `guilda-skills` needs the `superpowers` and
`skill-creator` plugins of the official Anthropic marketplace. The install of `guilda-skills` adds them as
dependencies. Skip the first line when `claude plugin marketplace list` already shows the official marketplace.

To check that `guilda` loaded, ask Claude Code to list its agents: a `guilda:*` agent (for example
`guilda:executor`) exists when it did.

A project-scope install loads only when Claude Code starts in that project folder.

To try `guilda` for one session without a change to your settings, load it from a local copy:

```
claude --plugin-dir <path of the local copy>
```

## Updates

Turn on auto-update for the marketplace. Auto-update is off by default for a marketplace that is not an
official one. Open `/plugin`, go to Marketplaces, and select Enable auto-update.

To update by hand, run `claude plugin update guilda@guilda`. A running session keeps the loaded version. Run
`/reload-plugins` or start a new session to load the update.

## Status file for other tools

The queue script writes `.guilda/status.md`, a copy of the state of the queue. Other tools can read this file.
Run `node scripts/status.mjs <project>` to see the state, or add `--agent <name>` to see one agent.

## The bus and the panel

- The bus: agents send messages to an address. Each address has a mailbox in `.guilda/bus/`. Only
  `node scripts/bus.mjs <project> <command>` writes there. The commands are `send`, `join`, `who`, `pending`,
  `deliver` and `verify`.
- User records: a hook writes one record for each prompt or answer of the user. `bus.mjs verify <id>` checks a
  record. A user decision needs a record (R35).
- `bus.mjs deliver <address>` lists the pending messages of one address with their routes. It starts no agent.
- The @mention: start a prompt with `@<target> <text>`. The hook adds the address to the context of the session.
  The target is an address that is bound.
- The `guilda-panel` mod shows each agent of the project as a row, with its binding. Run `/guilda-agents` to open
  the detail pane. Run `/guilda-agents log <address>` to open the log of one agent.

## The supervisor

The supervisor is a session that runs the queue of a build at the pace of your budget. It starts by itself.

The Architect starts it with `node <plugin root>/scripts/supervisor-launch.mjs <project> start --auto` when a plan
has work. The `<plugin root>` is the folder of the guilda plugin.
The Architect also starts it at the next session after a restart of the machine. Nothing starts at boot. The supervisor wrapper lives only while work exists.

The config key `supervisor.autoStart` has the default `true`. Set it to `false` to turn the automatic start off.
You can also run the launcher yourself with `start`, `stop` and `status`.
The optional key `supervisor.runCommands` lists up to 20 paths of scripts of the project, for example `["scripts/dev/node-test.sh"]`.
The agents of a run may use each listed script, with plain arguments. A program name such as `cargo test` is not valid: wrap it in a script.
Declare only scripts that the project wrote: an interpreter, or a link to one, gives a shell.

The supervisor claims the queue and dispatches each task of the plan. It saves the work of an agent
before it stops that agent. It sends each message for you to the Architect. It never merges into `main`, tags or pushes.

The automatic start does not switch your checkout. The supervisor works in its own worktree,
`../<repo>.worktrees/work-<work id>`, on the branch `work/<work id>`. You merge `work/<work id>` by hand.
The `.guilda/` state stays in the project folder.

The supervisor reads the `cswap` budget by itself when `cswap` is installed, and sets the number of agents at the
same time. You do no step for it. `can_speed_up` gives 3 agents, `ok` 2, and `slow_down` 1. No advice changes the tier of a task.
At `blocked` or the 5% floor, the supervisor pauses until a reset. With no `cswap`, the budget control is off and the
plan pace applies. To turn it off, set `"usage": { "source": "off" }` in `.guilda/config.json`.

The floor is a pause. The supervisor goes on after the reset.
When only items for you are left, it waits.
It ends only when no work is left.
Then it writes `.guilda/supervisor-summary.md`. It also sends one message to the main session.

## Security, council and away mode

The Security Lead decides security questions with the Architect. It points and never edits.
The Security Executor runs red team work only on the project code, in a local test environment, after you approve the task (R37).
A council is a live chat of the leads about one serious problem. A Judge runs it, and it opens only on your yes.
While you are away, the Architect holds each action that needs you (R40). Only the Architect reads the away state (R39).
A resume of stopped work runs only in its own project (R41).

Limits. Answer a supervisor question from an interactive session; a print-mode session has no bus address.
The R38 hook refuses each `cswap` command except `cswap budget`. It does not see interpreter forms.
It does not see a script file made with Write, or a renamed binary.
It does not see a program that runs the text it gets, or a glob with dotglob.
For R37, a script that the Security Executor writes and runs is seen only by the sandbox.
After a SIGKILL of a run, a Bash child (for example `node --test`) can keep running until it ends by itself.
A Reviewer under the supervisor role cannot make mutant copies, so the mutant checks of a `full` review need a review outside the supervisor run.
`transcriptBytes` in `runs.jsonl` stays empty when the run gives no transcript path (not checked against a real run).
The Security Executor needs the project sandbox on. The red team and blue team skills wait for your curation.
The usage source is `auto` by default: guilda reads the budget only with `cswap budget --json`, and only when
`cswap` is installed. This default is your choice, and it changes the decision U5-1 ("off by default").
Turn it off with `"usage": { "source": "off" }` in `.guilda/config.json`. Read the terms first. The Claude Code
legal page says that the advertised usage limits "assume ordinary, individual usage of Claude Code". A pace across
more than one account can conflict with that text. guilda never switches accounts (R38).

## Update from 0.1.x

The 0.1.x layer of a project works as it is. Run `guilda:update`: it saves the new version in
`.guilda/config.json`. No project runs `guilda:init` again.

## First use

In your project, run `guilda:init`. It adapts `guilda` to the project and creates `.guilda/config.json`.

## Process levels

`guilda:init` asks for the process level. It is saved in `.guilda/config.json`.

- `light`: for a prototype or a personal project. One review at the end.
- `full`: for a product. Each task is reviewed.

## Skills you call

- `guilda:architect`: the spec, the plan and the task briefs.
- `guilda:init`: adapts `guilda` to the project.
- `guilda:update`: updates `guilda` and shows what changed.
- `guilda:report`: files a field report as a GitHub issue, after you approve it.
