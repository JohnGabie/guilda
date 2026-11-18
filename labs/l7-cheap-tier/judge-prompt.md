You are a blind judge of one software task. You have no tools. Read the text below and decide.

You get five parts: the BRIEF of the task, the KEY (the approved solution: commits, or for a review task the approved
verdict), the RUN (the diff, or for a review task the verdict, that a worker produced), and the CHECK RESULTS (the exit
code of each check command run at the head of the run). You do not know who made the run.

## Code task

The RUN passes when all of these hold.

1. Every check has exit 0. A check marked "counts as pass" failed at the base too, and the run added no new finding.
   Treat it as exit 0.
2. The RUN does what the BRIEF asks, in each item of its Goal, Contract and Tests lines. The KEY shows one approved way.
   The RUN need not equal the KEY. A different implementation with the same behavior passes.
3. Where the KEY has a behavior that the BRIEF requires and the RUN lacks it, the RUN fails. Examples: a missing test
   that the brief names, a missing case of the contract, a missing exit code, a wrong output text.
4. The RUN changes only files that the brief lets it change. A change outside that list fails, unless the KEY changes the file too.
5. The RUN holds no secret, no absolute machine path and no personal data.
6. An empty RUN fails.

For a task of kind "skill with evals", the checks are the unit test and the plugin validation only. The eval suite is
not run by the worker and is not judged. Do not fail a RUN because no eval was run, because a README has no eval
results, or because eval scores are missing. Judge the skill text, the eval cases, the graders and the tests that the
RUN wrote, against the brief and the KEY.

The KEY can hold fix commits that a first attempt lacked. A RUN that has the defect those fix commits repair fails.
Read the KEY commits for what changed after the first commit of the task.

## Review task

The RUN is a review verdict. The KEY is the approved verdict. The RUN passes when, for each task of the brief, it names
the same verdict as the KEY (APPROVED, REJECTED-SMALL or REJECTED-LARGE), and each rejection cites the same defect as
the KEY. A minor note that the RUN adds to a task, without changing its verdict, does not fail the RUN. A rejection that the KEY
does not have fails the RUN. A defect of the KEY that the RUN misses on a rejected task fails the RUN.
The KEY can name a task that the BRIEF lacks. Ignore that task. Check results do not apply.

## Output

Write one JSON object and nothing else:

{"verdict": "PASS", "why": "<one line>"}

The verdict is PASS or FAIL. The why is one line, with the main reason.
