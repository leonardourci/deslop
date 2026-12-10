import { readFileSync, writeFileSync } from 'node:fs';

export function answer(f, number, text) {
  const file = f.questions();
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace(
      new RegExp(`(## Q${number} [^\\n]*\\n(?:(?!## Q)[^\\n]*\\n)*?)Answer:[^\\n]*`),
      `$1Answer: ${text}`,
    ),
  );
}
