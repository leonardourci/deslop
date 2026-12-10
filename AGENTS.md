# deslop

- Run `npm run lint`, `npm run typecheck` and `npm test` before calling work done.
- Tests are behavior specs: read [docs/testing.md](docs/testing.md) before adding or changing one. A fix goes into its feature's spec under `tests/specs/<feature>/`.
- The product contract is [docs/spec.md](docs/spec.md). Change it with the behavior.
- Every PR adds a changeset (`npx changeset`) whose line states what changes for users. For a PR users will not notice (docs, tests, CI), use `npx changeset add --empty`.
- Do not bump the version in `package.json`; the release PR does that. Do not add a `CHANGELOG.md`; GitHub releases are the changelog. When the owner says "release", follow [ship-release](.agents/skills/ship-release/SKILL.md).
- Contributor reviews follow [the review skill](.agents/skills/review/SKILL.md).
