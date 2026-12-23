import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { githubAnswers } from '../../helpers/read-github-answers.ts'
import { passed } from '../../helpers/run-deslop.ts'
import { started, until } from '../../helpers/watch-detached-run.ts'

const FORBIDDEN = 403

test(
  'a PR body suggestion rides in the review and fills the deslop block; apply edits the PR',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.prBody = 'apply'
    f.configure()
    f.commit()
    f.push()
    const body = '## What and why\n\nFix the check.\n\n<!-- deslop:begin -->\n<!-- deslop:end -->\n\n<!-- e2e:v1 {"passed":true} -->\n'
    const s = f.load()
    s.pr = {
      state: 'OPEN',
      baseRefName: 'main',
      number: 9,
      body,
    }
    s.actions = [
      {
        findings: 'Fixed: work.txt:1 nothing\n<!-- deslop:pr-body -->\nEarlier draft\n<!-- deslop:pr-body:end -->\n<!-- deslop:pr-body -->\n## What and why\n\nFix the check.\n\n## Evidence\n\nnpm test -> pass\n\n<!-- deslop:begin -->\n<!-- deslop:end -->\n<!-- deslop:pr-body:end -->\n',
      },
    ]
    f.save({ value: s })
    const run = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    passed({ result: run })
    assert.match(
      f.load().calls[0].prompt,
      /The intent above is this PR's body/,
    )
    const record = f.runs()[0]
    assert.doesNotMatch(
      record.findings,
      /deslop:pr-body/,
    )
    assert.doesNotMatch(
      record.findings,
      /Earlier draft/,
    )
    assert.match(
      record.prBody.suggested,
      /## Evidence\n\nnpm test -> pass/,
    )
    assert.match(
      record.prBody.suggested,
      /<!-- deslop:begin -->\nchecks: Tests pass\nquestions: none open\ncost: [^\n]+\nrun: [\w-]+ at \w{12}, verdict passed\n<!-- deslop:end -->/,
    )
    assert.match(
      record.prBody.suggested,
      /<!-- deslop:end -->\n\n<!-- e2e:v1 \{"passed":true\} -->$/,
    )
    assert.equal(
      record.prBody.applied,
      true,
    )
    assert.ok(f.load().github.some(args => args[0] === 'pr' && args[1] === 'edit' && args.includes('--body-file')))
    assert.match(
      run.stdout,
      /pr body: applied/,
    )
  },
)

test(
  'a refused PR body edit is not repeated later, when the body may have changed',
  t => {
    const f = createScratchRepo({ t })
    f.config.prBody = 'apply'
    f.configure()
    f.commit()
    f.push()
    f.save({
      value: {
        ...f.load(),
        refusal: {
          call: '--body-file',
          minutes: 1,
        },
        pr: {
          state: 'OPEN',
          baseRefName: 'main',
          number: 9,
          body: 'Fix the check.',
        },
        actions: [{ findings: '<!-- deslop:pr-body -->\nFix the check, with evidence.\n<!-- deslop:pr-body:end -->\n' }],
      },
    })
    const result = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    passed({ result })
    assert.match(
      result.stdout,
      /could not apply the suggestion: .*rate limit/,
    )
    assert.equal(
      f.load().github.filter(args => args.includes('--body-file')).length,
      1,
    )
  },
)

test(
  'stopping while a refused PR body lookup is waited out keeps the passed verdict',
  { skip: process.platform === 'win32' },
  async t => {
    const f = createScratchRepo({ t })
    f.config.prBody = 'apply'
    f.configure()
    f.commit()
    f.push()
    const pr = {
      state: 'OPEN',
      baseRefName: 'main',
      number: 987654321,
      body: 'Fix the check.',
    }
    f.save({
      value: {
        ...f.load(),
        refusal: {
          call: String(pr.number),
          minutes: 1,
        },
        pr,
        actions: [{ findings: '<!-- deslop:pr-body -->\nFix the check, with evidence.\n<!-- deslop:pr-body:end -->\n' }],
      },
    })
    const {
      file,
      run,
    } = started({
      output: f.call({
        args: [
          'run',
          '--detach',
          '--reviewer',
          'fixture',
        ],
      }).stdout,
    })
    await until({
      directories: [
        f.home,
        dirname(file),
      ],
      signal: t.signal,
      condition: () => {
        assert.equal(
          run().status,
          'running',
          JSON.stringify(run()),
        )

        return existsSync(join(
          f.home,
          'gh-answers.log',
        )) && githubAnswers({ f }).some(({ status }) => status === FORBIDDEN)
      },
    })
    f.call({ args: ['stop'] })
    assert.equal(
      run().status,
      'passed',
    )
    assert.match(
      f.runs()[0].prBody.note,
      /could not apply the suggestion/,
    )
  },
)
