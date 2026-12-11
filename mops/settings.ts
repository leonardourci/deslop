import type { MopSettings } from './types.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const MOPS = ['base']

function object({ value }: { value: unknown }): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function globs({ value }: { value: unknown }) {
  return Array.isArray(value) && value.every(entry => typeof entry === 'string' && entry.trim())
}

export function readOptionalJson({
  root,
  name,
}: {
  root: string
  name: string
}): unknown {
  const path = join(
    root,
    name,
  )

  try {
    return JSON.parse(readFileSync(
      path,
      'utf8',
    ))
  } catch (error) {
    return missingOrInvalidJson({
      error,
      path,
    })
  }
}

export function validateMopSettings({ config }: { config: unknown }) {
  const settings = config as MopSettings

  if (!object({ value: config })) {
    throw new Error('Config must be an object')
  }

  if (settings.facts !== undefined) {
    validateFacts({ facts: settings.facts })
  }

  if (settings.mops !== undefined) {
    validateMops({ mops: settings.mops })
  }

  const invalidMaxLines = !Number.isInteger(settings.maxLines) || Number(settings.maxLines) <= 0

  if (settings.maxLines !== undefined && invalidMaxLines) {
    throw new Error('maxLines must be a positive integer')
  }

  if (settings.comments !== undefined && ![
    'strict',
    'off',
  ].includes(settings.comments)) {
    throw new Error('comments must be strict or off')
  }

  if (settings.logging !== undefined && ![
    'app',
    'off',
  ].includes(settings.logging)) {
    throw new Error('logging must be app or off')
  }

  if (settings.testLayout !== undefined) {
    validateTestLayout({ layout: settings.testLayout })
  }
}

function validateMops({ mops }: { mops: unknown }) {
  if (!object({ value: mops })) {
    throw new Error('mops must map names to auto, on or off')
  }

  ;(Object.entries(mops)).forEach(([
    name,
    mode,
  ]) => {
    if (!MOPS.includes(name)) {
      throw new Error(`Unknown mop: ${name}`)
    }

    if (typeof mode !== 'string' || ![
      'auto',
      'on',
      'off',
    ].includes(mode)) {
      throw new Error(`Mop ${name} must be auto, on or off`)
    }
  })
}

function validateTestLayout({ layout }: { layout: unknown }) {
  if (layout === 'specs' || layout === 'colocated') {
    return
  }

  if (!object({ value: layout }) || !Object.entries(layout).every(([
    key,
    value,
  ]) =>
    [
      'specs',
      'helpers',
    ].includes(key) && globs({ value: value }) && (value as unknown[]).length > 0)) {
    throw new Error('testLayout takes nonempty "specs" and "helpers" glob lists or specs or colocated')
  }
}

export function validateFacts({ facts }: { facts: unknown }) {
  if (!object({ value: facts }) || Object.keys(facts).some(key => ![
    'generated',
    'data',
    'tools',
  ].includes(key))) {
    throw new Error('Unsupported facts; use generated, data or tools glob lists')
  }

  ;(Object.entries(facts)).forEach(([
    name,
    value,
  ]) => {
    if (!globs({ value: value })) {
      throw new Error(`Fact ${name} must be a list of nonempty globs`)
    }
  })
}

function missingOrInvalidJson({
  error,
  path,
}: {
  error: NodeJS.ErrnoException
  path: string
}) {
  if (error.code === 'ENOENT') {
    return {}
  }

  throw new Error(
    `Cannot read ${path}: ${error.message}`,
    { cause: error },
  )
}
