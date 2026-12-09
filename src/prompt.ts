import { createInterface } from 'node:readline/promises';
import { DeslopError } from './process.ts';

export async function requiredValue({
  value,
  flag,
  question,
  input = process.stdin,
  output = process.stdout,
}: {
  value?: string;
  flag: string;
  question: string;
  input?: NodeJS.ReadableStream & { isTTY?: boolean };
  output?: NodeJS.WritableStream;
}) {
  if (value) return value;
  if (!input.isTTY)
    throw new DeslopError(
      'USAGE',
      `Missing ${flag}; pass it on the command line`,
    );
  const terminal = createInterface({
    input,
    output,
  });
  try {
    const answer = (await terminal.question(`${question}: `)).trim();
    if (!answer) throw new DeslopError('USAGE', `Missing ${flag}`);
    return answer;
  } finally {
    terminal.close();
  }
}

export async function initAnswers({
  input = process.stdin,
  output = process.stdout,
  check: suppliedChecks,
  machine: suppliedMachine,
  noPrTemplate: skipTemplate,
}: {
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  check?: string[];
  machine?: boolean;
  noPrTemplate?: boolean;
}) {
  const terminal = createInterface({
    input,
    output,
  });
  const lines = terminal[Symbol.asyncIterator]();
  async function ask(question: string) {
    output.write(`${question} `);
    const line = await lines.next();
    if (line.done) throw new DeslopError('USAGE', 'Input ended before init finished; pass --command instead');
    return line.value.trim();
  }
  try {
    const command: string[] = [];
    for (;;) {
      const answer = await ask(`Command to run as name=command${command.length ? ' (blank to finish)' : ', e.g. tests=npm test'}:`);
      if (!answer) {
        if (command.length) break;
        continue;
      }
      command.push(answer);
    }
    const check = suppliedChecks ?? (await ask('CI checks to wait for, comma separated (blank = local only):'))
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean);
    const machine = suppliedMachine ?? /^m/i.test(await ask('Share the config in the repo, or keep it on this machine? (repo/machine) [repo]:'));
    const noPrTemplate = skipTemplate || machine || /^n/i.test(await ask('Add the PR template? (Y/n):'));
    return {
      command,
      check,
      machine,
      noPrTemplate,
    };
  } finally {
    terminal.close();
  }
}
