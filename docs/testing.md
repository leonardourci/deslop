# Tests are the behavior specs

A spec says how a feature should work. When one fails, something users depend on broke.

## Layout

```text
tests/
├── specs/<feature>/*.test.ts   one folder per feature, even with one file
└── helpers/*.ts                shared setup, named by what it does
```

- A spec drives the real surface end to end and checks outcomes. For deslop that is the CLI on a
  scratch git repository with a fake agent: commits, files, proof markers, exit codes and GitHub
  statuses. It never asserts timing or internals.
- Split a feature into several files by sub-behavior, never by bug.
- A fix edits or adds the case in its feature's spec. No test files named after bugs, and no
  catch-all `regressions` file.
- Helpers never end in `.test.ts`, define no tests and have none of their own: the specs exercise them.
- No test that does not exercise real behavior, and none that only repeats another.
- Keep each file under 1,000 lines.

## What deslop enforces

On every run, deslop checks the test files the pull request adds or edits and records the
`deslop test layout` check. It fails when:

- a test file sits outside a feature spec folder
- a helper defines tests or is named like a test

A helper's contents are read for JavaScript and TypeScript `test`, `it` and `describe` calls, Python
`def test_` and Go `func Test`. A helper in another language is judged by its name only.

Test files are recognized by name: `*.test.*` and `*.spec.*` in JavaScript and TypeScript,
`__tests__/`, `test_*.py`, `*_test.py`, `*_test.go`, `*_test.rb`, `*_test.exs` and `*_spec.rb`.
Older tests elsewhere stay until someone edits them, and a rename with no other change is not an
edit.

## Other layouts

The default mode is `"testLayout": "specs"`. Set `"testLayout": "colocated"` to permit tests beside feature code. Helpers under `tests/helpers/` must still contain no test definitions in either mode.

A monorepo or another language can keep using the custom glob object. Each list replaces its default:

```json
{
  "testLayout": {
    "specs": ["apps/*/tests/specs/*/**"],
    "helpers": ["apps/*/tests/helpers/**"]
  }
}
```

The defaults are `["tests/specs/*/**"]` and `["tests/helpers/**"]`. Globs are matched against paths from the repository root.

Mop behavior specs live under `tests/specs/mops/<name>/`. Valid and invalid lint inputs use `.txt` fixtures so the repository's own lint/test discovery does not execute them. A spec runs those inputs through ESLint and asserts diagnostics, safe fixes or execution outcomes. It must prove the user-visible rule rather than compare configuration objects.
