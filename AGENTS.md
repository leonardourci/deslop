# deslop

- Every PR adds a changeset (`npx changeset`) whose line states what changes for users. For a PR users will not notice (docs, tests, CI), use `npx changeset add --empty`.
- Do not bump `package.json` or add a `CHANGELOG.md`; releases do that. When the owner says "release", follow [ship-release](.agents/skills/ship-release/SKILL.md).
- Contributor reviews follow [the review skill](.agents/skills/review/SKILL.md).
