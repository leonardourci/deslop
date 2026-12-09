---
name: audit-tests
description: Check changed behavior coverage and test quality without adding duplicate, trivial or implementation-shaped tests.
---

# Audit tests

Map the key behaviors in the diff to the tests that protect them. Check both whether existing tests
are sound and whether an important changed behavior is missing coverage. Follow meaningful new
branches, failure paths and boundaries that a user or caller depends on.

Flag a missing test only for a concrete behavior whose breakage would matter. Add no test when the
type checker already guarantees the property, or for wiring, configuration or framework behavior.
Do not chase coverage numbers, test trivial code or add assertions just because a line changed.
Reading the code and tests is enough to assess the gap; never demand receipts or evidence the tool
cannot produce.

Never write a test that does not exercise real behavior.

Prefer removing unnecessary tests and folding overlapping ones to adding more, but never delete or
weaken a test yourself: propose it as a question, with the behavior it guards and why it is not
needed. Fold new coverage
into the existing related test before adding a test or file: a new login field goes in the existing
login-flow test. Add focused coverage only for a real contract, failure path or boundary that is
otherwise unprotected.

Tests are the behavior specs of the repository. Each feature has one folder of specs, even with one
file, split by sub-behavior and never by bug. A spec says how the feature should work, end to end,
through its real surface, and checks outcomes, never timing or internals, so a failing spec means a
real regression. A fix edits or adds the case in its feature's spec: never create a test file named
after a bug or a catch-all such as `regressions`. Helpers are named by what they do, live in the
helper folders given in the test layout below and define no tests. Delete nothing by this rule alone:
it covers the test files this change adds or edits, and older tests elsewhere stay until someone works
on them.

Assert behavior through the public surface. Tests should survive renaming constants, functions and
files, or any refactor that preserves behavior. A test that greps or reads source text to assert
behavior proves nothing about behavior; run the code instead.

Take expected values from an independent oracle: the spec, a worked example or a known-good fixture.
Never compute them by calling the code under test or by copying its current output.

A regression test must fail before the fix. Say whether that was checked by reading the code (in a
review) or by running the test against the old code (in a try), and never claim a run that did not
happen.
Remove duplicate, cosmetic and snapshot-only assertions that merely repeat the implementation. Do not
pin private helper calls, incidental ordering or call counts unless that is the contract. Keep tests
isolated from real accounts, user homes, shared services and unrelated work.

For a flaky test, find the behavior it guards, then rewrite it deterministically, or propose deleting
it when it is unnecessary. Never use retries, sleeps or longer timeouts to make it pass.
