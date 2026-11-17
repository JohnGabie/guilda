# L7 phase 1: the model facts per tier (L7P1, issue #55)

Read on 2026-11-17. Research only: no model run. Each fact has a source key, a quote and the date of the read
(ARC5). Prices are USD per million tokens (MTok), Standard tier, global routing, base row (as in the AL1 note).

Sources (all read 2026-11-17):
- [A] https://platform.claude.com/docs/en/about-claude/models/overview (redirects to .../en/models/overview)
- [B] https://platform.claude.com/docs/en/about-claude/pricing
- [C] https://platform.claude.com/docs/en/build-with-claude/effort
- [D] https://code.claude.com/docs/en/sub-agents
- [E] https://code.claude.com/docs/en/plugins/components.md (section "Agents")

Tiers from `core/tiers.json`: master = opus, journeyman = sonnet, apprentice = haiku.

## Master: Claude Opus 5.5

| Fact | Value | Src | Quote |
|---|---|---|---|
| Model ID | `claude-opus-5-5` | A | "Claude API ID ... `claude-opus-5-5`" |
| Input / output | $4 / $20 | B | "Claude Opus 5.5 \| $4 / MTok \| $5 / MTok \| $8 / MTok \| $0.20 / MTok \| $20 / MTok" |
| Cache read / write 5m | $0.20 / $5 | B | same row (columns: base, 5m write, 1h write, hits, output) |
| Tool use | yes | A | "All current models support ... vision, and tool use." |
| Thinking | adaptive, always on, cannot be disabled | A, C | "Adaptive thinking is always on and can't be turned off" |
| Effort | 5 levels (low to max), default `medium` | C | "supports all five effort levels, and `medium` is the default" |
| Context / max output | 1M / 128K tokens | A | "1M tokens", "128K tokens" |

## Journeyman: Claude Sonnet 5.5

| Fact | Value | Src | Quote |
|---|---|---|---|
| Model ID | `claude-sonnet-5-5` | A | "Claude API ID ... `claude-sonnet-5-5`" |
| Input / output | $2 / $10 | B | "Claude Sonnet 5.5 \| $2 / MTok \| $2.50 / MTok \| $4 / MTok \| $0.10 / MTok \| $10 / MTok" |
| Cache read / write 5m | $0.10 / $2.50 | B | same row |
| Tool use | yes | A | "All current models support ... tool use." |
| Thinking | adaptive; `between_tools` accepted; `disabled` rejected | A, C | "`thinking.types.disabled.supported` as `false`" |
| Effort | 5 levels, default `high` | C | "supports all five effort levels, and `high` is the default on the Claude API" |
| Effort advice | agentic coding: `medium` for well-specified tasks | C | "start with `medium` for well-specified tasks and move to `high` for harder or longer ones" |
| Context / max output | 1M / 128K tokens | A | "1M tokens", "128K tokens" |

## Apprentice: Claude Haiku 5.5

| Fact | Value | Src | Quote |
|---|---|---|---|
| Model ID | `claude-haiku-5-5` | A | "Claude API ID ... `claude-haiku-5-5`" |
| Input / output (prompt up to 100,000 tokens) | $0.10 / $0.50 | B | "Claude Haiku 5.5 (for prompts up to 100,000 tokens) \| $0.10 / MTok \| $0.125 / MTok \| $0.20 / MTok \| $0.01 / MTok \| $0.50 / MTok" |
| Input / output (prompt over 100,000 tokens) | $0.50 / $2.50 | B | "(for prompts over 100,000 tokens) \| $0.50 / MTok \| $0.625 / MTok \| $1 / MTok \| $0.05 / MTok \| $2.50 / MTok" |
| Cache read / write 5m (up to / over 100K) | $0.01 / $0.125; $0.05 / $0.625 | B | same rows |
| Price rule | per request; cache reads count toward the 100K | B | "A request's prompt length counts all of its input tokens, including cache reads and cache writes." |
| Tool use | yes | A | "All current models support ... tool use." |
| Thinking | adaptive; `disabled` accepted at `high` or below | C | "send `thinking: {"type": "disabled"}` at `high` effort or below" |
| Effort | 5 levels, default `medium` | C | "supports all five effort levels, and `medium` is the default" |
| Effort risk | at `low`, may skip a check | C | "more likely to skip a search, stop early, or skip a check at `low`" |
| Context / max output | 1M / 128K tokens (long prompts at the higher row) | A, B | "Claude 4.6 and later models (except Claude Haiku 5.5) ... include the full 1M token context window at standard pricing" |

Extended thinking (manual `budget_tokens`) is not a setting on any of the three. Quote [A]: "Extended thinking is the manual
thinking.type 'enabled' + budget_tokens mode on earlier models; ... not accepted on later models."

## Effort and thinking by role

All three tiers accept `effort`. Where it is set (source D unless noted; Claude Code installed here is 2.1.326):

| Where | Setting | Wins over |
|---|---|---|
| Env `CLAUDE_CODE_EFFORT_LEVEL` | one level for everything | all below ("overrides everything else") |
| Agent tool call parameter `effort` (v2.1.292+) | per invocation, one subagent | the frontmatter field |
| Agent frontmatter `effort:` (`low`, `medium`, `high`, `xhigh`, `max`) | per agent file | the session level |
| Session effort | applies only "when the subagent runs on the main conversation's model" | nothing |

Plugin agents: `effort` and `model` are supported fields [E]: "`name`, `description`, `model`, `effort`, `maxTurns`, ...".
`thinking` is not a frontmatter field [D, from the fetch summary; not a verbatim quote]: subagents inherit the main
conversation's thinking configuration. So thinking has no per-role setting; effort is the one per-role control.

| Role | Opus 5.5 | Sonnet 5.5 | Haiku 5.5 |
|---|---|---|---|
| Plan (arm P3; no agent file exists for it, `agents/` has executor, qa, reviewer, security, version-control) | `effort` by Agent call param, or a new agent file | same | same |
| Execute (`agents/executor.md`; today only `model:` is set) | `effort:` in frontmatter or call param | same | same |
| Review (`agents/reviewer.md`; today only `model:` is set) | same | same | same |

Model choice per arm: the Agent call `model` parameter takes "a family alias only" (`haiku`, `sonnet`, `opus`).
The frontmatter `model` takes an alias or a full ID. Order: call param, frontmatter, `CLAUDE_CODE_SUBAGENT_MODEL`,
parent model. With `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1` the field and the param are ignored.
A new top-level effort on the next request "can invalidate all or part of the prompt cache" [C].

## Practitioner reports

1. Anthropic engineering, "How we built our multi-agent research system" (vendor, 2025-06-13, read 2026-11-17).
   https://www.anthropic.com/engineering/multi-agent-research-system
   "multi-agent systems use about 15× more tokens than chats". An Opus 4 lead with Sonnet 4 subagents beat
   single-agent Opus 4 by 90.2% on its research eval. It is a research task, not coding. The cheap tier is Sonnet.
2. Mendral, "We Upgraded to a Frontier Model and Our Costs Went Down" (blog, 2026-03-06, read 2026-11-17).
   https://mendral.com/blog/frontier-model-lower-costs
   "Haiku handles ~65% of all input tokens but only ~36% of our LLM spend." Sonnet as triager was "the worst of both
   worlds". One company's CI-log workload, no controlled benchmark, no dollar figures.
3. Morph, "Multi-Agent Model Routing: Plan and Execute Pairs That Cut Costs 4x" (blog, a tooling vendor,
   2026-06-15, read 2026-11-17). https://www.morphllm.com/multi-agent-model-routing
   "Switching to Haiku 4.5 ($1/$5 per M) saves $52.75 per build (57%)." Failure mode: "Models that drop tool call
   arguments or produce malformed JSON on complex schemas fail builds." No per-pair accuracy; internal arithmetic errors
   in the page; Haiku 4.5, not 5.5. Weak source.

Only three reports; none measures an apprentice Executor under a Reviewer on guilda-like briefs. None is a paper.
No paper was read (no fetch spent on one).

## What L7 must fix before the run

- Stage 2 "roles whose model supports the setting": all three tiers support `effort` in all three roles. No role is
  excluded. State that in the block.
- Remove the "thinking sweep". There is no manual thinking budget on these models, and `thinking` is not per role.
  A toggle exists only as Sonnet `between_tools` and Haiku `disabled`.
- "Default effort" differs by tier: Opus `medium`, Sonnet `high`, Haiku `medium`. Arms P1-P3 vs B1 then differ in
  tier and in effort at once. Write the effort of each arm in the arm table, or pin all arms to one level.
- L7-X1 levels "`low`, `medium`, default": for Haiku and Opus `medium` is the default, so two levels collapse.
  Name `low`, `medium`, `high`, and record which one equals the default.
- Haiku at `low` can skip a check [C]. Add the class "skipped a check" to H5.
- H3 price: the base row is wrong for Haiku requests over 100K prompt tokens (5x per token). Price each request,
  or report the share of such requests.
- Price ratios: Opus is 2x Sonnet, and Sonnet is 20x Haiku (up to 100K). Price alone meets the 0.7 of L7-M1 and
  the 0.8 of L7-B2. Those criteria need a token-based reading too.
- Set no `CLAUDE_CODE_SUBAGENT_MODEL` (or `_FORCE`) in the run. It would replace the model of an arm.
- The plan role of P3 has no agent file. Add a fixture outside `agents/`, or pass `model` and `effort` on the call.
- Hold `effort` constant inside one run (cache). L7-K1 and L7-P1 cache reads depend on it.
- Prices for the case record (input/output/read/write 5m): Opus 4/20/0.20/5, Sonnet 2/10/0.10/2.50,
  Haiku 0.10/0.50/0.01/0.125, plus the Haiku over-100K row.

## Not verified

- Quotes of [D] and [E] came through a fetch summarizer. The `thinking` statement is a summary, not a verbatim line.
- The model pages (opus-5-5, sonnet-5-5, haiku-5-5) and the thinking page were not read (page limit).
- Tool-use limits per model, beyond "All current models support ... tool use", are not checked.
- Whether a subagent on another model than the main session gets its own default effort (guess: yes, from rule 4).
- That Claude Code 2.1.326 applies `effort` of a plugin agent: [E] says so, and no run was done.
- Which cache TTL Claude Code writes (guess, AL1 note item 3). Codex and OpenAI tiers are out of scope.
- No paper on cheap-tier executors was read. The three reports are not controlled comparisons.
