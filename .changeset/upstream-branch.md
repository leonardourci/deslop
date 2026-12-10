---
"deslop": patch
---

A branch whose local name differs from its upstream on origin no longer ends `CI_REQUIRED` on every run, `CI_REQUIRED` now names the ref it looked for, and a run that ends red only on CI keeps its review, so the rerun only rechecks.
