---
"deslop": patch
---

A run now gets three check-fix attempts by default (`checkFixAttempts`, was 1), so a fix that breaks lint itself is repaired in the same run and the head deslop leaves is the one that passed.
