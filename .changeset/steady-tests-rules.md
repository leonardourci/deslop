---
"deslop": patch
---

The test audit now checks that tests are deterministic, with a bad and a good example for each cause it rejects (the real clock and dates, time standing in for a condition, side effects instead of recorded outcomes, shared state, order, randomness, the network, faking the app's own code, internals or the newest instance). It covers the tests a change adds or edits plus the existing tests of the code it touches, treats a test that fails once and passes again as a finding whose cause is named before it is called flaky, and keeps one spec per feature that a change edits instead of adding a file.
