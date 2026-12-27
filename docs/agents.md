# deslop for agents

Run deslop on committed, clean work on a branch: `deslop`. It reviews the branch diff, fixes what is settled inside the files the branch changed, asks about the rest, runs the repository's commands and CI, and writes proof on the final commit. Use `deslop run --detach` for long runs, then `deslop status` to follow and `deslop stop` to end one.

## Exit codes

- `0`: green, no open questions. Proof is on HEAD.
- `2`: green, with open questions. Proof is on HEAD; the GitHub `deslop` status stays red while a blocker question is open.
- `1`: red, an error, or stopped. No proof. `REVIEW_INCOMPLETE` means neither reviewer finished its review: read the reasons it prints, fix what stopped them and run deslop again. `CI_PENDING` means nothing failed: the review is complete and CI has not finished. Run `deslop` again when it has; that reuses the review and makes no agent call.

`deslop status` uses the same codes for the current commit: `0` current proof, `2` current proof with open questions, `1` missing or stale proof. A detached run returns at once, so read its result with `deslop status` or from `questions` in its run file.

## Questions

deslop asks instead of editing when a fix means choosing between designs or behaviors, changes a file the branch does not touch, adds a new non-test file, or deletes or weakens a test. Edits it makes outside those lines anyway are reverted and saved as a patch, and become questions too. Each question is tagged `blocker` (merging as is would be wrong) or `later`.

The questions live in one file per branch, printed in the summary as `questions: ... -> <path>/questions.md`. The owner answers them:

- You never answer a question for the owner, and never write "keep it" on a blocker. Report the questions and the file path to the owner and wait.
- After the owner writes answers under `Answer:`, run `deslop answer`. It applies only the answered questions ("keep it" is recorded with no change, "apply" applies a saved patch, anything else goes to one agent call), then runs the commands and CI and writes proof.
- `deslop answer` works right after a green run, or right after a red run on the same head, where it writes proof only if the checks then pass. It refuses after commits made since the last review; run `deslop` first. If the batch fails partway, deslop rolls it back and the questions stay open, so you can rerun it.
- A later full review sees every question and answer and never asks the same thing again.

## Tests

Write tests as behavior specs under `tests/specs/<feature>/`, with helpers in `tests/helpers/` that define no tests, unless the config's `testLayout` moves them. The `deslop test layout` check fails on a test the branch adds or edits outside a spec folder; move its cases into the feature's spec.

## Reuse and cost

If the branch diff is unchanged since a passed run (for example after merging main), deslop reuses that review: no agent call, but commands and CI run again on the new head. Pass `--fresh` to review again, for example after the intent or a skill changed. The summary ends with the run's cost: tokens and dollars per agent call.

## Files

- `.deslop/runs/<id>/run.json`: the live run file (deslop's version, branch, head, status, step, record path, cost, questions).
- The review record path is in the summary under `details:`. Run `deslop shape` before reading a large one.
- `git notes --ref=deslop show HEAD`: the proof note.

## Setup

Set a repository up without prompts: `deslop init --command lint="npm run lint" --command tests="npm test"`. Add `--check "CI name"` for each CI check to wait for; without one, proof stays a local git note. Add `--machine` to keep the config on this machine instead of committing `deslop.config.json`, and `--no-pr-template` to skip the template. A missing or bad flag errors with the fix.

## PR body

When the PR body is the intent, the run may suggest a new body (`pr body: suggested` in the summary, `prBody.suggested` in the record). Apply it yourself with `gh pr edit --body-file`, unless the repository sets `"prBody": "apply"`. Keep human sections short; the folded deslop section is for agents.

Pass `--re-review` for a risky change to get a second review after the first one's fixes.
