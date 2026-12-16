---
"deslop": patch
---

Deslop now allows up to three attempts to fix failing checks per run, up from one. If a fix breaks lint, Deslop can try again in the same run. Existing configs that set `checkFixAttempts` keep their limit.
