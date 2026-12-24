import { accessSync, constants, statSync } from 'node:fs'
import { delimiter, resolve } from 'node:path'

export const realCodex = process.platform === 'darwin' && process.env.PATH?.split(delimiter)
  .map(path => resolve(
    path,
    'codex',
  ))
  .find(path => {
    try {
      accessSync(
        path,
        constants.X_OK,
      )

      return statSync(path).isFile()
    } catch (error) {
      handleLookupError({ error })

      return false
    }
  })

function handleLookupError({ error }: { error: NodeJS.ErrnoException }) {
  if (![
    'ENOENT',
    'ENOTDIR',
    'EACCES',
    'EPERM',
    'ELOOP',
  ].includes(error.code)) {
    throw error
  }
}
