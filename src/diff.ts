import { execute, git } from './process.ts';

export type LineRange = {
  start: number;
  end: number;
};
export type FileDiff = {
  path: string;
  oldPath?: string;
  pureRename: boolean;
  added: number;
  removed: number;
  addedLines: LineRange[];
  text: string;
};

const DIFF_FLAGS = ['--no-color', '--no-ext-diff', '--no-textconv', '-M', '-l0', '--src-prefix=a/', '--dst-prefix=b/'];
const MAX_FILE_DIFF_BYTES = 32 * 1024;
const MAX_DIFF_BYTES = 256 * 1024;

function unquote(value: string) {
  if (!value.startsWith('"')) return value;
  const escapes: Record<string, string> = {
    n: '\n',
    t: '\t',
    '"': '"',
    '\\': '\\',
  };
  const bytes: number[] = [];
  const body = value.slice(1, -1);
  for (let index = 0; index < body.length; index++) {
    const char = body[index];
    if (char !== '\\') {
      bytes.push(...Buffer.from(char));
      continue;
    }
    const next = body[++index];
    if (/[0-7]/.test(next)) {
      bytes.push(parseInt(body.slice(index, index + 3), 8));
      index += 2;
    } else bytes.push(...Buffer.from(escapes[next] ?? next));
  }
  return Buffer.from(bytes).toString('utf8');
}
function headerPath(line: string, prefix: string) {
  const path = unquote(line.slice(prefix.length).replace(/\t$/, ''));
  return path === '/dev/null' ? undefined : path.replace(/^[ab]\//, '');
}
function parseFile(text: string): FileDiff {
  const lines = text.split('\n');
  let oldPath: string | undefined, newPath: string | undefined, renamed = false, hunks = false;
  let added = 0, removed = 0, line = 0;
  const addedLines: LineRange[] = [];
  for (const current of lines) {
    if (hunks) {
      const header = current.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (header) line = Number(header[1]);
      else if (current.startsWith('+')) {
        added++;
        const last = addedLines.at(-1);
        if (last?.end === line) last.end++;
        else addedLines.push({
          start: line,
          end: line + 1,
        });
        line++;
      } else if (current.startsWith('-')) removed++;
      else if (current.startsWith(' ')) line++;
      continue;
    }
    if (current.startsWith('rename from ')) {
      oldPath = unquote(current.slice('rename from '.length));
      renamed = true;
    } else if (current.startsWith('rename to ')) newPath = unquote(current.slice('rename to '.length));
    else if (current.startsWith('--- ')) oldPath = renamed ? oldPath : headerPath(current, '--- ');
    else if (current.startsWith('+++ ')) newPath = headerPath(current, '+++ ') ?? newPath;
    else if (current.startsWith('@@ ')) {
      hunks = true;
      line = Number(current.match(/\+(\d+)/)[1]);
    }
  }
  if (!newPath && !oldPath) {
    const header = lines[0].match(/^diff --git a\/(.+) b\/(.+)$/);
    newPath = header?.[2];
  }
  return {
    path: newPath ?? oldPath,
    oldPath: renamed ? oldPath : undefined,
    pureRename: renamed && !hunks && !text.includes('\nBinary files '),
    added,
    removed,
    addedLines,
    text,
  };
}
export async function fileDiffs({
  cwd,
  base,
  head
}: {
  cwd: string;
  base: string;
  head: string;
}) {
  const diff = await git({
    cwd,
    args: ['-c', 'core.quotePath=false', 'diff', ...DIFF_FLAGS, base, head],
  });
  return diff
    .split(/^(?=diff --git )/m)
    .filter((chunk) => chunk.startsWith('diff --git '))
    .map(parseFile);
}
export function renderDiff({ files }: { files: FileDiff[] }) {
  let total = 0;
  return files
    .map((file) => {
      if (file.pureRename) return `${file.oldPath} -> ${file.path}: renamed, content unchanged`;
      const size = Buffer.byteLength(file.text);
      if (size > MAX_FILE_DIFF_BYTES || total + size > MAX_DIFF_BYTES)
        return `${file.oldPath ? `${file.oldPath} -> ` : ''}${file.path}: +${file.added} -${file.removed}, diff omitted; read the file`;
      total += size;
      return file.text.trimEnd();
    })
    .join('\n');
}
export async function patchId({
  cwd,
  base,
  head
}: {
  cwd: string;
  base: string;
  head: string;
}) {
  const diff = await git({
    cwd,
    args: ['diff', ...DIFF_FLAGS, '--binary', base, head],
  });
  if (!diff) return '';
  const id = await execute({
    cwd,
    command: 'git',
    args: ['patch-id', '--verbatim'],
    input: `${diff}\n`,
  });
  return id.split(/\s/)[0];
}
