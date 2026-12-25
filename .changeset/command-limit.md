---
"deslop": minor
---

A project can give one command more than 15 minutes: `"commandTimeoutMinutes": { "web:browser": 40 }` in `deslop.config.json`. When a command runs into its limit, its log now names the limit and the setting instead of the last lines of a queue.
