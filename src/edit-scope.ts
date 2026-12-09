import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { git } from './process.ts';
import { fileDiffs, headerPath } from './diff.ts';
import { testFile } from './instructions.ts';
import type { LineRange } from './diff.ts';

const SLACK_LINES = 3;
type Hunk = {
  start: number;
  removed: number;
};
export type Reverted = {
  path: string;
  reason: string;
  patch: string;
};

export async function prRegion({
  cwd,
  base,
  wholeFiles = [],
}: {
  cwd: string;
  base: string;
  wholeFiles?: string[];
}) {
  const region = new Map<string, LineRange[] | 'all'>();
  for (const file of await fileDiffs({
    cwd,
    base,
    head: 'HEAD',
  }))
    region.set(file.path, file.changedLines);
  for (const path of wholeFiles) region.set(path, 'all');
  return region;
}
function workingHunks({ diff }: { diff: string }) {
  const files = new Map<string, Hunk[]>();
  let current: Hunk[] | undefined, minus: string | undefined;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      current = undefined;
      minus = undefined;
    } else if (line.startsWith('--- ')) minus = headerPath(line, '--- ');
    else if (line.startsWith('+++ ')) {
      current = [];
      files.set(headerPath(line, '+++ ') ?? minus, current);
    } else if (line.startsWith('Binary files ')) {
      const binary = line.match(/^Binary files (?:a\/(.+?)|\/dev\/null) and (?:b\/(.+)|\/dev\/null) differ$/);
      if (binary) files.set(binary[2] ?? binary[1], []);
    } else {
      const hunk = line.match(/^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/);
      if (hunk && current)
        current.push({
          start: Number(hunk[1]),
          removed: hunk[2] === undefined ? 1 : Number(hunk[2]),
        });
    }
  }
  return files;
}
function inside({
  hunk,
  ranges
}: {
  hunk: Hunk;
  ranges: LineRange[];
}) {
  const end = hunk.start + Math.max(hunk.removed, 1);
  return ranges.some((range) => hunk.start < range.end + SLACK_LINES && end > range.start - SLACK_LINES);
}
// Edits to files the PR does not touch are reverted; in touched files, outside lines ride along with inside fixes.
export async function enforceEditScope({
  cwd,
  region,
  includeNewFiles,
}: {
  cwd: string;
  region: Map<string, LineRange[] | 'all'>;
  includeNewFiles: boolean;
}) {
  const diff = await git({
    cwd,
    args: ['-c', 'core.quotePath=false', 'diff', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', 'HEAD'],
  });
  const revert: {
    path: string;
    reason: string;
    untracked?: boolean;
  }[] = [];
  const outsideLines: string[] = [];
  for (const [path, hunks] of workingHunks({ diff })) {
    const ranges = region.get(path);
    const test = testFile(path);
    if (ranges === 'all') continue;
    if (!ranges) {
      if (!(test && hunks.length && hunks.every((hunk) => hunk.removed === 0)))
        revert.push({
          path,
          reason: test ? 'it changes existing test lines in a file the PR does not touch' : 'the PR does not touch this file',
        });
      continue;
    }
    const outside = hunks.filter((hunk) => !inside({
      hunk,
      ranges,
    }));
    if (outside.length === hunks.length)
      revert.push({
        path,
        reason: 'every edit is outside the lines the PR changed',
      });
    else if (test && outside.some((hunk) => hunk.removed > 0))
      revert.push({
        path,
        reason: 'it changes existing test lines outside the lines the PR changed',
      });
    else outsideLines.push(...outside.map((hunk) => `${path}:${hunk.start}`));
  }
  if (includeNewFiles)
    for (const path of (await git({
      cwd,
      args: ['ls-files', '--others', '--exclude-standard', '-z'],
    })).split('\0').filter(Boolean))
      if (!testFile(path))
        revert.push({
          path,
          reason: 'a new file outside the PR is a design choice',
          untracked: true,
        });
  const reverted: Reverted[] = [];
  for (const {
    path,
    reason,
    untracked
  } of revert) {
    if (untracked)
      await git({
        cwd,
        args: ['add', '-N', '--', path],
      });
    const patch = await git({
      cwd,
      args: ['diff', '--binary', 'HEAD', '--', path],
    });
    if (untracked) {
      await git({
        cwd,
        args: ['reset', '-q', '--', path],
      });
      rmSync(join(cwd, path), { force: true });
    } else
      await git({
        cwd,
        args: ['checkout', 'HEAD', '--', path],
      });
    reverted.push({
      path,
      reason,
      patch: `${patch}\n`,
    });
  }
  return {
    reverted,
    outsideLines,
  };
}
