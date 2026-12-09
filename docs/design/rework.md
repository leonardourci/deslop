# deslop rework: design

Source of truth for the decisions: the talk with Leo summarized in `decisions.md` (Lavish page
`deslop-vs-no-mistakes`, closed 2026-12-09). This file says how deslop implements them, what changes
in the contract (`docs/spec.md`), and where the risk sits. Items are numbered as in `decisions.md`.
Item 4 (background runs) is already merged as PR #13. Fable reviewed the first draft (14 must-fix,
11 nice-to-have); this version folds that review in, with Titan's calls on findings 1 and 2.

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
deslop run [--fresh]
  clean tree, lock, base, intent (as today)
  1. reuse?   a passed note on a commit in base..HEAD whose stored patchId equals
              patchId(base...HEAD), unless --fresh -> skip review and try (0 agent calls)
  2. review   one agent call: fixes inside the PR's files, questions for the rest,
              suggested PR body; deslop reverts edits to files the PR did not touch
  3. re-review  only with reReview on (config or --re-review) and when step 2 edited files
  4. commands  repo commands; red -> one fix call (checkFixAttempts), rerun
  5. CI        exact-head checks as today; red -> one fix call, push, wait
  6. try       as today (opt-in), skipped on reuse
  7. proof     git note with patchId (+ carriedFrom on reuse, + question counts), GitHub status
  exit 0 green, no open questions | 2 green, open questions | 1 red

deslop answer
  only when HEAD passes the reuse test (else "changes since the last review; run deslop")
  reads questions.md for the branch, applies only answered questions
  "keep it" answers: recorded, no agent call
  other answers: one agent call, edits limited to the PR's files plus each answered question's file
  then steps 4, 5 and 7, same exit codes
```

## Exit codes

| Code | Meaning | Proof | GitHub `deslop` status |
| --- | --- | --- | --- |
| 0 | green, no open questions | note | success |
| 2 | green, open questions (verdict stays `passed`) | note | success, or failure while a blocker is open |
| 1 | red, error, or stopped | none | failure on red checks (as today) |

`deslop status` exits 0 with a current marker and no open questions, 2 with a current marker and
open questions (it prints the questions line), and 1 when the marker is missing or stale. That is how
a detached run's caller sees questions: `run --detach` returns at once, and `run.json` also carries
the counts. Usage errors stay 1.

## Item 6: rename-aware, capped review diff (PR A)

Today every diff call passes `--no-renames`, so a moved file shows up as a full delete plus a full
add. Othrys #594 moved 784 files and produced a 9.86M-character prompt, which Codex refused (limit
1,048,576). Rename detection alone is not enough: default `-M` silently gives up past 1000 files
when basenames change, and a lockfile, generated code or snapshots overflow the same way.

Change:

- Path lists keep `--no-renames` (`run.ts` path lists, `scope.ts`, `cli.ts status --publish`): kind
  selection wants both sides of a rename and already gets them.
- Only rendered content uses rename detection, with `-M -l0` (no rename limit): the `branchTarget`
  diff, and one `git diff -M -l0 -U0 base HEAD` parsed per file. That one parse gives the added-line
  ranges for the comment inventory (replacing `comments.ts`'s git call per file), the PR's line
  ranges for item 7 and the pure renames.
- A pure rename is one line, `old -> new: renamed, content unchanged`, with no content and no
  comment-inventory entries. A rename with edits shows its hunks only.
- The rendered diff is capped per file (32 KiB) and in total (256 KiB). Past a cap, a file's entry
  is `path: +a -b, diff omitted; read the file`, which the agent can do with Read (`clean` already
  works that way). The "changed text files" section keeps today's caps and also skips pure renames.

## Item 1: proof survives a merge of main (PR A)

Today the proof is a git note on one exact commit. A merge of main makes a new head with no note,
and the next run does the full review again (median 15 minutes on Othrys, up to five runs on one PR).

Change:

- Every passed note stores `patchId`: `git diff -M -l0 <base> <head> | git patch-id --verbatim`,
  where `<base>` is the merge base the run reviewed against. `--verbatim` keeps whitespace, so an
  indentation change counts; line numbers and blob ids are ignored, so a main merge that only
  shifts lines still matches.
- Before the review, deslop computes the same id for the current `base...HEAD` once and checks every
  commit in `base..HEAD` that carries a passed note (`mode` `run` or `answer`) whose `head` is that
  commit. A match on any of them reuses the review. Storing the id at write time means a note from
  `--base HEAD~1` (a partial diff), a retargeted PR or an amended commit that inherited a note via
  `notes.rewriteRef` never matches the full PR diff.
- `deslop run --fresh` skips the reuse check.
- On reuse: no agent call and no try. Repo commands and CI rerun on the new head (Q1: both rerun).
  A red check gets the normal fix call; with no session to resume, it is a fresh call carrying the
  prior findings and the capped diff.
- The new note carries `carriedFrom: <noted commit>` and the record says
  `review: reused from <commit>`.
- A merge that resolved conflicts, a rebase, a force push or a squashed stack parent all change or
  lose the id, so they fall back to a full review.

Risk: a main change can make an unchanged PR diff wrong (main renamed something the PR calls). The
checks catch what they test; review-level issues are missed. This is the trade Leo accepted, and
no-mistakes makes the same one.

## Item 5: cost per run (PR A)

- Each agent call returns usage. `run.json` and the record gain:

```json
"cost": {
  "calls": [
    { "call": "review", "provider": "codex", "model": "gpt-5.5", "tokens": { "in": 70000, "cached": 410000, "out": 2300 }, "usd": 0.16 }
  ],
  "total": { "tokens": { "in": 70000, "cached": 410000, "out": 2300 }, "usd": 0.16, "partial": false }
}
```

- `in` is uncached input and `cached` is cache reads, for both providers. Codex `turn.completed`
  `usage.input_tokens` includes cached tokens, so `in = input_tokens - cached_input_tokens`. Claude's
  `usage.input_tokens` already excludes the cache, so `in = input_tokens + cache_creation_input_tokens`
  and `cached = cache_read_input_tokens`. Claude's `total_cost_usd` is cumulative for the session:
  on a real `--resume` envelope it held both calls ($0.55 then $0.59). So a call's dollars are its
  `total_cost_usd` minus the session's previous total, which the session record carries. Its `usage`
  is per call. Codex reports `usage` per `turn.completed` (input, cached input, output, reasoning)
  and no model name, and deslop runs it with `--ignore-user-config`, so the model is the configured
  one when set.
- Codex dollars come from `prices` in `~/.deslop/settings.json`, $ per 1M tokens per model:
  `{"prices": {"gpt-5.5": {"in": 1.25, "cached": 0.13, "out": 10}}}`. The example above is
  70k x 1.25 + 410k x 0.13 + 2.3k x 10, per million, which is $0.16. The lookup tries the model,
  then the provider name (`"codex"`) for runs on Codex's default model. No entry gives `usd: null`
  and `total.partial: true`. Custom providers report no usage.
- `call` is `review`, `re-review`, `check-fix <n>`, `try` or `answer`.
- The summary prints `cost: 70k in, 410k cached, 2.3k out, $0.16 (1 call)`.

## Item 7: edit only the diff (PR B)

Today the review turn may edit any normal file. Othrys #594 (imports, lint exceptions) and
off-finance #143 got `deslop: fix review findings` commits in files the PR did not touch, which the
worker then had to reset.

The PR's lines are the new-side ranges of the `-U0` parse from item 6, plus 3 lines of slack. The
rule, decided by Titan under Leo's balance rule (finding 1):

- **Files the PR did not touch** are hard-blocked. Any agent edit there is reverted.
- **Files the PR touched** keep the agent's edits when at least one hunk is inside the PR's lines.
  A hunk outside them is allowed only when an inside fix needs it (an import, a now-unused helper
  after removing duplication) and is listed in the summary and the record as
  `outside PR lines: src/a.ts:3`. A touched file whose hunks are all outside is reverted.
- **Tests** (finding 2): a new file matching `testFile`, and pure-addition hunks in an existing test
  file, count as inside, even in files the PR did not touch. Changing or removing existing test lines
  outside the PR's lines is a question: that file's edits are reverted.
- **New non-test files** are outside (a new module is a design choice) and reverted.
- Reverted edits are saved, with context, as one patch per file beside `questions.md`
  (`git diff --binary HEAD -- <file>`, after `git add -N` for new files), so the owner can answer
  from any copy. Each becomes a question; the answer `apply` makes `deslop answer` run
  `git apply --3way` on it, with the agent as fallback when it no longer applies.
- The review prompt states the rule; the diff's hunk headers already carry the ranges, so the prompt
  lists no ranges. Only the `answer` call, which has no diff, gets the ranges it may touch.
- The rule covers review, re-review, check-fix, try and answer turns. Repo commands (formatters,
  `lint:fix`) keep committing their own edits; those are the repository's tools.
- When every check-fix edit is reverted, the run ends red with "the fix was outside the PR; see
  question Qn", not `NO_FIX`.
- `deslop clean <path>...` keeps today's scope: every file under the given paths is inside.

Risks:

- Allowing needed outside lines in touched files trusts the agent's judgment of "needed". The
  summary lists every one, so drift shows up in daily use.
- Check-fix turns lose the ability to fix code in an untouched file that the PR broke. That now ends
  red with a question instead of a silent outside commit. This is what Leo asked for, but it will
  show up as more red runs at first.

## Item 2: findings become owner questions (PR B)

### What the reviewer writes

The review prompt's editor contract gains the fix-or-ask rule (D1). Every finding is one of:

- `Fixed: <file>:<lines> <what changed and why>`, for settled fixes inside the PR's files,
  including behavior-preserving cleanups.
- A question, for a choice between designs or behaviors, a change outside the diff, or deleting or
  weakening a test:

```
Question [blocker|later] <file>:<lines>: <the question in one sentence>
  Options: A) <keep as is> B) <alternative>
  Recommendation: <letter and why>
```

The reviewer tags each question `blocker` (merging as is would be wrong) or `later` (D9). Questions
go in the same findings file the agent writes today: one channel for Codex, Claude and custom
providers, and a bad block degrades alone. The parser is forgiving (`Question [tag]` after an
optional `-`, `*` or `#`), dedupes against questions already in the file (the findings file is
cumulative across check-fix and try turns), keeps unparsed text in the findings and prints the
unparsed count in the summary.

### Skills per path (D2)

`select()` already picks skills per path. The prompt now lists, for each skill, the paths it applies
to (grouped by skill set, capped at 200 paths per group with the kind's patterns for the rest), and
says to apply a skill only to its paths.

### questions.md (D3, D7, D8)

One file per branch: `~/.deslop/repos/<repo>/reviews/<branch>/questions.md`, keyed by branch and
never moved when a PR appears (D8). It is written right after each agent turn, on red runs too.
deslop owns its layout; the owner edits only `Answer:` lines and tags.

```
# deslop questions: feat-x
<!-- first commit: 1a2b3c4 -->

<!-- Write under Answer:, then run deslop answer. "keep it" keeps the code as is.
     Change [later] to [blocker] or back to retag. Only the owner answers a blocker. -->

## Q1 [blocker] open
File: src/auth.ts:40-52
Asked: 2026-12-09, run 3f2c...
Question: Logout resets all links. Keep that, or clear only the session?
Options: A) keep as is B) clear only the session
Recommendation: B, the reset drops links the user still owns.
Answer:
```

- States: `open`, `kept`, `applied`. A non-empty `Answer:` on an open question means answered.
- The header records the branch's first commit. A reused branch name with a different first commit
  moves the old file aside (`questions-<date>.md`) and starts fresh, so old `kept` answers do not
  suppress new questions.
- New questions get the next number. Every full review gets the whole file in its prompt, with the
  rule: never ask again what is already asked, kept or applied (D7).
- deslop rewrites the file from its parsed entries. A parse failure stops with the line number and
  leaves the file untouched, so an answer is never lost.

### deslop answer (D6)

- Same preconditions as `run`: clean tree, lock, not the default branch. It also requires a review
  of HEAD (finding 6): a note that passes the reuse test from item 1, or the record of a red run
  whose final head is HEAD and whose checks ran (Leo, 2026-12-09), so a blocker raised by a
  check-fix turn can be answered right away. After a red run it always verifies before proof.
  Otherwise it stops with "changes since the last review; run deslop", so a hand commit never
  gets proof without a review.
- A batch that fails partway (a patch applied, then the agent call fails) is rolled back: the
  checkout is reset to HEAD, the batch's new files removed and `questions.md` restored, so every
  question stays open (Leo, 2026-12-09).
- Answers matching `keep` / `keep it` mark the question `kept`, with no agent call.
- Answers of `apply` on a question with a saved patch run `git apply --3way` on it.
- The rest go to one fresh agent call: the intent, the answered questions and their answers, and
  the rule to apply exactly those and nothing else. The allowed region is the PR's files plus each
  answered question's whole file; the question's line numbers are a hint, since fix commits,
  formatters and merges shift them.
- Edits commit as `deslop: apply answers`, then commands, CI and proof run as in `run`, with
  `mode: "answer"`. No re-review, no try.
- With only `kept` answers and a current note on HEAD, deslop updates the note's question counts
  and the GitHub status without rerunning checks.
- Who answers: the owner. The agent guide says a worker never answers a blocker; it reports the
  question and waits.

### Exit code and status (D4, D5)

- Open questions after a green run: exit 2, verdict `passed`, note written with
  `questions: {open, blockers}`.
- The GitHub `deslop` status is `failure` with `N blocker question(s) open; run deslop answer` while
  a blocker is open, `success` otherwise. `status --publish` reads the counts from the note.
- `run.json` and the record gain `questions: {open, blockers, file}`. The summary prints
  `questions: 1 blocker, 2 later -> <questions.md>`.

Risks:

- Exit code 2 is new. Callers that treat any non-zero exit as red will see questions as failures
  until they learn the code. Consumers pinned to a tarball also need a release and a dependency bump,
  so this does not change them by surprise.
- A `deslop` status that is red while a blocker is open blocks merging where branch protection
  requires it. That is the point of D5, but it is new.

### Machine state key (finding 10)

`~/.deslop/repos/<repo>` is keyed by the origin's basename today, so two repos named `web` share
questions (and, in PR C, machine config). PR B keys it by `<owner>-<name>` parsed from origin, or
`<folder>-<8-char hash of the path>` without an origin. Old records stay where they are; nothing
reads them. No local skills exist under the old keys on Leo's machine, so there is no migration.

## Item 3: test audit rules (PR B)

`skills/audit-tests/SKILL.md` gains three rules, with no code change:

- No test that greps or reads source text to assert behavior; run the code instead.
- Expected values come from an independent oracle (the spec, a worked example, a known-good
  fixture), never from calling the code under test or copying its output.
- A regression test must fail before the fix. Say whether that was checked by reading (review) or
  by running it (try); never claim a run that did not happen.

It also stops deleting tests on its own: a test deletion or weakening is a question, and "Prefer
deleting unnecessary tests" becomes "propose deleting".

## Item 8: PR body suggestion (PR C)

- Only when the intent source is `pr`. The review call writes a suggested body into the findings
  file between `<!-- deslop:pr-body -->` and `<!-- deslop:pr-body:end -->`, only when edits are
  needed: missing template sections, a claim with no evidence line (also a finding), or text that no
  longer matches the diff. No extra call and no second writable file.
- The try turn may add Evidence lines marked `(deslop try)` inside the same markers.
- deslop fills the folded `deslop (for agents)` block between `<!-- deslop:begin -->` and
  `<!-- deslop:end -->`: checks, open questions, cost, the run id and the head SHA. No local paths.
- Config `prBody`: `"suggest"` (default) stores the body in the record as `prBody` and prints
  `pr body: suggested -> <record>`; `"apply"` reads the PR body again after a green run, skips when
  it changed during the run, and otherwise runs `gh pr edit <n> --body-file`, as the user; `"off"`
  skips it.

Risk: `apply` writes to GitHub as the user. It is opt-in, and the dogfood runs leave it off. An
author edit landing between deslop's re-read and its write would be overwritten, since `gh` has no
conditional write; Leo accepted that window for an opt-in setting (2026-12-09).

## Item 9: opt-in second review (PR C)

- Config `reReview: true` or `deslop run --re-review` turns it on. Off by default.
- After the review commit, if the first review edited files, a fresh agent call reviews the new
  `base...HEAD` diff with the first review's findings and questions in the prompt, and fixes what it
  finds under the same rules. No second review when the first changed nothing.
- Built last in PR C. `deslop run --fresh` after a run covers much of the same need by hand.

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

<!-- A line "Try: none", "Try: code" or "Try: ui" overrides the repository default for this PR.
e.g. Merge main into a reviewed PR, run deslop, see "review: reused".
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

### Intentional slop

<!-- One item per line: file, what is kept, and why. -->

<!-- deslop:begin -->
<!-- deslop:end -->

</details>
```

- One home for try guidance (finding 23): the mode comes from the first line, outside comments, that
  is exactly `Try: none|code|ui` anywhere in the body; the guidance is the "How to try it" section
  (or the old "How to try this"). The example `Try:` line lives in a comment, so a PR opened from the
  template does not turn off a kind's configured try (finding 9).
- `kill-ai-slop` reads the "Intentional slop" section by name, folded or not.

## init and setup (PR C)

- Interactive on a terminal: asks for commands (`name=command`, one per line, blank ends), the CI
  checks to wait for (blank means local only), whether to add the PR template, and whether the config
  is shared (committed `deslop.config.json`) or for this machine only.
- Flags for agents, no prompts: `--command` (repeatable, required), `--check` (repeatable, now
  optional), `--no-pr-template`, `--machine`. A missing or bad flag errors with the fix, for example
  `Missing --command; pass --command tests="npm test"`.
- Without `--check`, the kind gets `"checks": []`: proof stays a local git note, with no GitHub
  status and no CI wait.
- Machine-local config lives at `~/.deslop/repos/<repo>/config.json` (keyed as in PR B).
  `loadConfig` reads the repo file when it exists, else the machine file. `--machine` skips the PR
  template.
- init never adds CI workflows and copies no skills into the repo (Q7).
- An agent guide ships as `docs/agents.md`. PR B writes the part about exit 2, questions and
  `deslop answer`; PR C adds setup. `deslop help` prints the usage and the guide's text, since a
  sandboxed agent may not read a path under a global install. A plain `deslop` run's summary ends
  with `agents: run deslop help`.

## Files

```
repo/
  deslop.config.json            shared config (or machine-local, below)
  .github/pull_request_template.md
  .deslop/runs/<id>/            run.json (live), agent-*.log, checks-*.log
~/.deslop/
  settings.json                 reviewer, models, timeout, prices (A)
  repos/<owner>-<name>/config.json                       machine-local config (C)
  repos/<owner>-<name>/reviews/<branch>/<YYYY-MM-DD>-<n>.json   records (B)
  repos/<owner>-<name>/reviews/<branch>/questions.md     one per branch (B)
  repos/<owner>-<name>/reviews/<branch>/patches/Qn.patch  reverted outside edits (B)
git: refs/notes/deslop          proof notes (+ patchId, carriedFrom, questions)
```

## Config

| Where | Key | Values | Default | PR |
| --- | --- | --- | --- | --- |
| `~/.deslop/settings.json` | `prices` | model -> `{in, cached, out}` $ per 1M | none | A |
| `deslop.config.json` | `reReview` | boolean | `false` | C |
| `deslop.config.json` | `prBody` | `suggest`, `apply`, `off` | `suggest` | C |

Flags: `run --fresh` (A), `deslop answer [run options]` (B), `run --re-review` and `init --machine`
(C).

## Cost

| Run | Agent calls |
| --- | --- |
| full review | 1 (as today) |
| reused review | 0 |
| second review on | +1 |
| each red check fixed | +1 (bounded by `checkFixAttempts`) |
| try on | +1 (as today) |
| `deslop answer` | 1, or 0 when every answer is "keep it" or "apply" |

The PR body suggestion and the questions ride in the review call.

## The three PRs

Each PR updates `docs/spec.md` and the README for the behavior it changes, passes `npm run lint`,
`npm run typecheck` and `npm test`, and carries its dogfood results in the PR body. Each is stacked
on the previous one.

- **A, what deslop reads, reuses and costs** (`poseidon/deslop-rework-from-no-mistakes-talk`, base
  `main`): items 6, 1, 5 and `run --fresh`. No change to what deslop edits, so it can land and be
  measured alone. Tests: a rename-only branch past 1000 files gives a short prompt; an oversized file
  diff is omitted; a merge of main reuses the review with 0 agent calls and a `carriedFrom` note; a
  conflict-resolving merge and a note written with `--base HEAD~1` do not reuse; `--fresh` reviews;
  cost totals from a Claude envelope and from Codex events with a prices table.
- **B, fix-or-ask end to end** (`poseidon/deslop-rework-b-questions`, base A): item 7, item 2
  (D1-D9), item 3, the machine-state key, `deslop status` exit 2, and the agent-facing text for exit 2
  and the answer loop. Tests: an edit in an untouched file is reverted and becomes a question with a
  patch; an import line outside the PR's lines in a touched file is kept and listed; a pure addition
  to an untouched test file is kept; questions parse and survive a rewrite; exit 2 with an open
  question; `keep it` needs no agent call; `answer` refuses after a hand commit; a blocker turns the
  status red.
- **C, setup and PR body** (`poseidon/deslop-rework-c-setup`, base B): template text and the try
  line, interactive init with flags and `--machine`, optional checks, machine-local config, the setup
  part of `docs/agents.md`, `deslop help`, item 8, item 9.

## Dogfooding

For each PR: run the new deslop on its own branch (`node src/cli.ts run --base <parent>`), then on
one or two real open PRs from `~/projects/othrys` or `~/projects/off-finance` in a scratch clone.
Stacked runs pass `--base` explicitly, since a signed-out `gh` cannot see the PR's base. The scratch
clone must not write to GitHub:

- `--local`, and `git remote set-url --push origin no-push` in the clone, so no fix commit is pushed.
- `GH_CONFIG_DIR` pointed at an empty folder and `GH_TOKEN` unset, so `gh` is signed out: the red-run
  status (`invalidate` posts a failure status under `--local` too, whenever the red head is already
  pushed, which a checked-out PR head is) and `prBody: apply` cannot reach GitHub. The PR body is
  fetched beforehand with my own `gh` and passed with `--intent`.
- Runs go in named tmux sessions and start only when the 1-minute load is under 20.

## Review answers

From Fable's review, taken as recommended:

1. Per file or per hunk: neither as first posed. A touched file keeps its edits when one hunk is
   inside; untouched files are hard-blocked (item 7).
2. New test files matching `testFile` and pure additions to test files are inside.
3. `answer` and carried notes are reuse sources, guarded by `answer` requiring the reuse test first.
4. Questions stay in a line format in the findings file, with a forgiving parser.

Nice-to-haves taken: 16 (questions.md written on red runs, deduped, reset on a reused branch name),
17 (patches beside questions.md, `--3way`), 18 (outside-fix message, diff for fresh fix calls on
reuse), 19 (path lists keep `--no-renames`, one `-U0` parse), 20 (no ranges in the review prompt),
21 (`reReview` built last), 22 (PR body in the findings file, re-read before apply, `pr` intent only),
23 (one try line), 24 (`deslop help` prints the guide), 25 (`--base` for stacked dogfood).

Skipped: 15 (a separate "reviewed" note so red runs keep their review). It needs a second notes ref
and changes what decision 1 calls "the last green run". Worth doing if red reruns show up as a cost
in daily use.
