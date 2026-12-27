import { writeConfiguration } from '../config/write.ts'
import { readFileSync } from 'node:fs'
import { DeslopError } from '../process.ts'
import { installedVersion } from '../upgrade/release.ts'
import type { Places } from '../types.ts'
import { checkDocument, JSON_INDENT } from '../config/document.ts'
import { pointer } from '../config/diagnostics.ts'
import type { ConfigScope } from '../config/diagnostics.ts'
import { inspectConfiguration } from '../config/inspection.ts'
import type { ConfigFile } from '../config/inspection.ts'
import type { CliOptions } from './options.ts'

type Inspection = Awaited<ReturnType<typeof inspectConfiguration>>

function printValues({
  value,
  parts,
  shown,
}: {
  value: unknown
  parts: string[]
  shown: Inspection
}) {
  if (value !== null && typeof value === 'object' && Object.keys(value).length) {
    Object.entries(value).forEach(([
      key,
      child,
    ]) => printValues({
      value: child,
      parts: [
        ...parts,
        key,
      ],
      shown,
    }))

    return
  }

  const source = shown.sources[pointer({ parts })]
  const fields = shown.schemas.project.properties
  const field = fields[parts[0]] || shown.schemas.person.properties[parts[0]]
  const label = parts.length === 1 ? field?.title || parts[0] : parts.join('.')
  const text = source?.scope === 'agent' ? source.description : JSON.stringify(value)
  console.log(`${label}: ${text} (${source?.scope || 'default'}${source?.path ? `: ${source.path}` : ''})`)
}

function fileState({ file }: { file: ConfigFile }) {
  if (file.hiddenBy) {
    return `hidden by ${file.hiddenBy}`
  }

  if (file.active) {
    return 'active'
  }

  return file.exists ? 'inactive' : 'missing'
}

function printCheck({
  places,
  options,
  scope,
}: {
  places: Places
  options: CliOptions
  scope: ConfigScope
}) {
  if (process.stdin.isTTY) {
    throw new DeslopError(
      'USAGE',
      'Pipe a JSON document to deslop config --check',
    )
  }

  const checked = checkDocument({
    text: readFileSync(
      0,
      'utf8',
    ),
    root: places.root,
    scope,
  })
  const output = {
    format: 1,
    version: installedVersion(),
    scope,
    valid: checked.valid,
    text: checked.text,
    errors: checked.errors,
  }

  if (!checked.valid) {
    process.exitCode = 1
  }

  if (options.json) {
    console.log(JSON.stringify(
      output,
      null,
      JSON_INDENT,
    ))

    return
  }

  const lines = checked.errors.map(error => `${error.path || '/'}${error.line ? ` (${error.line}:${error.column})` : ''}: ${error.message}`)
  console.log(checked.valid ? `Valid ${scope} configuration\n${checked.text}` : lines.join('\n'))
}

function writeMessage({ result }: { result: Awaited<ReturnType<typeof writeConfiguration>> }) {
  if (result.written) {
    return `Saved ${result.path}`
  }

  if ('message' in result) {
    return result.message
  }

  return result.errors.map(error => `${error.path || '/'}: ${error.message}`).join('\n')
}

async function printWrite({
  places,
  options,
}: {
  places: Places
  options: CliOptions
}) {
  if ((options.scope !== 'machine' && options.scope !== 'person') || !options.expect || options.checkConfig) {
    throw new DeslopError(
      'USAGE',
      'Use --write --scope machine or person with --expect; --check is separate',
    )
  }

  if (process.stdin.isTTY) {
    throw new DeslopError(
      'USAGE',
      'Pipe a JSON document to deslop config --write',
    )
  }

  const result = await writeConfiguration({
    places,
    scope: options.scope,
    expect: options.expect,
    text: readFileSync(
      0,
      'utf8',
    ),
  })
  const output = {
    format: 1,
    version: installedVersion(),
    scope: options.scope,
    ...result,
  }

  if (!result.written) {
    process.exitCode = 1
  }

  if (options.json) {
    console.log(JSON.stringify(
      output,
      null,
      JSON_INDENT,
    ))
  } else {
    console.log(writeMessage({ result }))
  }
}

export async function configuration({
  places,
  options,
}: {
  places: Places
  options: CliOptions
}) {
  if (options.write) {
    return await printWrite({
      places,
      options,
    })
  }

  if (options.expect) {
    throw new DeslopError(
      'USAGE',
      '--expect needs --write',
    )
  }

  const { scope = 'project' } = options

  if (scope !== 'project' && scope !== 'person') {
    throw new DeslopError(
      'USAGE',
      'Use --scope project or --scope person',
    )
  }

  if (options.checkConfig) {
    return printCheck({
      places,
      options,
      scope,
    })
  }

  const shown = await inspectConfiguration({ places })

  if (options.json) {
    console.log(JSON.stringify(
      shown,
      null,
      JSON_INDENT,
    ))

    return
  }

  console.log(`deslop ${shown.version}\nconfiguration: ${shown.state}`)
  shown.files.forEach(file => console.log(`${file.scope}: ${file.path} (${fileState({ file })})`))
  Object.entries(shown.effective || {}).forEach(([
    key,
    value,
  ]) => printValues({
    value,
    parts: [key],
    shown,
  }))
  shown.errors.forEach(error => console.log(`${error.file}${error.line ? `:${error.line}:${error.column}` : ''} ${error.path || '/'}: ${error.message}`))

  if (shown.state === 'missing') {
    console.log('next: run deslop init')
  }
}
