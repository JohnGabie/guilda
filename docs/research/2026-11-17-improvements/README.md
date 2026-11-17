# RE1 — Improvements for guilda: a ranked catalog

Issue #56. Read date of every source: 2026-11-17. Base: `release/0.3.0` at e2c2c38.
Scope: research only. No product change. No model run of a guilda task.

## How to read this report

- A source fact has a URL, a short quote and the read date. The date is 2026-11-17 for all of them.
- A local measure comes from the cswap read-only tools or from a script over the session logs. It has aggregates only.
- A guess is labeled "guess". A guess is not a fact.
- Gain labels: T tokens, W wall time, Q quality, R reliability, D ease of use.
- Cost: S is a text change or a small script. M is one task. L is more than one task.
- Target: 0.3.0 only when the change is text, or is already planned. Else 0.4.0+.

## Local measures (guilda's own data)

Tool: cswap `estimate_task` (read only). Weighted tokens use the cswap definition (cache read 0.01, output 5).

| Role | n | Median weighted tokens | Median time | Confidence |
|---|---|---|---|---|
| Executor | 75 | 102,216 (p25 51,940, p75 206,688) | 240 s | high |
| Reviewer | 61 | 51,561 (p25 21,301, p75 121,763) | 120 s | high |
| QA | 12 | 38,697 | 180 s | medium |
| Architect | 0 | none | none | unknown |

The Reviewer costs about half of an Executor at the median. The Architect has no record. This is a gap in the data.

Tool: `get_budget`. The advice is `slow_down` (pace 1.41). L7 must use k = 2 (L7 block, H1).

Tool: a script in the scratchpad. It reads the session logs of this project and prints sums by agent type and model.
The logs cover all work in this project, not only guilda work. The rows below are the `guilda:*` agent types only.
Rework by role is not measured. See "Not done".

| Agent type | Model | Calls | Cache read share of input | Output per call |
|---|---|---|---|---|
| executor | opus | 5,083 | 0.969 | 952 |
| executor | sonnet | 4,625 | 0.966 | 789 |
| executor | haiku | 100 | 0.937 | 775 |
| reviewer | opus | 2,167 | 0.939 | 826 |
| reviewer | sonnet | 485 | 0.869 | 758 |
| qa | opus | 164 | 0.977 | 460 |
| qa | sonnet | 170 | 0.929 | 724 |
| security | opus | 230 | 0.849 | 1,219 |

Weighted tokens of those sums, computed by hand from the same figures:

- Executor on opus: cache write 29.1M, output 24.2M, cache read 9.2M. The cache write is the largest part (47 percent).
- The main sessions on opus: cache write 84.8M, output 30.7M, cache read 30.4M. The cache write is 58 percent. These logs cover all work of the project, not only guilda work. This is a weak measure.
- The cache read is 95 to 97 percent of the input tokens. It is only 15 to 20 percent of the weighted cost.

Findings from these figures:

1. Re-reading a long prefix is cheap. Trimming the rule text saves little. This ranks it low.
2. Cache writes and output are the big parts. A cache write happens when a prefix is new or has expired.
3. The Executor runs on opus in 5,083 calls and on sonnet in 4,625. The agent file says `sonnet`. The cause is a guess: the controller overrides the model for hard tasks.
4. No `agents/*.md` file sets `effort`. Only `executor`, `qa` and `version-control` set a non-opus model.

## Areas, one line each

| Area | Read? | Line |
|---|---|---|
| Orchestration patterns | yes | Anthropic names routing, parallelization, orchestrator-workers and evaluator-optimizer. guilda already uses orchestrator-workers. Items O1, O2. |
| Context engineering | yes | Keep context small. Subagents return a distilled summary. Items C1, C2. |
| Caching (prompt, eval result) | yes, partly | Anthropic prompt cache read in full for price and rules. The OpenAI cache page was not read: the 20-fetch limit. Items K1, K2, K3. |
| Batching small tasks | yes | The Batches API gives 50 percent off but has no tools. It fits judges only. Task bundling clashes with R8. Items B1, B2. |
| Model routing, attempt cap | yes | Cascades cut cost in papers. guilda has R10. Items M1, M2. |
| Deterministic verification | yes | Code graders are cheap and exact. Items V1, V2. |
| Eval design | yes | pass^k, real failures, read transcripts. Items E1, E2. |
| Parallelism under rate limits | yes | Cache reads do not count to the input limit. Ramp limits exist. Item P1. |
| Failure recovery and resume | yes | Checkpoints and resume exist in other tools. Items F1, F2. |
| Effort per role | yes | Effort is a per-request control and a subagent field. Item X1. |
| Other frameworks | yes | OpenAI Agents SDK, LangGraph, Aider, Agentless. Items G1, G2, G3. |

## Sources (all read 2026-11-17)

- S1 Prompt caching. https://platform.claude.com/docs/en/build-with-claude/prompt-caching
  "Cache read tokens are 0.1 times the base input tokens price". On Opus 5.5 and Sonnet 5.5 they are "priced at 0.05x".
  "Cache write tokens with a 5-minute TTL are 1.25 times the base input tokens price." The 1-hour write is 2 times.
  "a cache entry only becomes available after the first response starts."
  "Changes at each level invalidate that level and all subsequent levels." The order is tools, system, messages.
  The minimum cacheable length is 512 tokens for Opus 5.5, Sonnet 5.5 and Haiku 5.5.
- S2 Batches. https://platform.claude.com/docs/en/build-with-claude/batch-processing
  "most batches finishing in less than 1 hour while reducing costs by 50 percent".
- S3 Rate limits. https://platform.claude.com/docs/en/api/rate-limits
  "cache_read_input_tokens ... Do NOT count toward ITPM". "Start scheduled or bulk jobs at a low rate and spread requests evenly".
  "Hold your traffic at a level where requests succeed, then increase it by at most one step per minute."
- S4 Effort. https://platform.claude.com/docs/en/build-with-claude/effort
  `low`: "Simpler tasks that need the best speed and lowest costs, such as subagents".
  Haiku 5.5 in long agent prompts is more likely to "skip a check" at `low`.
  "Changing the top-level effort value between requests can invalidate all or part of the prompt cache".
  Sonnet 5.5: "start with `medium` for well-specified tasks". "Run an effort sweep on your own evals".
- S5 Subagents (Claude Code). https://code.claude.com/docs/en/sub-agents
  Fields `model`, `effort`, `maxTurns`, `isolation`. "When the subagent reaches the limit, Claude Code returns its output marked as partial, and Claude can resume it".
  "Resumed subagents retain their full conversation history".
- S6 Multi-agent research. https://www.anthropic.com/engineering/multi-agent-research-system
  Agents use "about 4× more tokens than chat interactions", multi-agent "about 15×". "token usage by itself explains 80% of the variance."
  Parallel calls "cut research time by up to 90% for complex queries" (research tasks, not coding).
  Effort rules in the prompt: simple fact-finding gets one agent and about 3-10 tool calls.
  Agents "pick up where they left off after errors, instead of restarting".
- S7 Context engineering. https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents
  "finding the smallest possible set of high-signal tokens". "One of the safest lightest touch forms of compaction is tool result clearing."
  A sub-agent "returns only a condensed, distilled summary of its work."
- S8 Context editing. https://platform.claude.com/docs/en/build-with-claude/context-editing
  "Invalidates cached prompt prefixes when content is cleared." It gives no general saving figure.
- S9 Building effective agents. https://www.anthropic.com/engineering/building-effective-agents
  "finding the simplest solution possible, and only increasing complexity when needed". "Routing easy/common questions to smaller, cost-efficient models".
- S10 Evals. https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents
  "choosing deterministic graders where possible". "20-50 simple tasks drawn from real failures is a great start".
  "You won't know if your graders are working well unless you read the transcripts".
- S11 FrugalGPT. https://arxiv.org/abs/2305.05176 "up to 98% cost reduction" at the quality of the best single model. The three ways are prompt adaptation, LLM approximation and LLM cascade.
- S12 RouteLLM. https://arxiv.org/abs/2406.18665 "by over 2 times in certain cases-without compromising the quality of responses".
- S13 Agentless. https://arxiv.org/abs/2407.01489 "a simplistic three-phase process of localization, repair, and patch validation". 96 fixes (32.00 percent) on SWE-bench Lite at $0.70.
- S14 tau-bench. https://arxiv.org/abs/2406.12045 "pass^k to evaluate the reliability of agent behavior over multiple trials". GPT-4o agents "pass^8 <25% in retail".
- S15 OpenAI Agents SDK guardrails. https://openai.github.io/openai-agents-python/guardrails/
  "Blocking execution guarantees that the expensive model does not start". A tripwire "halts agent execution".
- S16 LangGraph persistence. https://docs.langchain.com/oss/python/langgraph/persistence
  Checkpointers "persist a thread's graph state as checkpoints" for "human-in-the-loop workflows, time travel, and fault tolerance".
  The page does not give resume details. Do not cite it for them.
- S17 Aider repo map. https://aider.chat/docs/repomap.html
  A "concise map of your whole git repository". A "graph ranking algorithm" picks the parts that "fit into the active token budget".

## Ranked catalog

Rank is by expected gain divided by risk and cost. Gain "local" means a local measure above.

| # | Item | Area | Expected gain | Quality risk | Cost | Target |
|---|---|---|---|---|---|---|
| 1 | V1 Risk-routed review: a script decides from diff size, files, risk areas and core rules. A simple change gets code checks only. The model sees only their result. | Deterministic verification | T, W: the Reviewer is about half of an Executor cost (local). S10: "choosing deterministic graders where possible". S15: a cheap check first means the expensive model never starts. | Medium: a logic bug may pass. Keep mutants (reviewer.md) for the simple class. | M | 0.4.0+ |
| 2 | K1 Cache-aware brief order: static text first (role, rules, template), variable text last. Keep tools and system text equal between dispatches. | Caching | T: cache write is 47 to 58 percent of weighted cost (local). S1: a write costs 1.25 times and a read 0.05 to 0.1 times. A change in an early level "invalidate[s] ... all subsequent levels". | Low | S | 0.3.0 for the order of the text. Whether Claude Code keeps the prefix equal is a guess. |
| 3 | M1 Cheap-first routing with one attempt, then escalate. R10 allows two. | Model routing | T: S11 up to 98 percent, S12 over 2 times (both on chat tasks, not coding). Local: executor on opus in 5,083 calls, on sonnet in 4,625. | Medium: more rework rounds. | S | 0.3.0 only if L7 passes. T27 plans the tier policy. |
| 4 | X1 Effort per role: `medium` for well-specified Executor work, `low` for read-only roles. Set `effort` in the agent frontmatter. | Effort per role | T: S4 says `low` suits "subagents", and Sonnet 5.5 starts at `medium` for "well-specified tasks". No agent sets it now (local). | Medium: Haiku "skip[s] a check" at `low` (S4). | S | 0.3.0 text after an L7 pass. |
| 5 | G0 Summary-only reports and a line cap for each role. The controller keeps a small context. | Context engineering | T: main sessions have the largest cache write (84.8M weighted; weak measure, the logs cover all project work). S7: sub-agents return "only a condensed, distilled summary". | Low | S | 0.3.0 (text) |
| 6 | O1 Scale agents to the task: a rule in the Architect skill. A small task gets one Executor and one review. | Orchestration | T: S6 "about 15×" for multi-agent. S6 gives effort rules by task size. S9: "only increasing complexity when needed". | Low | S | 0.3.0 (text) |
| 7 | P1 Staggered parallel dispatch: start one agent, wait for its first response, then start the rest. Use cswap `fits` first. | Parallelism | T, R: S1 "a cache entry only becomes available after the first response starts". S3: cache reads do not count to the input limit, and ramp up "by at most one step per minute". | Low | S | 0.4.0+ (script) |
| 8 | K2 Idle-gap rule: the controller stays under 5 minutes between turns while agents run, or pays a full rewrite. | Caching | T: guess. The 84.8M cache write is a weak measure (all project work, not only guilda). Its cause is not proven. S1: the default TTL is 5 minutes. | Low | S | 0.4.0+ after a gap measure |
| 9 | E1 pass^k in every skill eval and lab, from real failures. | Eval design | Q, R: S14 pass^8 under 25 percent for a good agent. S10 "20-50 simple tasks drawn from real failures". | None | S | 0.3.0 (L7 uses it) |
| 10 | F1 Resume a partial agent (`maxTurns` stops it as partial) instead of a new dispatch. | Failure recovery | T, W: S5 "can resume it". S6 "pick up where they left off". | Medium: a resume keeps old mistakes. R9 says a failed agent delivered nothing. | M | 0.4.0+ (R9 change, R25) |
| 11 | M2 Turn cap in each agent file (`maxTurns`). | Model routing, attempt cap | R: stops a loop. S5 says a capped agent returns partial output. | Low | S | 0.3.0 (text) |
| 12 | V2 One-call judge: one prompt, a score from 0.0 to 1.0 and a pass or fail. Calibrate on human spot checks. | Eval design | Q: S6 "the most consistent option" of the judges tried. Cost of a judge is low. | Medium: judge bias. | S | 0.3.0 (L7 uses it) |
| 13 | B1 Batches API for no-tool judge calls in labs. | Batching | T: S2 "reducing costs by 50 percent". Time is up to 1 hour. It has no tool loop. | Low | M | 0.4.0+ |
| 14 | K3 Eval result cache keyed by case, arm, file hash, model and effort. | Caching | T: guess. A rerun of an unchanged case spends nothing. S10 says trials need a clean start. Cache grader output only, not agent runs. | Low | M | 0.4.0+ |
| 15 | C1 Context pack: a ranked map of the files a task needs, in the brief. | Context engineering | T: guess for the saved exploration. S17 ranks a repo map to a token budget. | Medium: a stale map. | L | 0.4.0+ |
| 16 | B2 Bundle two or three tiny tasks into one Executor run. | Batching | T: guess. The fixed cost of a run is high (p25 is 51,940 weighted tokens, local). | High: R8 says one concern per agent. | M | 0.4.0+ (R25) |
| 17 | G1 Fixed pipeline for docs and rule-text tasks: find, edit, check, no agent loop. | Frameworks | T: S13 $0.70 per fix with three fixed phases. Quality on large tasks is not shown. | High for code. Medium for text. | L | 0.4.0+ |
| 18 | F2 A checkpoint record per task state, as in LangGraph. | Failure recovery | R: S16 names fault tolerance but no resume detail. guilda's queue already stores state. | Low | L | 0.4.0+ |
| 19 | D1 A per-role cost table in the report from the transcripts (the script of this study). | Ease of use | D: shows the Architect gap. | None | S | 0.4.0+ |
| 20 | C2 Tool-result clearing in long controller sessions. | Context engineering | T: S7 "safest lightest touch". S8 warns it breaks the cache. A plugin may not control it (guess). | Medium | M | 0.4.0+ |
| 21 | G2 Rule-text trim of `core/rules.md` (11,976 bytes) and agent files. | Context engineering | T: low. Cache reads weigh 0.01 (local). Do it only for clarity. | Low | S | skip for cost |

Frameworks line: OpenAI guardrails give V1 its "check first" order (S15). LangGraph gives F2. Aider gives C1. Agentless gives G1.
Anthropic gives O1, X1, F1 and E1. None of the four frameworks shows a better multi-agent review loop than guilda's R7 and R11 (guess: from the pages read).

## Items that L7 can test

Rules for all criteria: the bars are from the L7 block. An arm is "fit" when its pass^k is within 0.10 of B1 (H1).
Cost is weighted tokens per case (H3). Rework is Reviewer rejections per case (H2). Thresholds below are proposals.
The Architect confirms them before L7 runs.

| ID | Catalog item | Kind | Test | PASS criterion |
|---|---|---|---|---|
| L7-V1 | V1 | New arm P4 = B1 with a code gate on the "simple" class. It is written before the run. Its H5 class "a Reviewer approved a bad run" extends H5 to this arm. | Mark a case "simple" by a fixed rule (one file, under 40 changed lines, no risk area). The gate runs. The model Reviewer sees check results only. | On the simple cases: pass^k within 0.10 of B1; no run where a bad run was approved (H5); Reviewer tokens at most 0.5 of B1's Reviewer tokens. |
| L7-X1 | X1 | Stage 2 sweep, on the 2 best arms | `effort` of the Executor at `low`, `medium`, default. | Fit at the lower effort (pass^k within 0.10 of the default effort of the same arm); output tokens at least 20 percent lower; no rise in the failure class "gave up" or "check failed". |
| L7-M1 | M1 | Arm: P5 = P2 with escalation after one failed attempt | An apprentice Executor first. After one failed check, a journeyman takes over. | Fit (H1); cost at most 0.7 of B1 including the escalated runs (H3); escalation in at most half of the runs. |
| L7-K1 | K1 | Measure on every arm | Run B1 twice: the current brief order, then the cache-aware order. Read cache read and cache write from the logs. | Same pass^k within 0.05; weighted tokens per case at most 0.9 of the current order. The 0.05 band is a measure outside H1-H5. It is tighter than H1 because the change must not alter quality at all. |
| L7-P1 | P1 | Measure | Dispatch three agents with one shared prefix: at once, then staggered. | Weighted tokens (H3) of the second and third agent in the staggered run are at most 0.9 of the same agents in the at-once run. The cache read share is reported but does not decide. |
| L7-V2 | V2 | Measure of the judge | The blind judge scores 10 runs that have a known key. | The judge agrees with the key on at least 9 of 10 runs. Else H1 is not valid and L7 stops. This validity gate is a measure outside H1-H5. H1 depends on the judge, so a bad judge voids every H1 result. |
| L7-B2 | B2 | Arm only after stage 1 (new pre-written arm) | An apprentice Executor gets two tiny tasks in one brief. | Each task passes by its own checks; pass^k within 0.10 of B1; cost per task at most 0.8 of B1; no edit of a file of the other task (R8). |

Not for L7: V1 needs the gate script. L7 may use a manual rule for the gate. M2, G0 and O1 are text changes with no model risk.

## Not done

- Rework and rejection rounds by role: not measured. The session logs have no rejection count. The audit file `.guilda/audit.jsonl` was not read.
- The Architect cost has no data (cswap n = 0).
- The OpenAI prompt-cache page was not read (the fetch limit). No OpenAI cache fact is in this report.
- The session logs cover all work in this project, not only guilda work. The main-session totals (84.8M cache write, 58 percent) are a weak measure. The gains of G0 (#5) and K2 (#8) rest on them. Sums for other subagents are not in the table.
- `record_task` and the cswap CLI were not used.
- The transcript script is in the session scratchpad. It is not in the repo.
