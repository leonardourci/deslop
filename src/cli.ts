import { readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { locations, loadSettings } from './config.ts'
import { DeslopError } from './process.ts'
import { run } from './run.ts'
import { requiredValue } from './prompt.ts'
import { runningAgent } from './review.ts'
import { parseOptions, validateOptions } from './cli/options.ts'
import { SHAPE } from './cli/shape.ts'
import { init, copySkill } from './cli/init.ts'
import { stop, status } from './cli/status.ts'
import { carry } from './cli/carry.ts'
import { upgrade } from './cli/upgrade.ts'
import { detach } from './cli/detach.ts'

let announce =
  process.env.DESLOP_DETACHED && process.send
    ? ({ message }: { message: object }) => {
      announce = undefined

      if (!process.connected) {
        return
      }

      process.send(
        message,
        error => {
          if (error && process.connected) {
            process.disconnect()
          }
        },
      )
    }
    : undefined
const PROCESS_ARGS_START = 2
const JSON_INDENT = 2

async function main({
  argv = process.argv.slice(PROCESS_ARGS_START),
  cwd = process.cwd(),
}: {
  argv?: string[]
  cwd?: string
} = {}) {
  const {
    command,
    options,
    positionals,
  } = parseOptions({ argv })

  if (options.version) {
    console.log(
      JSON.parse(
        readFileSync(
          new URL(
            '../package.json',
            import.meta.url,
          ),
          'utf8',
        ),
      ).version,
    )

    return
  }

  if (command === 'help') {
    options.help = true
  }

  if (options.help) {
    console.log(
      'deslop [run] [--fresh] [--re-review] [--detach] [--local] [--base ref] [--intent file] [--reviewer provider] [--reviewer-model name] [--reviewer-effort effort] [--agent-timeout minutes]\ndeslop clean <path>... [run options]\ndeslop answer [run options]\ndeslop init [--json] [--config file | --command name=command [--check name]] [--no-pr-template] [--machine] [--lint | --no-lint]\ndeslop lint [--config file] [--fix] [path...]\ndeslop config [--json]\ndeslop config --check [--scope project|person] [--json] < candidate.json\ndeslop config --write --scope machine|person --expect hash|none [--json] < candidate.json\ndeslop status [--publish]\ndeslop carry --pr <number>\ndeslop stop\ndeslop skill copy <name>\ndeslop upgrade [--check]\ndeslop shape',
    )
    console.log(`\n${readFileSync(
      new URL(
        '../docs/agents.md',
        import.meta.url,
      ),
      'utf8',
    )}`)

    return
  }

  validateOptions({
    command,
    options,
    positionals,
  })

  if (command === 'shape') {
    console.log(JSON.stringify(
      SHAPE,
      null,
      JSON_INDENT,
    ))
    console.log(
      'Potentially long: findings, try.unfixed, checks[], checks[].failures[], commits[]. Excerpts <=20 lines. Full logs can be large.',
    )

    return
  }

  const places = await locations({ cwd })

  if (command === 'lint') {
    const { lint } = await import('./cli/lint.ts')

    return await lint({
      places,
      options: {
        ...options,
        config: options.config ? resolve(
          cwd,
          options.config,
        ) : undefined,
      },
      paths: positionals.map(path => resolve(
        cwd,
        path,
      )),
    })
  }

  if (command === 'config') {
    const { configuration } = await import('./cli/config.ts')

    return await configuration({
      places,
      options,
    })
  }

  if (command === 'upgrade') {
    return await upgrade({
      root: places.root,
      check: options.upgradeCheck === true,
    })
  }

  if (options.paths) {
    options.paths = options.paths.map(path => {
      const inside = relative(
        places.root,
        resolve(
          realpathSync(cwd),
          path,
        ),
      )

      if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
        throw new DeslopError(
          'USAGE',
          `Path is outside the repository: ${path}`,
        )
      }

      return inside || '.'
    })
  }

  if (command === 'init') {
    return await init({
      places,
      options,
    })
  }

  if (command === 'skill') {
    return copySkill({
      places,
      positionals,
    })
  }

  if (command === 'status') {
    return await status({
      places,
      options,
    })
  }

  if (command === 'stop') {
    return await stop({ places })
  }

  if (command === 'carry') {
    return await carry({
      places,
      pr: options.pr,
    })
  }

  let prompted

  if (
    !options.reviewer &&
    !loadSettings({ home: places.home }).reviewer &&
    !runningAgent()
  ) {
    options.reviewer = prompted = await requiredValue({
      flag: '--reviewer',
      question: 'Reviewer',
    })
  }

  if (options.detach && !announce) {
    return await detach({
      cwd,
      argv: prompted ? [
        ...argv,
        '--reviewer',
        prompted,
      ] : argv,
    })
  }

  options.onStart = announce ? ({
    id,
    file,
  }) => announce?.({
    message: {
      id,
      file,
    },
  }) : undefined

  if (command === 'answer') {
    options.answer = true
  }

  const result = await run({
    places,
    options,
  })

  if (result.verdict !== 'passed') {
    process.exitCode = 1
  } else if (result.questions?.open) {
    process.exitCode = 2
  }
}

delete process.env.DESLOP_DETACHED
main().catch(error => {
  announce?.({
    message: {
      error: error.message,
      code: error.code || 'ERROR',
    },
  })
  console.error(error.message)

  if (error.code !== 'DIRTY') {
    console.error(`code: ${error.code || 'ERROR'}`)
  }

  process.exitCode = 1
})
