---
"deslop": patch
---

While deslop waits for CI it asks GitHub once a minute instead of every 15 seconds, and an unchanged answer no longer counts against GitHub's hourly limit. When GitHub refuses with that limit, deslop waits until the time GitHub gives and goes on instead of failing the run.
