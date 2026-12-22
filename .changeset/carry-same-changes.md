---
"deslop": minor
---

`deslop carry --pr <number>` lets CI post the `deslop` status on a new pull request head when an earlier head with the same changes already passed, so merging main or renaming a file listed in `reuseIgnoresNames` needs no new local run.
