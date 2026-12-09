import { readFileSync, writeFileSync } from 'node:fs';
import picomatch from 'picomatch';
import { git } from './process.ts';
import { regularFile } from './scope.ts';
import { failureDetails } from './checks.ts';
import type { Check, Config } from './types.ts';

const DEFAULT_LAYOUT = {
  specs: ['tests/specs/*/**'],
  helpers: ['tests/helpers/**'],
};
const testName = picomatch(
  [
    '**/*.{test,spec}.{js,jsx,ts,tsx,cjs,mjs,cts,mts}',
    '**/__tests__/**/*.{js,jsx,ts,tsx,cjs,mjs,cts,mts}',
    '**/test_*.py',
    '**/*_test.{py,go,rb,exs}',
    '**/*_spec.rb',
  ],
  { dot: true },
);
const definesTests =
  /^[ \t]*(?:(?:test|it|describe)(?:\.(?:only|skip|todo|each|concurrent|serial))*\s*[(`]|(?:async )?def test_|func Test[A-Z_])/m;

export function testLayout({ config }: { config: Pick<Config, 'testLayout'> }) {
  return {
    ...DEFAULT_LAYOUT,
    ...config.testLayout,
  };
}

export function testLayoutRule({ config }: { config: Pick<Config, 'testLayout'> }) {
  const {
    specs,
    helpers
  } = testLayout({ config });
  return `Test layout for this repository: behavior specs match ${specs.join(' or ')}; shared test helpers match ${helpers.join(' or ')}.`;
}

// A pure rename is not an edit, so moving old tests around does not fail.
async function addedOrEdited({
  cwd,
  base
}: {
  cwd: string;
  base: string;
}) {
  const fields = (
    await git({
      cwd,
      args: ['diff', '--name-status', '--find-renames=100%', '-l0', '-z', base, 'HEAD'],
    })
  ).split('\0');
  const paths: string[] = [];
  for (let index = 0; index < fields.length - 1; index += 2) {
    const status = fields[index][0];
    if (status === 'R') index++;
    else if (status !== 'D') paths.push(fields[index + 1]);
  }
  return paths;
}

export async function checkTestLayout({
  cwd,
  base,
  config,
  file
}: {
  cwd: string;
  base: string;
  config: Config;
  file: string;
}): Promise<Check | undefined> {
  const {
    specs,
    helpers
  } = testLayout({ config });
  const isSpec = picomatch(specs, { dot: true });
  const isHelper = picomatch(helpers, { dot: true });
  let checked = 0;
  const problems: string[] = [];
  for (const path of await addedOrEdited({
    cwd,
    base,
  })) {
    const absolute = regularFile({
      cwd,
      path,
    });
    const helper = isHelper(path);
    if (!absolute || !(helper || testName(path))) continue;
    checked++;
    if (helper) {
      if (testName(path) || definesTests.test(readFileSync(absolute, 'utf8')))
        problems.push(`FAIL ${path}: a helper must not define tests; move the cases into a feature's spec`);
    } else if (!isSpec(path))
      problems.push(`FAIL ${path}: a test outside a feature spec folder (${specs.join(', ')}); move its cases into that feature's spec`);
  }
  if (!checked) return undefined;
  const name = 'deslop test layout';
  const output = problems.join('\n') || 'ok';
  writeFileSync(file, `${output}\n`);
  return {
    name,
    ok: !problems.length,
    log: file,
    failures: problems.length
      ? failureDetails({
          name,
          output,
        })
      : [],
  };
}
