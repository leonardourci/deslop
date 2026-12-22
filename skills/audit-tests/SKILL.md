---
name: audit-tests
description: Check that changed behavior is pinned by deterministic behavior specs, without duplicate, trivial or implementation-shaped tests.
---

# Audit tests

Audit the tests this change adds or edits and the existing tests of the code it touches. Leave other tests alone.

Map each changed behavior a user or caller depends on (a new branch, failure path or boundary) to the test that pins it. Flag a gap only when breaking it would matter. No test for what the type checker guarantees, wiring, configuration, framework behavior or trivial code, and no chasing coverage numbers. Judge from the code, and never demand evidence the tool cannot produce.

## One spec per feature

Each feature has one spec, a folder split by sub-behavior, that grows with it. A change edits that spec: a new login field is a case in the login spec, never a new file, a near copy, a file named after a bug or a `regressions` catch-all. Helpers define no tests.

A spec drives the real surface and checks what a user gets, so it survives renames and refactors. Never assert on source text. Expected values come from the spec, a worked example or a known-good fixture, never from the code under test. A regression test fails before the fix; say whether you checked that by reading or by running it.

## Deterministic

Same result on every run, machine, order and load. Remove the cause; a retry, sleep or longer timeout only hides it.

- **Clock and dates.** Bad: `expect(invoice.due).toBe('2026-12-22')` after `createInvoice()`. Good: `createInvoice({ now: '2026-01-05T10:00:00Z' })`, or one shared fake clock.
- **Time standing in for a condition.** Bad: `await sleep(500)`, or `within 2s` as the assertion. Good: `await queue.drained()`, then assert.
- **Side effect instead of outcome.** Bad: poll the log for `sent`. Good: `expect(await outbox.get(id)).toMatchObject({ status: 'sent' })`.
- **Shared state.** Bad: every test writes `task-1` to one server. Good: unique keys, or a scratch home per test, never a real account or user home.
- **Order.** Bad: test B reads the card test A made. Good: B makes its own card.
- **Randomness.** Bad: a random id decides what is asserted. Good: a fixed seed or explicit ids.
- **Network and other people's services.** Bad: the real payment API. Good: a local fake at the app's boundary.
- **Faking our own code.** Bad: `vi.mock('../src/billing')`, which tests the mock. Good: the real module, faking only what the app does not own.
- **Internals or the newest instance.** Bad: a private field, or `items.at(-1)`. Good: the public surface, finding yours by the id you created.

A test that fails once and passes again is a finding. Name the cause before calling it flaky: an app bug (race, lost input) gets fixed in the app; a test cause above gets removed from the test.

## Fewer, better tests

Prefer folding overlapping tests and removing needless ones to adding more. Never delete or weaken a test yourself: ask, naming the behavior it guards. Drop duplicate and snapshot-only assertions, and don't pin private calls, call counts or incidental order unless that is the contract.
