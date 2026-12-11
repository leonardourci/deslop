# Contributing

Read [the behavior contract](docs/spec.md), [testing rules](docs/testing.md) and [review guidance](.agents/skills/review/SKILL.md). Run `npm run lint`, `npm run typecheck` and `npm test`. User-visible changes include a changeset; do not bump package.json yourself.

## Add a mop

Create one folder under `mops/<name>/` that owns its `index.ts`, custom rules, non-ESLint checks and README. Keep helpers inside the owning mop unless another mop actually needs them. Register the mop in `mops/index.ts` and its name in the settings validator.

Export `detect(context): boolean` and `flatConfig(options): Linter.Config[]`, matching [the shared interfaces](mops/types.ts). Detection uses package dependencies, not directory names. The base mop always detects; a stack mop must activate only for its installed stack. Keep the detection function free of writes and network requests. Config entries must scope stack rules to the relevant package/files, keep project paths and component names in facts, and honor auto/on/off selection. Invalid settings must fail before linting.

Add behavior specs and valid/invalid `.txt` fixtures under `tests/specs/mops/<name>/`. Cover detection, a valid use, a rejected use, any automatic fix and the public installed-package surface. Test actual ESLint diagnostics or check outcomes. The mop README lists every rule family, the AI-slop pattern it catches, and a bad/good example. Document unavoidable static-analysis limits.

Expose non-ESLint checks through the mop's own check module and the shared runner when that check integration is added. Do not install background services or copy checks into consuming repositories. A new mop must not change unrelated project facts or weaken existing specs.
