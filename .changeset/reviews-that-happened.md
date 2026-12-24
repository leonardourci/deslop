---
"deslop": minor
---

Codex reviews now open the files around a change. Until now Codex saw only the diff, because its shell was off and it has no other way to read files. Its shell can read the repository and write only what the review covers; it has no network and cannot read the rest of your home folder. Codex reviews no longer have connectors such as Slack or GitHub. Claude reviews can no longer read files outside the repository.

A review counts only when the reviewer says in its findings that it is complete. Otherwise deslop asks the other reviewer once and then stops with `REVIEW_INCOMPLETE`. The summary, `deslop status` and the GitHub status name the reviewer. Reviews from older versions do not say this, so each open branch is reviewed again on its next run, and `deslop status` shows older proof as stale.

Questions a reviewer writes without brackets are no longer lost, and reviewers are told to write plain text, because findings written as JSON lost their questions.
