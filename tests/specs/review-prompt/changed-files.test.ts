import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'

const OVERSIZED_FILE_LENGTH = 40000
const MODULE_COUNT = 1100
const LINES_PER_MODULE = 20
const PROMPT_LENGTH_BOUND = 200_000
const UNRELATED_LINE_COUNT = 20000
const DETAIL_FILE_COUNT = 10
const DETAIL_LINE_COUNT = 3500

test(
  'changed directory symlinks are reviewed without reading their targets',
  t => {
    const f = createScratchRepo({ t: t })
    mkdirSync(join(
      f.root,
      'linked-directory',
    ))
    writeFileSync(
      join(
        f.root,
        'linked-directory',
        'inner.txt',
      ),
      'inside',
    )
    f.commit()
    f.git({
      args: [
        'branch',
        'review-base',
      ],
    })
    writeFileSync(
      join(
        f.home,
        'inner.txt',
      ),
      'outside secret',
    )
    rmSync(
      join(
        f.root,
        'linked-directory',
      ),
      { recursive: true },
    )
    symlinkSync(
      f.home,
      join(
        f.root,
        'linked-directory',
      ),
    )
    f.commit()
    passed({
      result: f.call({
        args: [
          'run',
          '--base',
          'review-base',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    const prompt = f.load().calls[0].prompt
    assert.match(
      prompt,
      /linked-directory: symlink or submodule; see branch diff/,
    )
    assert.doesNotMatch(
      prompt,
      /outside secret/,
    )
    passed({ result: f.call({ args: ['status'] }) })
  },
)
test(
  'large changed files are listed with bounded additional contents',
  t => {
    const f = createScratchRepo({ t: t })
    writeFileSync(
      join(
        f.root,
        'large.txt',
      ),
      'x'.repeat(OVERSIZED_FILE_LENGTH),
    )
    f.commit()
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    assert.match(
      f.load().calls[0].prompt,
      /large.txt: 40000 bytes; see branch diff/,
    )
  },
)
test(
  'renamed files show only their changed lines, even past git rename limits',
  t => {
    const f = createScratchRepo({ t: t })
    mkdirSync(join(
      f.root,
      'old',
    ))

    for (let index = 0; index < MODULE_COUNT; index++) {
      writeFileSync(
        join(
          f.root,
          'old',
          `file-${index}.js`,
        ),
        `// module ${index}\n${'export const value = 1;\n'.repeat(LINES_PER_MODULE)}`,
      )
    }

    f.git({
      args: [
        'add',
        '.',
      ],
    })
    f.git({
      args: [
        'commit',
        '-m',
        'add modules',
      ],
    })
    f.git({
      args: [
        'switch',
        '-c',
        'move',
      ],
    })
    mkdirSync(join(
      f.root,
      'new',
    ))

    for (let index = 0; index < MODULE_COUNT; index++) {
      renameSync(
        join(
          f.root,
          'old',
          `file-${index}.js`,
        ),
        join(
          f.root,
          'new',
          `file-${index}.ts`,
        ),
      )
    }

    writeFileSync(
      join(
        f.root,
        'new',
        'file-7.ts',
      ),
      `// module 7\n// moved on purpose\n${'export const value = 1;\n'.repeat(LINES_PER_MODULE)}`,
    )
    f.commit()
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
          '--base',
          'change',
        ],
      }),
    })
    const { prompt } = f.load().calls[0]
    assert.match(
      prompt,
      /old\/file-3\.js -> new\/file-3\.ts: renamed, content unchanged/,
    )
    assert.match(
      prompt,
      /^\+\/\/ moved on purpose$/m,
    )
    assert.match(
      prompt,
      /new\/file-7\.ts:2: \/\/ moved on purpose/,
    )
    assert.doesNotMatch(
      prompt,
      /new\/file-3\.ts:1:/,
    )
    assert.ok(
      prompt.length < PROMPT_LENGTH_BOUND,
      `prompt has ${prompt.length} characters`,
    )
  },
)
test(
  'an oversized file diff is omitted and left for the agent to read',
  t => {
    const f = createScratchRepo({ t: t })
    writeFileSync(
      join(
        f.root,
        'generated.txt',
      ),
      'line\n'.repeat(UNRELATED_LINE_COUNT),
    )

    for (let index = 0; index < DETAIL_FILE_COUNT; index++) {
      writeFileSync(
        join(
          f.root,
          `part-${index}.txt`,
        ),
        'detail\n'.repeat(DETAIL_LINE_COUNT),
      )
    }

    f.commit()
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    const { prompt } = f.load().calls[0]
    assert.match(
      prompt,
      /generated\.txt: \+20000 -0, diff omitted; read the file/,
    )
    assert.doesNotMatch(
      prompt,
      /^\+line$/m,
    )
    assert.match(
      prompt,
      /^\+detail$/m,
    )
    assert.match(
      prompt,
      /part-9\.txt: \+3500 -0, diff omitted; read the file/,
    )
  },
)
