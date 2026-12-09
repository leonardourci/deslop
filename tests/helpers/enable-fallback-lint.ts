import { createScratchRepo } from './create-scratch-repo.ts';

export function lintFixture(t) {
  const f = createScratchRepo(t);
  delete f.config.fallbackLint;
  f.config.checkFixAttempts = 0;
  return f;
}
export const lintCheck = (f) =>
  f.runs()[0].checks.find((check) => check.name === 'deslop lint');
