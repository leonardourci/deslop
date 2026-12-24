---
"deslop": minor
---

A queued, cancelled, replaced or not yet created CI check no longer counts as a failure. deslop follows the newest run on the commit, and when it stops waiting it sets the GitHub status to pending ("Review complete, checks still running") and ends with `CI_PENDING`. The next run turns it green without another review.
