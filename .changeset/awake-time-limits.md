---
"deslop": patch
---

Time limits for commands, reviewers and the CI wait no longer run on while the computer sleeps, so a review no longer fails because the lid was closed. A check wrapper now gets the command's limit in `DESLOP_CHECK_LIMIT_SECONDS` and can hold a check to it on another computer.
