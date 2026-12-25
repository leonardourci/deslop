---
"deslop": minor
---

Codex reviews now open the files around a change. Until now Codex saw only the diff, because its shell was off and it has no other way to read files. Both reviewers are asked to open the places that use what changed.

Reviews have no connectors such as Slack or GitHub and cannot read ignored files such as `.env`. The try step may also read installed dependencies and build output, but no other ignored path, no secret file and no variable named like a token, secret or key; an app that needs one starts with stand-in values from `tryNotes`. Codex can use the network in the try step, and a browser started through `tryBrowser` runs outside the sandbox and can open local files.

A review counts only when the reviewer says in its findings that it is complete, and which files it opened or why the diff was enough. A reviewer that stops early goes on once in the same session. Otherwise deslop asks the second reviewer once and then stops with `REVIEW_INCOMPLETE`. The summary, `deslop status` and the GitHub status name the reviewer. Reviews from older versions do not say this, so each open branch is reviewed again on its next run, and `deslop status` shows older proof as stale.

When a reviewer has no quota left or cannot run, deslop goes on with the other installed one by itself and says so.

Questions a reviewer writes without brackets are no longer lost, and reviewers are told to write plain text, because findings written as JSON lost their questions.
