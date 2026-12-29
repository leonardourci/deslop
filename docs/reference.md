# Reference

[Back to the README](../README.md).

Deslop reviews committed work, fixes it, runs its checks and marks the final commit. It works before a pull request or push exists. A fresh agent sees the branch diff without check results and edits files; deslop owns every commit, push, check and marker.

Requires Node 22.18+, npm, Git and a signed-in Codex, Claude or configured custom agent. GitHub checks/statuses also need the signed-in `gh` CLI. Install the latest GitHub release:

```sh
curl -fsSL https://raw.githubusercontent.com/leonardourci/deslop/main/docs/install.sh | sh
deslop init   # asks; agents pass --command tests="npm test" [--check "Tests"]
# Commit your config and work, then:
deslop
```

Apache-2.0 licensed.

## Pinned or always latest

A release publishes `deslop.tgz` under a `vX.Y.Z` tag when the owner merges a release PR. That PR bumps `package.json` to the version the pending [changesets](https://github.com/changesets/changesets) call for, and its description becomes the [release notes](https://github.com/leonardourci/deslop/releases), which are the changelog. Merging anything else publishes nothing.
The packed package uses that version, so `deslop --version` matches the release. Releases queue in one workflow concurrency group, without canceling older pushes.
Published assets and tags are never replaced by the workflow. Legacy `v0.1.0-<full commit SHA>` releases remain installable. Pick a tag from [Releases](https://github.com/leonardourci/deslop/releases) to pin an install.

- Global latest: rerun the installer above to update. It resolves the latest tag through the public GitHub API, downloads that tag's tarball to a temporary folder, installs the local tarball and removes the download. It needs no `gh` login and works on npm 11 and 12 without enabling remote or git dependencies.
- Global pinned: `curl -fsSL https://raw.githubusercontent.com/leonardourci/deslop/main/docs/install.sh | sh -s -- v0.1.1`.
- Pinned dev dependency: `npm install --save-dev --allow-remote=root 'https://github.com/leonardourci/deslop/releases/download/v0.1.1/deslop.tgz'`, then run `npx deslop`. With pnpm: `pnpm add --save-dev 'https://github.com/leonardourci/deslop/releases/download/v0.1.1/deslop.tgz'`, then run `pnpm exec deslop`.
- Direct global pinned install: `npm install -g --allow-remote=root 'https://github.com/leonardourci/deslop/releases/download/v0.1.1/deslop.tgz'`.

To always use the latest release, run the installer before each use, then run `deslop`. The installer avoids GitHub's latest-download redirect, which can serve an older release after publication. A pinned URL and the repository's lockfile keep a dev dependency on that release until you change it.

npm 12 blocks remote tarball URLs by default, so direct npm URL commands need `--allow-remote=root` (also accepted by npm 11). pnpm needs no such flag. The installed package uses jiti and needs no install script or build step.

GitHub source installs remain an alternative. Use `npm install -g github:leonardourci/deslop`, `npm install --save-dev 'github:leonardourci/deslop#<commit>'`, or `npx github:leonardourci/deslop`. npm 12 blocks these by default with `EALLOWGIT` and requires `--allow-git=root`.

Do not use `npm update -g deslop`: it replaces this install with the unrelated `deslop` package on the npm registry.

## Commands

- `deslop run` (or bare `deslop`): review and fixes, checks, bounded check fixes, then proof. When a commit on the branch already has a passed note for the same branch diff (a merge of main that changed nothing in the PR's own diff, or a rerun on the same head), the run reuses that review: no agent call and no try, but local commands and CI run again on the new head. After a CI-only failure, a rerun of the same diff reuses the review, reruns checks and runs the try step if it was still pending. `--fresh` always reviews. Dirty work stops with `commit or stash your changes first`. `--intent file` supplies what was asked. `--detach` starts the run in its own process session, so it outlives the shell or agent that started it, prints the run id and its run file, and returns once the run holds the checkout. A run that cannot start (dirty checkout, another run in progress) fails right there instead.
- `deslop answer`: apply the owner's answers in the branch's `questions.md` (see [Questions](#questions)), then run the checks and write proof. It works on a head that passed, or on the exact head of a red run whose checks ran (it then verifies before writing proof). It refuses after commits nobody reviewed, and a batch that fails partway is rolled back with its questions left open.
- `deslop help`: the usage plus the [agent guide](agents.md): exit codes, questions and who answers them, reuse and files.
- `deslop clean <path>...`: review and fix every tracked file under the given paths in full instead of the branch diff, then run the same checks, commits and proof as `run`. Clean always reviews and is refused on the default branch. The prompt lists the file paths and the agent reads each file itself, so file size does not limit the prompt. One PR per folder keeps reviews small, but nothing enforces it.
- `deslop init`: on a terminal it asks for the commands to run, the CI checks to wait for (blank means local only), whether the config is shared or kept on this machine, and whether to add the PR template. Agents pass the same answers as flags: `--command name="shell command"` (repeatable), optional `--check "CI name"` (repeatable), `--machine` and `--no-pr-template`; a missing or bad flag errors with the fix. Without checks, proof is a local git note with no GitHub status or CI wait. A shared config is the committed `deslop.config.json`; `--machine` writes `~/.deslop/repos/<repo>/config.json` instead and leaves the repository untouched unless `--lint` is explicitly passed. `--config file` imports an existing config. The PR template is short for humans (What and why, How to try it, Evidence, Where to focus) with a folded "deslop (for agents)" section for the intent, intentional slop and the block deslop fills; existing templates keep their content and receive only missing sections. No workflow or skill is installed.
- `deslop status`: print the checkout's current or last run (status, step, id and run file), then read the current commit's git note. `--publish` publishes its GitHub commit status if that final commit is pushed.
- `deslop carry --pr <number>`: for CI. When an earlier head of that pull request has a successful `deslop` status that names a complete review and the same branch-diff patch-id (from the merge base with the base branch, with `reuseIgnoresNames` applied) as the current head, and the selected CI checks on the current head passed, it posts `deslop` success on the current head, naming the reviewed commit. Otherwise it prints why and posts nothing. It runs no review and no local commands, needs a GitHub token allowed to write commit statuses and enough history to find merge bases, and so works only for branches in the repository itself, not forks.
- `deslop stop`: stop the checkout's current run and wait for it to end. Its commands and agent are terminated, the checkout is released, its status becomes `stopped` and no proof is written. Edits the agent had not committed stay in the checkout and are listed in the record's `left`.
- `deslop skill copy <name>`: copy a shipped skill to `.agents/skills/<name>/SKILL.md` so the repo can tweak it. It refuses when that file or the matching `.claude/skills/<name>/SKILL.md` already exists.
- `deslop upgrade [--check]`: install the latest release and run migrations, or use `--check` to compare versions. See [Upgrading](#upgrading).
- `deslop shape`: print a small example of the run record and identify fields that may be long.

The reviewer prompt opens with the intent: the `--intent` file, otherwise the open PR's description fetched through `gh`, capped at 32 KiB. With neither, the prompt says no intent was supplied, so every code smell counts as unasked. The run record's `intent.source` is `file`, `pr` or `none`.

Immediately after intent, the prompt lists every comment line added in the reviewed diff as `file:line: text`. For `clean`, it lists every comment in the reviewed files. JS/TS comments come from TypeScript's tokenizer through its syntax tree, so strings, regular expressions and JSX text do not count. Other supported extensions use a simple per-extension rule: a line that starts with a comment marker counts, and so do the following lines of a block comment it opens. That fallback does not recognize comments after code and is not a full parser. The reviewer resolves each entry under the selected skills; collection is deterministic and the agent makes the decision.

The base is `--base`, the open PR's base, origin's default branch, or local main/master, in that order. Default-branch runs are refused. Local unpushed branches run commands without a PR. If the starting commit is pushed and selected kinds need CI, deslop pushes only its own fixes to the same branch and waits for those exact-head checks. That branch is your branch's upstream on origin, so the local name may differ from the PR's head branch; with no upstream, or one naming the default branch, it is the local name. `--local` forces local commands and keeps fixes local; kinds marked `ciRequired` still require CI on the final commit. The CI wait uses ciTimeoutMinutes, which defaults to 60 awake minutes. Checks that are queued, running, cancelled, stale or missing have not failed: when the wait ends, or 3 minutes after nothing runs on the commit any more, the run ends with `CI_PENDING` and keeps its review for the next one. Skipped, neutral and approval-required checks end red without an agent fix call. CI polling retries transient API errors; an unreachable GitHub ends red with a `--local` hint. Deslop never merges or pushes to the default branch.

Only failing, errored or timed-out checks resume the same Codex or Claude session by id, with short failure excerpts. Deslop commits its fixes and reruns checks up to `checkFixAttempts` times (default 3, 0 returns failures immediately). A custom provider without resume support receives a fresh call with a note of earlier changes. Neither AGENTS.md nor CLAUDE.md loads implicitly; set an `instructions` entry to AGENTS.md to use it. Agents can read and edit files, with git writes denied. Codex also has a shell in a sandbox, and in the try turn (below) either reviewer may run the app. Unexpected git-state changes stop the run. Agent edits use `deslop: fix review findings`, `deslop: fix failing checks` or `deslop: fix try findings`, as the configured user, with no attribution footer. Check commands use their own command-named commits.

## Trying the change

Once the checks pass, deslop can also have the agent try the change to find bugs the checks missed. It is off by default. A kind's `try` is `none`, `code` or `ui`:

- `code`: the agent exercises the changed logic directly. It calls the function, runs the CLI or hits the API with real cases.
- `ui`: the same, plus it starts the app and drives the changed screens in a headless browser of its choosing, then stops what it started.

The agent starts the app with the repository's commands. Use `tryNotes` to tell it how, for example `"tryNotes": "pnpm web:dev serves port 5173"`. If the app needs generated files that Git ignores, name them, for example `"tryPaths": ["apps/web/public/blog-images"]`; other ignored files stay closed to the try, except installed dependencies and build output.

On macOS, the Codex sandbox blocks the Mach port registration that Chromium, Firefox and WebKit need at startup. Set `tryBrowser` to launch a headless browser outside the sandbox for every `ui` turn, regardless of reviewer.

```json
{
  "tryBrowser": "chrome-headless-shell --remote-debugging-port=$DESLOP_BROWSER_PORT --user-data-dir=\"$DESLOP_TRY_DIR/profile\" --use-mock-keychain --password-store=basic"
}
```

Keep the command in the foreground and serve the Chrome DevTools Protocol on `127.0.0.1:$DESLOP_BROWSER_PORT`. Use a fresh profile under `DESLOP_TRY_DIR` to keep your usual browser session separate. Add `--use-mock-keychain --password-store=basic` so Chromium does not ask for your macOS Keychain password on every run. The agent can use the browser to access files and network resources available to the browser outside the sandbox. Deslop gives the agent the endpoint in `DESLOP_BROWSER_URL` and stops the browser after the turn.

Keep the browser headless. A headed Chrome hands `mailto:`, `tel:` and other non-web links to the operating system, so a click on one opens Mail or another desktop app on your machine. Headless Chrome does not. The `ui` try prompt also tells the agent never to click, open or navigate to a link whose scheme is not `http` or `https`, and to read its `href` instead.

With several kinds selected, the highest mode applies. The first `Try: none`, `Try: code` or `Try: ui` line outside HTML comments overrides that default, wherever it appears in the PR body. Use "How to try it" for steps and inputs. An invalid `Try:` value in that section stops the run with a usage error.

Before the review, deslop has the reviewer run one small program in the try step's sandbox. When the sandbox or the computer would stop the try, the run ends right there with `TRY_BLOCKED` instead of after the checks; set `Try: none` in the PR text and start again.

The try turn runs once and resumes the same session after the checks first pass. Commands are allowed, but git and gh are denied and git cannot reach any remote. Scratch files stay in a temporary folder outside the repository, which custom providers get in `DESLOP_TRY_DIR`. The agent fixes bugs by editing existing files; edits are committed as `deslop: fix try findings` and the checks rerun, using the same `checkFixAttempts` budget. A try turn that leaves new files in the repository ends red. What the agent tried and found goes into the review file's findings, and the record's `try` field notes the mode and how many seconds the turn took. A failure it cannot fix ends the run red with a failed `try` check, as a check that still fails after fixes would. Otherwise the checks alone decide the verdict.

## Configuration

```json
{
  "commands": { "tests": "npm test", "lint": "npm run lint" },
  "kinds": [
    {
      "name": "docs",
      "match": ["docs/**", "**/*.md"],
      "commands": [],
      "checks": [],
      "instructions": ["kill-ai-slop"]
    },
    {
      "name": "code",
      "match": ["**"],
      "commands": ["lint", "tests"],
      "checks": ["Tests"]
    }
  ],
  "checkFixAttempts": 3,
  "publishLocal": false,
  "agentTimeoutMinutes": 45,
  "reviewerModels": {
    "codex": { "model": "<gpt-model>", "effort": "high" },
    "claude": { "model": "<claude-model>", "effort": "high" }
  }
}
```

`publishLocal` defaults to `false`. A kind may set `ciRequired: true` to require all of its named checks in CI, including under `--local` and when local publication is enabled. That kind needs at least one check. Kinds that require CI run local commands first, including on pushed runs; failures resume the agent with trimmed details before any required-CI wait. Required CI starts only after every local command passes; if their final commit is not pushed, deslop ends red with a push-and-rerun hint and posts nothing to GitHub. `--local` never pushes.

Each changed path uses its first matching kind; the run unions commands, checks and instructions. Renames count both paths. Unmatched paths, missing instruction files and unknown commands stop the run. The shipped skills are `review-code`, `kill-ai-slop` and `audit-tests`. Code gets correctness and cleanup review; names, project conventions and data model design are checked where the diff touches them. Cleanup deletes code comments, including exported-function doc comments, except license headers and type annotations read by a type checker. When a comment carried meaning, cleanup puts it into a function, constant or variable name, or extracts a well-named step. A reason that no name can carry belongs in the PR description. The intent's Intentional slop section protects listed comments, workarounds and one-off values, unless a low-hanging clean alternative removes them; the reviewer applies that alternative and reports it in findings. Unlisted comments follow the default deletion rule, and unlisted code-smell workarounds are fixed or removed. Product behavior choices are not workarounds. Test diffs or a repository with tests also get the test audit. Docs/prose get writing cleanup. Kinds can select an explicit instruction list. A tracked repo file at `.agents/skills/<name>/SKILL.md` (or `.claude/skills/<name>/SKILL.md`) with a shipped skill's name replaces that skill with no config; `.agents` wins when both exist. `deslop skill copy <name>` starts one from the shipped text. Each skill can also be replaced with a repo file or disabled with `false` in the root `instructions` map. A project that keeps exported-function doc comments can keep its own copy of the cleanup rule. On your machine, a file at `~/.deslop/repos/<repo>/skills/<name>/SKILL.md` replaces that skill for that repo only. `DESLOP_INSTRUCTIONS` entries win over local per-repo skills, which win over the `instructions` map, which wins over same-name repo skills, which win over shipped defaults.

Machine preferences live in `~/.deslop/settings.json`: `reviewer`, `reviewerModels`, `agentTimeoutMinutes` and `prices`. `reviewer` is one provider or an ordered fallback list; otherwise deslop detects the calling agent, including hosted Codex. With one reviewer, the other of Claude and Codex is the second when it is installed. The second takes over at once when the first cannot run, has no quota left or does not complete its review. A named reviewer that is not installed stops the run at the start. `--reviewer` overrides it. Model/effort precedence is CLI (`--reviewer-model`, `--reviewer-effort`), machine `reviewerModels`, repo `reviewerModels`, provider default. CLI overrides apply to the primary provider; fallback providers use their own settings.

Custom providers use `reviewers.<name>.command` as an argv array and receive the prompt on stdin. Like Codex and Claude, they write their findings as plain text into the run's review file, whose path is in the prompt and in `DESLOP_FINDINGS_FILE`. An optional `resume` argv array substitutes `{sessionId}`; to support it, the command prints `{ "sessionId": "..." }` as its last stdout line. Other output is ignored. A review must end the file with `Review complete: yes, opened: <files>`, `Review complete: yes, the diff was enough: <why>` or `Review complete: no, <reason>`; without one of the first two, deslop asks one other reviewer and then stops with `REVIEW_INCOMPLETE`. Custom commands must restrict themselves to file editing; deslop refuses unexpected git-state changes.

Deslop runs a fallback ESLint pass on changed JS/TS files when the selected commands and active CI do not already name lint. An optional CI lint check does not suppress the fallback under `--local`. It uses the repository's ESLint config when present, otherwise the opinionated base mop. Set `fallbackLint: false` to disable that fallback; it leaves the repository's normal lint command active.

Install deslop as a pinned local dependency and spread its public config in `eslint.config.mjs`:

```js
import deslop from 'deslop/eslint'

export default [...deslop]
```

The base mop catches unsafe TypeScript escapes, unused names, nested control flow, magic numbers, forwarding barrels, non-ASCII declaration names, unnecessary comments, raw application console calls and files over 1,000 lines. It also fixes the shared line-break and whitespace rules. See [the rule examples](../mops/base/README.md). `deslop init` now offers this wiring for Node projects. Shared setup defaults to yes, including non-interactive runs; pass `--no-lint` to decline or `--lint` to accept without a prompt. Machine setup defaults to no; `--machine --lint` explicitly allows repository changes. Projects without package.json or with ambiguous package managers skip lint setup unless explicitly requested, when the missing prerequisite is an error.

Setup preserves existing scripts and configs. Free `lint` / `lint:fix` names get the new scripts; occupied names use `lint:deslop` / `lint:deslop:fix`. If those fallback names are taken, setup refuses before writing. An existing config stays untouched, with Deslop rules in `eslint.deslop.config.mjs`; otherwise setup creates `eslint.config.mjs`. The added scripts use `deslop lint`, which runs Deslop’s pinned ESLint without replacing the project’s ESLint dependency. Deslop is pinned to the running release. The detected npm, pnpm, yarn or bun installs them with lifecycle scripts disabled and updates its lockfile, including in CI. Yarn PnP projects run lint workers through `yarn node`.

On a clean starting tree, setup fixes old code once and reports the number of changed files, leaving all edits uncommitted. Remaining unfixable lint errors do not fail setup. A dirty tree skips those fixes and gets the command to run manually. An install or config-loading failure ends setup with recovery guidance; inspect the files already written before retrying.

The generated `lintConfig` setting adds a changed-files ESLint pass with automatic fixes during review, even when another selected command or CI check already lints. Existing project commands and CI keep their original scope. The added manual lint scripts check the whole project; they are not added to the review command selection. `fallbackLint: false` disables the extra pass. This avoids failing the shipped-rule review on untouched legacy files while retaining the project's own checks.

Settings live beside the existing commands and kinds in `deslop.config.json`:

```json
{
  "mops": { "base": "auto" },
  "maxLines": 1000,
  "comments": "strict",
  "logging": "app",
  "testLayout": "specs"
}
```

`mops` accepts `auto`, `on` or `off` for each shipped mop. This release ships `base`, which detects every repository; an unknown mop is an error. Stack mops and setup wiring will be added separately. `comments` accepts `strict` or `off`; suppression directives remain forbidden in either mode. `logging` accepts `app` or `off`. `testLayout: "colocated"` permits feature-adjacent tests; the default requires `tests/specs/<feature>/`, and the existing custom spec/helper glob object remains supported.

Project facts live under `facts` in the same `deslop.config.json`. Only explicit generated/data files bypass the line limit, and tool files may print console output:

```json
{
  "facts": {
    "generated": ["src/generated/**"],
    "data": ["src/translations/**"],
    "tools": ["scripts/**", "src/cli.ts"]
  }
}
```

The public `createConfig({ root, config, facts })` factory from `deslop/eslint/factory` accepts explicit configuration instead of reading `deslop.config.json`; its optional `facts` argument overrides `config.facts`. This entry does not evaluate the default config in the process working directory. The original named export on `deslop/eslint` remains available alongside its eager default config. Malformed files, unsupported facts and invalid limits fail the lint command.

For machine-only skill changes, set `DESLOP_INSTRUCTIONS` to a JSON file outside the repo. Values are paths relative to that JSON file, or `false`; each entry overrides just that skill:

```json
{
  "kill-ai-slop": "my-cleanup/SKILL.md",
  "audit-tests": false
}
```

The test audit covers the tests a change adds or edits and the existing tests of the code it touches. It checks important changed behavior through the public surface, with assertions that survive renaming constants, functions and files, rejects tests that grep source text, takes expected values from an independent oracle rather than the code under test, wants regression tests that fail before the fix, and asks before deleting or weakening a test. Each feature keeps one spec that grows with it: a fix or a new case edits that spec instead of adding a file or a near copy (a new login field goes in the login spec). Tests must be deterministic. The skill names each cause it rejects with a bad and a good example: the real clock and dates, time standing in for a condition, waiting on a side effect instead of the recorded outcome, shared state, order, randomness, the network and other people's services, faking the app's own code, and reading internals or the newest instance. Retries, sleeps and longer timeouts never fix a flaky test, and a test that fails once and passes again is a finding: its cause, an app bug or the test, is named before it is called flaky. It skips properties guaranteed by the type checker, wiring, configuration and framework behavior. Missing coverage matters only for real user/caller behavior, such as a new branch, failure path or boundary; it does not chase coverage numbers or demand evidence the tool cannot produce.

### Test layout

Deslop treats tests as behavior specs: one folder per feature under `tests/specs/<feature>/`, with shared helpers in `tests/helpers/`. On every run it checks the test files the PR adds or edits, and the `deslop test layout` check fails on a test outside a feature spec folder or a helper that defines tests. Older tests are left alone until someone edits them. Other layouts move the folders with `testLayout`:

```json
{ "testLayout": { "specs": ["apps/*/tests/specs/*/**"], "helpers": ["apps/*/tests/helpers/**"] } }
```

See [docs/testing.md](testing.md) for the whole rule.

## PR body and second review

When the intent is an open PR's body, the review also suggests a new body when it needs one: a missing template section, a claim with no evidence line, or text the diff no longer matches. The try step can add Evidence lines marked `(deslop try)`. deslop fills the folded deslop block with checks, open questions, cost, the run id and head, and stores the suggestion as `prBody.suggested` in the record. `"prBody": "apply"` replaces the PR body after a green run unless the author changed it meanwhile; `"off"` turns this off. It costs no extra agent call.

`"reReview": true`, or `deslop run --re-review` for one risky change, adds a fresh second review after a review that committed fixes. It costs one more agent call and is off by default.

## Output and proof

Each run has a run file at `.deslop/runs/<id>/run.json`, written when the run takes the checkout and replaced atomically as it moves: `id`, `version` (deslop's own), `branch`, `head` (the commit the run started on, and once it ended with a verdict the commit that verdict is about), `pid`, `status` (`running`, `passed`, `failed`, `stopped`, or `pending` when the review is complete and CI has not finished), `step` (`starting`, `review` or `clean`, `checks`, `ci`, `try`, `check-fix <n>`, `proof`), `startedAt`, `updatedAt`, `record` (the review file below) and `error` when it ended with one. Another agent can read that one file to follow a detached run and learn its verdict. `deslop status` reports a run whose file still says `running` but whose process is gone as `died`.

Every run has one review file: `~/.deslop/repos/<repo>/reviews/<branch>/<YYYY-MM-DD>-<n>.json`, numbered from 1 per day, so past reviews stay queryable. The folder is keyed by branch and stays put when a PR opens. `<repo>` is `<owner>--<name>` from origin, or the checkout folder plus a short hash of its path without an origin. Deslop creates the file empty before the agent starts. The agent fixes every finding and writes all of them there as plain text, in any form. When the agent finishes, deslop rewrites the file as its run record: date, repo, PR or branch, mode, intent source, verdict, checks with `name`, `ok`, `log` and `failures`, commits, `left` paths after failures, workflow edits, and `findings` with the agent's text verbatim. Check-fix turns get the findings text back in the same file and add theirs to it. Empty findings mean none. Check logs and per-turn agent output stay in the git-ignored `.deslop/runs/<id>/` folder; each `checks[].log` in the record is an absolute path. Failure excerpts have at most 20 lines; full output stays in separate logs and can be large. Use `deslop shape` before reading a large run record.

A short summary lists the verdict, each check, the findings text (or a pointer to the review file when the text is longer than 20 lines), whether the review was reused, the cost, commits and the review file's path.

The record and the finished run file carry `cost`: one entry per agent call (`review`, `check-fix <n>`, `try`) with provider, model, tokens (`in` uncached input, `cached` cache reads, `out`) and dollars, plus a total. Claude reports its own dollars. Codex reports tokens only, so its dollars come from `prices` in `~/.deslop/settings.json`, in dollars per million tokens, keyed by model name or by provider for the default model: `{"prices": {"codex": {"in": 1.25, "cached": 0.13, "out": 10}}}`. Without a price the dollars are `null` and the total is marked partial. The verdict comes only from a complete review, the checks and deslop's git-state and scope guards; findings never fail a run.

Green checks add a git note under `refs/notes/deslop` to the final exact commit. The note stores the branch diff's patch-id (`git patch-id --verbatim` of the rename-aware diff from the merge base), which later runs compare to decide whether the review can be reused; a reused run's note also names the reviewed commit in `carriedFrom`. `"reuseIgnoresNames": ["changelog/next/**"]` (git glob pathspecs) takes matching paths out of that patch-id and adds their folders and contents' blob ids without their file names, so renaming such a file (a dated changelog note, for example) keeps the review, while a change to its text still reviews again. The note's `reviewedBy` names the reviewer that completed the review; a note without it is neither proof nor reused. The GitHub commit status is named `deslop`, says which reviewer completed the review and requires a pushed commit. Local runs keep their proof local by default. `status --publish` checks the selected CI on that exact commit before posting success. Set `publishLocal: true` to allow local checks alone to publish success. A new commit has no proof until it passes its own run. This is an honesty record, not a signature. Failed runs have no new marker.

See [the contract](spec.md).

A GitHub outage does not block local proof. Passed checks keep their git note if status publication fails; retry `deslop status --publish` after a push or when GitHub recovers. A rerun preserves existing proof until a red check verdict removes the note and attempts to publish failure together. When CI has not finished as the wait ends, deslop posts a pending status.

Check-fix edits to config or instruction files end red and remain available for inspection. Workflow edits are named in the summary. A fix call that changes nothing ends red without repeating the checks. Time limits count only time in which the computer is awake. Each local command has a 15-minute timeout; `"commandTimeoutMinutes": {"web:browser": 40}` raises it for one command. Local commands and fallback lint automatically use `~/.othrys/runtime/heavy-run` when installed, or the executable path in `DESLOP_CHECK_WRAPPER`. Relative wrapper paths resolve from the repository root. The wrapper receives `OTHRYS_TASK_ID` (or `deslop-<pid>`), `--`, then the command and its arguments. Queue time is unlimited and excluded from the command timeout. `DESLOP_CHECK_LIMIT_SECONDS` tells the wrapper the limit, for a wrapper that runs the check on [another computer](spec.md). Run deslop directly: only each local check holds a heavy slot, while CI and reviewer waits remain outside it. A missing or failing explicit wrapper fails the check. Reviewer agent calls (review, check-fix, clean and try) default to 45 minutes per call. Set `--agent-timeout <minutes>` for one run, or `agentTimeoutMinutes` in `~/.deslop/settings.json` or `deslop.config.json`. Precedence is CLI, machine, repo, then the default. Values must be positive numbers (fractional minutes are allowed), within Node’s maximum timer delay of 2,147,483,647 milliseconds. A timeout ends the run red; the terminal summary and review record name the call and provider, the timeout in minutes, and the settings that raise it. Additional file contents in prompts are capped per file and per run; larger files are listed by size alongside the branch diff. The branch diff detects renames without git's rename limit: a moved file with no edits is one `old -> new: renamed, content unchanged` line, and a moved file with edits shows only its changed lines. A file diff over 32 KiB, or past 256 KiB for the whole diff, becomes `path: +added -removed, diff omitted; read the file`.

## Questions

The reviewer fixes what is settled and asks about the rest. Fixes are defects with one clear correct behavior, slop, and behavior-preserving cleanups such as removing duplication; each one is a `Fixed:` line saying what changed and why. It asks instead when a fix means choosing between designs or behaviors, changes a file the branch does not touch, adds a new non-test file, or deletes or weakens a test. Each question is tagged `blocker` (merging as is would be wrong) or `later`.

Questions go to `~/.deslop/repos/<repo>/reviews/<branch>/questions.md`, one file per branch:

```md
## Q1 [blocker] open
File: src/auth.ts:40-52
Asked: 2026-12-09, run 3f2c...
Question: Logout resets all links. Keep that, or clear only the session?
Options: A) keep as is B) clear only the session
Recommendation: B, the reset drops links the user still owns.
Answer:
```

A green run with open questions exits 2 and still writes proof; the GitHub `deslop` status stays red while a blocker is open. `deslop status` exits 2 too. The owner writes under `Answer:` ("keep it", "apply" for a saved patch, or any instruction) and runs `deslop answer`, which applies only those answers and runs the checks. Later reviews see every question and answer and do not ask again.

## Editing scope

Agent edits stay inside the files the branch changes. In those files the edits stay when they touch the lines the branch changed (with 3 lines of slack); a line elsewhere in the same file, such as an import a fix needs, is kept and listed as `outside PR lines:` in the summary. Edits to files the branch does not touch, and new files that are not tests, are reverted, saved as a patch next to `questions.md` and asked as a question. New test files, and tests added to existing test files, are fixes. Repository commands such as `lint:fix` keep committing their own edits.

Tracked instruction prose such as `.agents/`, `.claude/`, `AGENTS.md` and `skills/` can be edited when it is in the reviewed diff. Other instruction files, existing untracked files and ignored paths stay outside the editing scope; git metadata and git commands remain denied. New test files are included in deslop's commit and the run record under `newFiles`. A dirty checkout is refused before the agent runs.

Codex uses a current CLI with [permission-profile support](https://developers.openai.com/codex/permissions) for its shell and its edits: it reads the repository, writes only what the review covers and has no network ([details](spec.md#reviewer-access)). Claude uses file-specific Edit rules and non-interactive permissions. Custom commands must honor the supplied file scope and keep git operations disabled.

## Local command edits

Local checks run in order on the evolving tree. After each command, deslop commits all of its nonignored edits as `deslop: <command>`; each command has its own commit. When any command changes files, deslop runs the sequence once more as the proof pass. That pass decides the verdict by exit codes and commits its own edits the same way. Commands that still edit files in the proof pass are named as unstable in the summary. Deslop never loops until files stop changing or refuses command edits. There is no configuration option for this behavior.

## Developing deslop

Run `npm ci`, `npm run lint`, `npm run typecheck` and `npm test`. `npm run lint:fix` applies safe layout fixes. Source and tests are TypeScript that Node runs directly, so they use only erasable syntax and `.ts` import paths. The installed command and the fallback lint worker start from JavaScript entries in `bin/` that load the TypeScript through jiti (see [the spec](spec.md#lint-and-type-checking)). The configured deslop commands and CI run lint, type checking and tests on Node 22.18 and 24.

Every PR adds a changeset: run `npx changeset`, pick patch or minor, and write one line saying what changes for users. For a PR users will not notice (docs, tests, CI), run `npx changeset add --empty`. The `Changeset` check fails a PR that has neither.

`node --test tests/specs/release/workflow.test.ts` versions a changeset and runs the workflow's publish script against a temporary bare Git repository. It verifies that only a version bump with written notes publishes, then installs that pin and checks `deslop --version`. GitHub and curl use local stand-ins. npm resolves package dependencies through the registry using a temporary cache.

Contributor reviews follow [the repository skill](../.agents/skills/review/SKILL.md) and the three
shipped skills. CodeRabbit is an on-demand challenger requested by Hydra; automatic reviews are off.

## Supported environment

Deslop supports macOS and Linux with github.com. Windows and GitHub Enterprise are outside the
supported environment.

## Security

Run deslop only on repositories you trust. It executes the repository's configured commands, ESLint
configuration and tooling with your user account, just like running that repository's test suite.
The editor's tool restrictions do not sandbox verification commands or edited execution policy.

## Upgrading

Runs check for a newer release in the background, silently giving up after two seconds. If the result is ready when a run ends, the summary and record's `upgradeWarning` name the new version and say `Run: deslop upgrade`. A slow or unavailable API never delays the summary.

Run `deslop upgrade --check` to print the installed and latest versions without editing files. If a newer release exists, `deslop upgrade` updates the dev dependency and lockfile with `pnpm add -D <release tgz URL>` or `npm install --save-dev --allow-remote=root <release tgz URL>`. Network failures stop the command with an error.

The `packageManager` field takes precedence and must specify npm or pnpm. Without it, upgrade refuses Yarn and Bun lockfiles, selects pnpm for `pnpm-lock.yaml` and otherwise uses npm.

The oldest supported starting version is **0.3.0**. Older versions are refused before installation. After the dependency changes, the newly installed release runs every migration in `(starting version, target version]`, sorted by version, and prints what each changed. No commit is made: review the dependency, lockfile and migration changes together. If a migration fails, correct the cause and use the retry command printed in the error; the installed dependency may already have changed.

The registry is `src/upgrade/migrations.ts` and currently has no migrations. For a release that needs one, add a small version-named script alongside it and register `{ version, run }`. `run({ root })` edits the consuming repository and returns a list of changes to print, or an empty list when already applied. Each migration must be idempotent so retrying after partial success is safe. The target release owns the complete history back to the oldest supported version; changing that support floor requires updating its refusal message and this documentation.

## Inspect and check configuration

Run `deslop config` inside a Git checkout to see the active file, inherited values and their sources. It works before setup, on the default branch and with uncommitted changes. It does not run the reviewer, commands or GitHub requests.

```sh
deslop config
deslop config --json
cat candidate.json | deslop config --check
cat preferences.json | deslop config --check --scope person --json
```

JSON inspection has `format: 1` and the installed `version`. `files` describes the project config, machine-project fallback and personal settings, including the exact text and its SHA-256. A machine-project config hidden by the repository config names it in `hiddenBy`. `state` describes the effective configuration; inspection itself exits 0 for missing or invalid files so an editor can still show `schemas`, raw text and errors. Invalid effective settings are null. Errors carry `file`, JSON-pointer `path`, message and text line/column when available. A missing file has `exists: false` and a null hash.

`effective` includes defaults and personal overrides. `sources` is keyed by JSON pointer; each entry names its scope, file path and pointer into that file when applicable. Personal preferences live in `~/.deslop/settings.json` and affect every repository. Without a personal reviewer choice, deslop reports detection from the calling agent instead of pretending that a provider was selected. It does not probe installed reviewers or choose a model on their behalf.

`schemas.project` and `schemas.person` provide titles, descriptions, groups, defaults, enums and numeric constraints. `choices` supplies current command names, skill names and static check names from `.github/workflows`. Check names can also be typed, since apps and workflow matrices can supply other names. File readers execute no discovery commands or network requests.

The check command reads a complete document from stdin, using project rules by default or personal-preference rules with `--scope person`. It returns `valid`, canonical `text` and all independent `errors`, and exits 1 on invalid input. JSON pointers escape `~` and `/`; errors include the input line and column. Valid JSON is formatted with two spaces and one final newline, preserving values without filling inherited defaults. A failed check writes nothing, and a successful check also writes nothing. Use the checked text for the repository's normal review process; changing personal settings affects all projects.

Save personal or machine-local configuration with the hash from inspection:

```sh
cat preferences.json | deslop config --write --scope person --expect HASH --json
cat local-config.json | deslop config --write --scope machine --expect none
```

`none` requires a missing file. An existing file needs its exact SHA-256 hash. A changed file returns `CHANGED` and exit 1 so it can be read again before retrying. Invalid proposals return all validation errors and write nothing. Successful saves use the check command's canonical text, a private temporary file beside the target and an atomic rename; simultaneous deslop saves coordinate on the target. Repository configuration must be changed through normal version control, not this command. Human output names the saved file or explains the refusal; JSON includes `written`, `path`, `text`, `sha256` on success, or `code`/`message` for a conflict.

`ciTimeoutMinutes` sets how long a run waits for GitHub checks, in awake minutes. It defaults to 60 and must be positive. A pending result can be retried later without repeating a reusable review.

Preview setup without writing or running anything:

```sh
deslop init --json
deslop init --json --machine --command 'tests=npm test' --check 'Tests'
```

The JSON answer has `format: 1`, the installed `version`, proposed `config`, `files` with paths/actions/exact text, `conflicts`, validation errors and warnings. Each proposed configuration value has a `because` explanation. Existing configuration is reported as a conflict instead of overwritten. The preview reads local declarations only; it does not prompt, run a reviewer, execute scripts, install packages or call the network.

Without explicit commands it considers check-oriented package scripts, the declared package manager or lockfile, Rust packages/workspaces, pytest configuration, Go modules and check targets in a Makefile. Static workflow job names become check suggestions; dynamic names require a person to supply the resolved name. Ambiguous package managers and malformed declarations produce warnings. If no commands are found, the proposal leaves them empty and asks for explicit input.

The dependency proposal names the same deslop version as the preview and its pinned GitHub release tarball, with a package-manager install command or a global install command when no manager is found. Installation must update the lockfile; the preview never fabricates it. Review the proposal before applying it. The `lint` object previews the pinned lint dependencies, install invocation and fix command (or is null when skipped). Normal `init` applies the file plan, installs lint dependencies when accepted, and fixes old code only from a clean starting tree.
