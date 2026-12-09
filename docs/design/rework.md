# deslop rework: design

Source of truth for the decisions: the talk with Leo summarized in `decisions.md` (Lavish page
`deslop-vs-no-mistakes`, closed 2026-12-09). This file says how deslop implements them, what changes
in the contract (`docs/spec.md`), and where the risk sits. Items are numbered as in `decisions.md`.
Item 4 (background runs) is already merged as PR #13.

## Goals

- Remove slop, make code better and easier to maintain, test it, and challenge the PR with questions.
- Keep every fix deslop makes today, inside the lines the PR changed. Behavior-preserving cleanups
  (removing duplication, flattening, renaming for clarity) count as fixes, as long as each one says
  plainly what changed and why.
- Ask the owner only when a fix means choosing between designs or between behaviors, touches code
  outside the diff, or deletes or weakens a test. There is no limit on the number of questions; the
  balance comes from the wording of the instructions, and Leo tunes it from daily use.
- Stop paying for work that did not change: a merge of main that leaves the PR's own diff unchanged
  reuses the last review.
- Keep the cost at one agent call per run, and make the cost visible.

Out of scope (decided): daemon, gate repo, auto rebase or conflict repair, a doc step, PR writing by
the tool, custody/sync and long CI watches.

## Flow

```
deslop run
  clean tree, lock, base, intent (as today)
  1. reuse?   last green note on a branch ancestor with the same PR diff (patch-id)
              yes -> skip review, go to 4 (0 agent calls)
  2. review   one agent call: fixes inside the PR's lines, questions for the rest,
              suggested PR body; deslop drops edits outside the PR's lines and reports them
  3. re-review  only with reReview on (config or --re-review) and when step 2 edited files
  4. commands  repo commands; red -> one fix call (checkFixAttempts), rerun
  5. CI        exact-head checks as today; red -> one fix call, push, wait
  6. try       as today (opt-in), skipped on reuse
  7. proof     git note (+ carriedFrom on reuse, + question counts), GitHub status
  exit 0 green, no open questions | 2 green, open questions | 1 red

deslop answer
  reads questions.md for the branch, applies only answered questions
  "keep it" answers: recorded, no agent call
  other answers: one agent call, edits limited to the PR's lines plus the lines each question names
  then steps 4, 5 and 7, same exit codes
```

## Exit codes

| Code | Meaning | Proof | GitHub `deslop` status |
| --- | --- | --- | --- |
| 0 | green, no open questions | note | success |
| 2 | green, open questions (verdict stays `passed`) | note | success, or failure while a blocker is open |
| 1 | red, error, or stopped | none | failure on red checks (as today) |

`deslop status` keeps its codes (0 current marker, 1 missing or stale). Usage errors stay 1.

## Item 6: rename-aware review diff (PR A)

Today every diff call passes `--no-renames`, so a moved file shows up as a full delete plus a full
add. Othrys #594 moved 784 files and produced a 9.86M-character prompt, which Codex refused (limit
1,048,576).

Change:

- The review diff (`branchTarget`), the comment inventory (`comments.ts`) and the change-path lists
  use rename detection (`-M`, git's default threshold). `--name-status -z` gives the old and new path.
- Kind selection still unions both sides of a rename, as the contract says today.
- A pure rename (similarity 100) is listed as `old -> new: renamed, content unchanged`, with no
  content and no comment-inventory entries. A rename with edits contributes only its hunks to the
  diff, never its full file content.
- The "changed text files" section keeps today's caps (32 KiB per file, 128 KiB total).

Risk: the diff text itself has no cap today. Rename detection fixes the reported case, but a huge
genuine diff can still overflow a provider. Not fixed in this rework; noted for later.

## Item 7: edit only the diff (PR A)

Today the review turn may edit any normal file, and both #594 (imports, lint exceptions) and
off-finance #143 (a test) got `deslop: fix review findings` commits outside the PR, which the worker
then had to reset.

Change:

- The allowed region is the new-side line ranges of `git diff -U0 -M base...HEAD`, computed before
  each agent turn, plus 3 lines of slack on each side (git's own context size), so a trailing comma
  or a blank line next to a changed line still counts. Lines deslop's own fix commits added in this
  run are part of `base...HEAD` already.
- The prompt names the allowed ranges per file (compressed to `file:start-end` lists) and says that
  anything outside them is a question, not an edit.
- After the turn, deslop reads `git diff -U0 HEAD` and checks each hunk's old-side range against the
  allowed region. New files and deleted files count as outside, except files the PR itself added.
- If any hunk in a file is outside, deslop reverts that file's whole agent edit (`git checkout`
  of that file from HEAD) rather than single hunks, saves the reverted patch to
  `.deslop/runs/<id>/outside-<turn>.patch`, and reports it. Reverting per file avoids committing a
  half-applied fix inside one file (a changed call without its import, for example).
- In PR A the report is a findings line naming the file and the patch. In PR B it becomes a
  question (tag `later`, or `blocker` when it came from a check-fix turn), and an answer of `apply`
  makes `deslop answer` apply the saved patch.
- The rule covers review, re-review, check-fix, try and answer turns. Repo commands (formatters,
  `lint:fix`) keep committing their own edits, since those are the repository's tools, not deslop's.
- `deslop clean <path>...` keeps today's scope: every line under the given paths is inside.

Risks:

- This is the riskiest change in the rework. Cross-file coupling still breaks: a fix inside the PR
  that needs a helper outside it is half-applied when the helper's file is reverted. The checks catch
  the breakage, the check-fix turn is told the same rule, and the run ends red with the saved patch
  and a question. That is a worse outcome than today only when the old outside edit was right.
- Check-fix turns lose the ability to fix a test outside the PR that the PR broke. That now ends red
  with a question instead of a silent outside commit. This is the behavior Leo asked for, but it will
  show up as more red runs at first.
- The 3-line slack is a guess. It is one constant and Leo can tune it.

## Item 1: proof survives a merge of main (PR A)

Today the proof is a git note on one exact commit. A merge of main makes a new head with no note,
and the next run does the full review again (median 15 minutes on Othrys, up to five runs on one PR).

Change:

- Before the review, deslop lists the commits in `base..HEAD` (newest first) that carry a deslop
  note with `verdict: passed` and `mode` of `run`, `answer` or a carried run. It takes the newest.
- It compares `git diff -M base...<noted>` with `git diff -M base...HEAD`, both piped through
  `git patch-id --verbatim` (whitespace kept, so an indentation change still counts as a change;
  line numbers and blob ids are ignored, so a main merge that only shifts lines still matches).
  `base...X` diffs from the merge base, so each side is the PR's own diff at that time.
- Equal ids: the review is reused. No agent call, no try. Repo commands and CI rerun on the new head
  (Q1: both rerun). A red check gets the normal fix call; with no session to resume, it is a fresh
  call carrying the prior findings, like today's custom-provider fallback.
- The new note keeps the usual fields plus `carriedFrom: <noted commit>` and `patchId`. The record
  says `review: reused from <commit> (<record path>)` and its findings point at that record.
- A merge that resolved conflicts changes the PR's diff, so its id differs and the full review runs.
  A rebase leaves the old noted commit off the branch, so it also runs in full (merge only, as decided).

Risk: a main change can make an unchanged PR diff wrong (main renamed something the PR calls). The
checks catch what they test; review-level issues are missed. This is the trade Leo accepted, and
no-mistakes makes the same one.

## Item 2: findings become owner questions (PR B)

### What the reviewer writes

The review prompt's editor contract gains the fix-or-ask rule (D1). Every finding is one of:

- `Fixed: <file>:<lines> <what changed and why>` for settled fixes inside the PR's lines, including
  behavior-preserving cleanups.
- A question, for a choice between designs or behaviors, a change outside the diff, or deleting or
  weakening a test:

```
Question [blocker|later] <file>:<lines>: <the question in one sentence>
  Options: A) <keep as is> B) <alternative>
  Recommendation: <letter and why>
```

The reviewer tags each question `blocker` (merging as is would be wrong) or `later` (D9). Questions
go in the same findings file the agent writes today, so provider permissions do not change. After
the turn deslop parses the `Question` blocks out of that text; anything that does not parse stays
in the findings text and is reported as unparsed.

### Skills per path (D2)

`select()` already picks skills per path. The prompt now lists, for each skill, the paths it applies
to (grouped by skill set, capped at 200 paths per group with the kind's patterns for the rest), and
says to apply a skill only to its paths. A `.gitkeep` under a code kind no longer pulls `review-code`
onto a design doc.

### questions.md (D3, D7, D8)

One file per branch: `~/.deslop/repos/<repo>/reviews/<branch>/questions.md`, keyed by branch and
never moved when a PR appears (D8). deslop owns its layout; the owner edits only `Answer:` lines and
tags.

```
# deslop questions: feat-x

<!-- Write under Answer:, then run deslop answer. "keep it" keeps the code as is.
     Change [later] to [blocker] or back to retag. -->

## Q1 [blocker] open
File: src/auth.ts:40-52
Asked: 2026-12-09, run 3f2c...
Question: Logout resets all links. Keep that, or clear only the session?
Options: A) keep as is B) clear only the session
Recommendation: B, the reset drops links the user still owns.
Answer:
```

- States: `open`, `kept`, `applied`. A non-empty `Answer:` on an open question means answered.
- New questions get the next number. Every full review gets the whole file in its prompt, with the
  rule: never ask again what is already asked, kept or applied (D7).
- deslop rewrites the file from its parsed entries. A parse failure stops with the line number and
  leaves the file untouched, so an answer is never lost.

### deslop answer (D6)

- Same preconditions as `run`: clean tree, lock, not the default branch.
- Answers matching `keep` / `keep it` mark the question `kept`, with no agent call.
- The rest go to one fresh agent call: the intent, the answered questions and their answers, and
  the rule to apply exactly those and nothing else. The allowed region is the PR's lines plus each
  answered question's `File:` ranges. A question created from an outside patch (item 7) with the
  answer `apply` gets that patch applied by deslop with `git apply`, and only falls back to the
  agent when the patch no longer applies.
- Edits commit as `deslop: apply answers`, then commands, CI and proof run as in `run`, with
  `mode: "answer"`. No re-review, no try.
- With only `kept` answers and a current note on HEAD, deslop updates the note's question counts
  and the GitHub status without rerunning checks.

### Exit code and status (D4, D5)

- Open questions after a green run: exit 2, verdict `passed`, note written with
  `questions: {open, blockers}`.
- The GitHub `deslop` status is `failure` with `N blocker question(s) open; run deslop answer` while
  a blocker is open, `success` otherwise. `status --publish` reads the counts from the note.
- `run.json` and the record gain `questions: {open, blockers, file}`. The summary prints
  `questions: 1 blocker, 2 later -> <questions.md>`.

Risks:

- Exit code 2 is new. Othrys workers that treat any non-zero exit as red will see questions as
  failures until they learn the code. Consumers pinned to a tarball also need a release and a
  dependency bump (project know-how), so this does not change them by surprise.
- A `deslop` status that is red while a blocker is open blocks merging where branch protection
  requires it. That is the point of D5, but it is new.
- Parsing agent text is the weakest link. The format is small and the fallback keeps the text.

## Item 3: test audit rules (PR B)

`skills/audit-tests/SKILL.md` gains three rules, with no code change:

- No test that greps or reads source text to assert behavior; run the code instead.
- Expected values come from an independent oracle (the spec, a worked example, a known-good
  fixture), never from calling the code under test or copying its output.
- A regression test must fail before the fix; say how that was checked.

It also stops deleting tests on its own: a test deletion or weakening is a question (the balance
rule), and `Prefer deleting unnecessary tests` becomes "propose deleting".

## Item 5: cost per run (PR B)

- Each agent call returns usage. Claude's JSON envelope has `total_cost_usd` and `usage`
  (input, cache read/creation, output). Codex `--json` emits `turn.completed` events with
  `usage` (input, cached input, output) and no price.
- `run.json` and the record gain:

```json
"cost": {
  "calls": [
    { "call": "review", "provider": "codex", "model": "gpt-5.5", "tokens": { "in": 480000, "cached": 410000, "out": 2300 }, "usd": 0.27 }
  ],
  "total": { "tokens": { "in": 480000, "cached": 410000, "out": 2300 }, "usd": 0.27 }
}
```

- `call` is `review`, `re-review`, `check-fix <n>`, `try` or `answer`.
- Codex dollars come from a `prices` table in `~/.deslop/settings.json`, in $ per 1M tokens per
  model: `{"prices": {"gpt-5.5": {"in": 1.25, "cached": 0.13, "out": 10}}}`. No entry, or no model
  name, gives `usd: null` and the total says it is partial. Custom providers report no usage.
- The summary prints `cost: 0.48M tokens in, 2.3k out, $0.27 (1 call)`.

## Item 8: PR body suggestion (PR C)

- The review prompt already holds the PR body as intent. The same call is asked to write a
  suggested body to `<record>.pr-body.md` only when edits are needed: missing template sections,
  a claim with no evidence line (that is also a finding), or text that no longer matches the diff.
  No extra agent call.
- The try turn may add Evidence lines marked `(deslop try)` to the same file.
- deslop fills the folded `deslop (for agents)` block between `<!-- deslop:begin -->` and
  `<!-- deslop:end -->` itself: checks, open questions, cost and the record path.
- Config `prBody`: `"suggest"` (default) puts the path in the record and the summary
  (`pr body: suggested -> <file>`); `"apply"` runs `gh pr edit <n> --body-file` after a green run,
  as the user; `"off"` skips it.

Risk: `apply` writes to GitHub as the user. It is opt-in, and the dogfood runs leave it off.

## Item 9: opt-in second review (PR C)

- Config `reReview: true` or `deslop run --re-review` turns it on. Off by default.
- After the review commit, if the first review edited files, a fresh agent call reviews the new
  `base...HEAD` diff with the first review's findings and questions in the prompt, and fixes what it
  finds under the same rules. No second review when the first changed nothing.
- Cost: one extra call, only when on.

## PR body template (PR C)

`deslop init` writes this to `.github/pull_request_template.md` (existing templates get only the
missing sections, as today):

```md
<!--
How to write this:
- The top four sections are for humans: 1-3 short lines each, plain words.
- Evidence uses one standard per line: what you ran or opened -> what you saw.
- Agents read the folded deslop section.
- No filler, no em dashes, no restating the diff.
-->

## What and why

<!-- e.g. Merging main no longer reruns the full review, so PRs reach green faster. -->

## How to try it

<!-- e.g. Merge main into a reviewed PR, run deslop, see "review: reused".
UI: open /settings, toggle Dark, reload, see it stay on. -->

## Evidence

<!-- One line per claim: ran/opened -> saw.
e.g. deslop on PR #571 -> "review: reused", 0 agent calls.
UI: a screenshot, or a short recording when behavior changes, before -> after.
Both the author and deslop add lines; deslop marks its own "(deslop try)". -->

## Where to focus

Read closely:
<!-- e.g. src/run.ts: the reuse check. -->

Safe to skim:
<!-- e.g. 40 renamed files, lockfile, generated types, formatting only. -->

<details>
<summary>deslop (for agents)</summary>

### Intent

<!-- e.g. Keep proof across main merges; rerun local checks and CI. -->

### Try

Try: none
<!-- none, code or ui, then what to exercise. -->

### Intentional slop

<!-- One item per line: file, what is kept, and why. -->

<!-- deslop:begin -->
<!-- deslop:end -->

</details>
```

- `tryOverride` reads the `Try:` line from `### Try` (inside the folded block) as well as from the
  old `How to try this` heading, so existing PRs keep working. Today it stops at `<details`, so this
  needs care.
- `kill-ai-slop` already reads the "Intentional slop" section by name; it now sits under `###` inside
  the fold, which the skill text covers.

## init and setup (PR C)

- Interactive on a terminal: asks for commands (`name=command`, one per line, blank ends), the CI
  checks to wait for (blank means local only), whether to add the PR template, and whether the config
  is shared (committed `deslop.config.json`) or for this machine only.
- Flags for agents, no prompts: `--command` (repeatable, required), `--check` (repeatable, now
  optional), `--no-pr-template`, `--machine`. A missing or bad flag errors with the fix, for example
  `Missing --command; pass --command tests="npm test"`.
- Without `--check`, the kind gets `"checks": []`: proof stays a local git note, with no GitHub
  status and no CI wait. Config validation already allows this; only init required `--check`.
- Machine-local config lives at `~/.deslop/repos/<repo>/config.json`. `loadConfig` reads the repo
  file when it exists, else the machine file. `--machine` skips the PR template.
- init never adds CI workflows and copies no skills into the repo (Q7). The shipped skills stay in
  deslop.
- An agent guide ships as `docs/agents.md` (flow, exit codes, questions loop, files, cost, safe
  flags). `deslop help` prints the usage and the guide's absolute path. A plain `deslop` run's
  summary ends with `agents: run deslop help`.

## Files

```
repo/
  deslop.config.json            shared config (or machine-local, below)
  .github/pull_request_template.md
  .deslop/runs/<id>/            run.json (live), agent-*.log, checks-*.log, outside-*.patch
~/.deslop/
  settings.json                 reviewer, models, timeout, prices (new)
  repos/<repo>/config.json      machine-local config (new)
  repos/<repo>/reviews/<branch>/<YYYY-MM-DD>-<n>.json   records (moved, see below)
  repos/<repo>/reviews/<branch>/questions.md            one per branch (new)
  repos/<repo>/reviews/<branch>/<record>.pr-body.md     suggested body (new)
git: refs/notes/deslop          proof notes (+ carriedFrom, patchId, questions)
```

Records move from `reviews/<date>-PR-<n>.json` to `reviews/<branch>/<date>-<n>.json` in PR B, with
the branch name made filesystem-safe. Old records stay where they are and nothing reads them.
Anything outside deslop that globbed the old names needs updating; I found none in this repo.

## Config

New keys:

| Where | Key | Values | Default | PR |
| --- | --- | --- | --- | --- |
| `deslop.config.json` | `reReview` | boolean | `false` | C |
| `deslop.config.json` | `prBody` | `suggest`, `apply`, `off` | `suggest` | C |
| `~/.deslop/settings.json` | `prices` | model -> `{in, cached, out}` $ per 1M | none | B |

New flags: `run --re-review` (C), `init --machine` (C), `deslop answer [run options]` (B).

## Cost

| Run | Agent calls |
| --- | --- |
| full review | 1 (as today) |
| reused review | 0 |
| second review on | +1 |
| each red check fixed | +1 (bounded by `checkFixAttempts`) |
| try on | +1 (as today) |
| `deslop answer` | 1, or 0 when every answer is "keep it" |

The PR body suggestion and the questions ride in the review call.

## The three PRs

Each PR updates `docs/spec.md` and the README for the behavior it changes, passes `npm run lint`,
`npm run typecheck` and `npm test`, and carries its dogfood results in the PR body.

- **A, what deslop looks at** (branch `poseidon/deslop-rework-from-no-mistakes-talk`, base `main`):
  items 6, 7, 1. Touches `run.ts` (diff calls, reuse check, scope enforcement), `scope.ts`,
  `comments.ts`, `cli.ts` (`status --publish` path list), `review.ts` (prompt ranges), a new
  `diff.ts` for line ranges and patch-ids if `run.ts` gets too long. Tests: a rename-only branch
  gives a short prompt; an outside edit is reverted and reported; a merge of main reuses the review
  with 0 agent calls and a note carrying `carriedFrom`; a conflict-resolving merge does not.
- **B, the questions loop** (branch `poseidon/deslop-rework-b-questions`, base A): item 2 (D1-D9),
  item 5, item 3. New `questions.ts` (parse, render, merge), `deslop answer` in `cli.ts`/`run.ts`,
  exit code 2, status/note counts, the cost parser in `review.ts`, `prices` in settings, the
  records move, skill text. Tests: questions parse and survive a rewrite; exit 2 with an open
  question; `keep it` needs no agent call; a blocker turns the status red; cost totals from a
  Claude envelope and from Codex events with a prices table.
- **C, setup and PR body** (branch `poseidon/deslop-rework-c-setup`, base B): template text and
  `tryOverride`, interactive init with flags and `--machine`, optional checks, machine-local config,
  `docs/agents.md` and `deslop help`, item 8, item 9.

## Dogfooding

For each PR: run the new deslop on its own branch (`node src/cli.ts run`), then on one or two real
open PRs from `~/projects/othrys` or `~/projects/off-finance` in a scratch clone. The scratch clone
must not write to GitHub:

- `--local`, and `git remote set-url --push origin no-push` in the clone, so no fix commit is pushed.
- `GH_CONFIG_DIR` pointed at an empty folder and `GH_TOKEN` unset, so `gh` is signed out: the red-run
  status (`invalidate` posts a failure status under `--local` too, whenever the red head is already
  pushed, which a checked-out PR head is) and `prBody: apply` cannot
  reach GitHub. The PR body is fetched beforehand with my own `gh` and passed with `--intent`.
- Runs go in named tmux sessions and start only when the 1-minute load is under 20.

## Open points for the review

1. Item 7 reverts per file, not per hunk. Is that the right trade, or should a file's inside hunks
   be kept and only outside hunks dropped?
2. Item 7 counts new files as outside (so a new test file becomes a question). Should a new test file
   for behavior the PR adds count as inside?
3. Item 1 accepts notes from `answer` runs and carried runs as reuse sources, so an answer commit is
   never fully re-reviewed. The alternative accepts only `run` notes, which costs one review after
   each `deslop answer`.
4. Questions ride in the findings file in a line format, instead of a separate JSON file the agent
   writes. That keeps provider permissions unchanged but depends on parsing.
