---
"deslop": minor
---

`reuseIgnoresNames` in the config lists globs whose file names the review fingerprint leaves out, so renaming such a file (a dated changelog note, for example) reuses the passed review, while a change to its text still reviews again.
