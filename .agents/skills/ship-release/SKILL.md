---
name: ship-release
description: Prepare a deslop release at the owner's request. Apply the pending changesets, open the release PR with its notes, and verify publication.
---

# Ship a release

Release only when the owner says "release". Read [release.yml](../../../.github/workflows/release.yml) before acting.

## Prepare

1. Fetch `origin/main` and tags. Read the pending changesets on `origin/main` (`.changeset/*.md`). If all are empty or there are none, there is nothing to release: say so.
2. Review every PR merged since the last release tag with `gh-axi`. Read the diff when the user impact is unclear.
3. Check that the bumps fit: minor for features and breaking changes (deslop is below 1.0), patch otherwise. Fix a wrong one through its own PR before going on only when it would change the version number or leave a user-visible change out of the pending changesets. When another pending changeset already gives the same version and the notes come out the same, skip that PR and name the changeset in the final report.
4. Create `release/next` from `origin/main`, run `npm ci --ignore-scripts` and `npm run version-packages`, and read the new version from `package.json`. Rename the branch to `release/<version>` and confirm `v<version>` does not exist.
5. Commit the version bump and removed changesets as `release: <version>` and push the branch.

## Write the release notes

Open a PR titled `release: <version>` from `release/<version>` into `main` with `gh pr create`, using only the notes as its body. GitHub releases are the changelog; do not add `CHANGELOG.md`.

- Start with a bold first line in the form `**deslop X.Y.Z: <main change>**`. The workflow refuses to publish without it.
- Use short bullets for what changes for someone using deslop, not what changed in the code. Start each with a brief bold phrase.
- End each bullet with its PR numbers in parentheses, such as `(#18, #21)`.
- Credit contributors other than the owner and bots after the numbers, such as `(#21, thanks @their-login)`. Take the login from the PR author.
- Check the notes against the full PR list and omit internal-only changes such as renames, docs, refactors, CI and tests.
- Add an `Upgrade notes` section only when users must do something to upgrade. Say exactly what to run.

For example:

```markdown
**deslop X.Y.Z: questions you answer in one file**

- **Answer once.** deslop asks about design choices in one file per branch and applies your answers. (#14, #15)
- **Cheaper reruns.** Merging main no longer pays for a second review. (#16)
```

## Publish and check

1. Leave the PR for the owner to merge with a normal merge commit, unless the owner explicitly authorizes you to merge it. The merge authorizes publication.
2. If `main` moves before the merge, rebuild the release branch from the new `origin/main`, repeat the steps above and update the PR, so no change ships without its note.
3. Watch the `Release` workflow for the merge commit. Verify that `v<version>` points to it and that GitHub marks the release as latest, with `deslop.tgz` attached and the notes as its body.
4. If the run stopped on missing notes, put them in the merged PR's body and rerun the failed job. If the tag exists and the GitHub release is missing, get explicit approval before publishing from the existing tag. Never move the tag.
5. Report the version and link the PR, workflow run, tag and release. Include anything the owner still needs to do.
