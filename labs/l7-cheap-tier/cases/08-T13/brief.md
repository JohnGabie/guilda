Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task/0.3.0-W2 at the base commit). Work and commit only there.

ID / title: T13 — R31 and R32 in core/rules.md, the guilda session line, and the 0.3.0 glossary lines
Goal: add the two new core rules, the line that gives each session its ID, and the eight glossary
  terms of 0.3.0.
Context: this spec on feat/0.2: X1, X2, section 3a (R31, R32), section 3b (the files of the rules, the
  glossary table); S9. The 0.4.0 spec, section 3 (the address line). core/rules.md, core/glossary.md,
  scripts/hooks/session-start.mjs, scripts/lib/rules-context.mjs, tests/core-content.test.mjs,
  tests/session-start.test.mjs. The L2 report (I2, I6). DU1; picks PK10, PK11, PK12. Tier: core rule text
  and the always-on context.
Out of scope: the R32 hook (T14), R29 (T22), the Reviewer and the Architect texts.
Files it may touch: core/rules.md, core/glossary.md, scripts/hooks/session-start.mjs,
  tests/core-content.test.mjs, tests/session-start.test.mjs
Contract / interfaces: core/rules.md gets the R31 and R32 blocks of section 3a after R30, word for word.
  [from L2, I2] on a FAIL, R32 has its second Check: line. LEVELS gets R31: 'gate' and R32: 'law'. The
  limit of the full files becomes 150. The session start adds the last line 'guilda session:
  <session_id>' when session_id matches /^[A-Za-z0-9._-]{1,128}$/; [from L2, I6] on a FAIL, no line. The
  pin of 110 becomes the DU9 number: 108 on (a); 107 on (b), with a fixture with no notice of the extension; 107
  on (c). core/glossary.md gets the eight lines of section 3b (block, agent ID, address
  with the 0.4.0 text, queue journal, signal, audit log, block index, cost record), each in the fixed
  format, after the last term.
Tests that must pass: tests/core-content.test.mjs: the rule list test with R31 and R32 (S9); 'the full
  files have 150 lines or fewer' (146 now); 'R31 has the level gate'; 'R32 has the level law'; the
  glossary test with the eight new terms in order. tests/session-start.test.mjs: 'S9: the context has
  the short forms of R31 and R32 and the session line' (session_id 's-1'); 'context has 107 non-blank
  lines or fewer with a 20-line project rules file and a version notice'; 'a session_id with a space
  gives no session line'. The 107 of the test name is the DU9 pin.
  Commands: node --test tests/core-content.test.mjs tests/session-start.test.mjs; node
  scripts/lint-rules.mjs (timeout 60000); node scripts/ste-check.mjs core/rules.md core/glossary.md.
Acceptance: S9 passes (QA tool: node --test). The Reviewer compares the two blocks with section 3a, word
  for word.
Suggested tier: master
Risk area: none
Deletion rules: none
Dependencies: G0; L2; DU1, DU9
Base commit: f699c2f
