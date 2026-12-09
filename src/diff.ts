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
  changedLines: LineRange[];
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
    a: '\x07',
    b: '\b',
    f: '\f',
    r: '\r',
    v: '\v',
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
export function headerPath(line: string, prefix: string) {
  const path = unquote(line.slice(prefix.length).replace(/\t$/, ''));
  return path === '/dev/null' ? undefined : path.replace(/^[ab]\//, '');
}
export function samePathDiffHeader(line: string) {
  const header = line.match(/^diff --git (?:a\/(.+) b\/\1|"a\/(.+)" "b\/\2")$/);
  if (header?.[1]) return header[1];
  if (header?.[2]) return unquote(`"${header[2]}"`);
}
function parseFile(text: string): FileDiff {
  const lines = text.split('\n');
  let oldPath: string | undefined, newPath: string | undefined, renamed = false, hunks = false;
  let added = 0, removed = 0, line = 0;
  const addedLines: LineRange[] = [];
  const removedAt: LineRange[] = [];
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
      } else if (current.startsWith('-')) {
        removed++;
        removedAt.push({
          start: line,
          end: line,
        });
      }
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
  if (!newPath && !oldPath) newPath = samePathDiffHeader(lines[0]);
  return {
    path: newPath ?? oldPath,
    oldPath: renamed ? oldPath : undefined,
    pureRename: renamed && lines.includes('similarity index 100%') && !lines.some((line) => line.startsWith('old mode ')),
    added,
    removed,
    addedLines,
    changedLines: [...addedLines, ...removedAt],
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
    args: ['-c', 'core.quotePath=true', 'diff', ...DIFF_FLAGS, '--submodule=short', base, head],
  });
  return diff
    .split(/^(?=diff --git )/m)
    .filter((chunk) => chunk.startsWith('diff --git '))
    .map(parseFile);
}
export function renderDiff({ files }: { files: FileDiff[] }) {
  const summaries = files.map((file) => {
    const path = file.oldPath ? `${file.oldPath} -> ${file.path}` : file.path;
    if (file.pureRename) return `${path}: renamed, content unchanged`;
    return `${path}: +${file.added} -${file.removed}, diff omitted; read the file`;
  });
  const summarySizes = summaries.map((summary) => Buffer.byteLength(summary) + 1);
  let total = summarySizes.reduce((sum, size) => sum + size, 0);
  if (total > MAX_DIFF_BYTES) {
    const omitted = 'Remaining file summaries omitted from the branch diff.';
    let bytes = Buffer.byteLength(omitted);
    const visible = [];
    for (const [index, summary] of summaries.entries()) {
      bytes += summarySizes[index];
      if (bytes > MAX_DIFF_BYTES) break;
      visible.push(summary);
    }
    return [...visible, omitted].join('\n');
  }
  return files.map((file, index) => {
    if (file.pureRename) return summaries[index];
    const patch = file.text.replace(/\n$/, '');
    const size = Buffer.byteLength(patch);
    const additionalBytes = size + 1 - summarySizes[index];
    if (size > MAX_FILE_DIFF_BYTES || total + additionalBytes > MAX_DIFF_BYTES) return summaries[index];
    total += additionalBytes;
    return patch;
  }).join('\n');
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
  if (!diff) return undefined;
  const id = await execute({
    cwd,
    command: 'git',
    args: ['patch-id', '--verbatim'],
    input: `${diff}\n`,
  });
  return id.split(/\s/)[0] || undefined;
}
