---
"deslop": minor
---

Codex reviews now open the files around a change. Until now Codex saw only the diff, because its shell was off and it has no other way to read files. Both reviewers are asked to open the places that use what changed.

Reviews and the try step are closed to everything outside the repository. No reviewer has connectors such as Slack or GitHub, and none can read ignored files such as `.env`, or the rest of your home folder. In the try step, commands no longer see variables named like a token, secret or key; an app that needs one starts with stand-in values from `tryNotes`.

A review counts only when the reviewer says in its findings that it is complete, and which files it opened or why the diff was enough. A reviewer that stops early goes on once in the same session. Otherwise deslop asks the second reviewer once and then stops with `REVIEW_INCOMPLETE`. The summary, `deslop status` and the GitHub status name the reviewer. Reviews from older versions do not say this, so each open branch is reviewed again on its next run, and `deslop status` shows older proof as stale.

When a reviewer has no quota left or cannot run, deslop goes on with the other installed one by itself and says so.

Questions a reviewer writes without brackets are no longer lost, and reviewers are told to write plain text, because findings written as JSON lost their questions.
