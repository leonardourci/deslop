import { readFileSync } from 'node:fs'

const RELEASE_URL = 'https://api.github.com/repos/leonardourci/deslop/releases/latest'
const RELEASE_TIMEOUT_MS = 2000

export function installedVersion() {
  return JSON.parse(readFileSync(
    new URL(
      '../../package.json',
      import.meta.url,
    ),
    'utf8',
  )).version as string
}

export function versionParts({ version }: { version: string }) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error(`Unsupported deslop version: ${version}`)
  }

  return version.split('.').map(part => BigInt(part))
}

export function compareVersions({
  left,
  right,
}: {
  left: string
  right: string
}) {
  const a = versionParts({ version: left })
  const b = versionParts({ version: right })
  const index = a.findIndex((
    part,
    i,
  ) => part !== b[i])

  if (index < 0) {
    return 0
  }

  return a[index] > b[index] ? 1 : -1
}

export async function latestRelease({ signal }: { signal?: AbortSignal } = {}) {
  const response = await fetch(RELEASE_URL, {
    headers: { 'Cache-Control': 'no-cache' },
    signal: signal ? AbortSignal.any([
      signal,
      AbortSignal.timeout(RELEASE_TIMEOUT_MS),
    ]) : AbortSignal.timeout(RELEASE_TIMEOUT_MS),
  })

  if (!response.ok) {
    throw new Error(`GitHub returned HTTP ${response.status}`)
  }

  const release = await response.json() as { tag_name?: unknown }

  if (typeof release.tag_name !== 'string' || !release.tag_name.startsWith('v')) {
    throw new Error('Latest release has no stable version tag')
  }

  const version = release.tag_name.slice(1)
  versionParts({ version })

  return {
    version,
    url: `https://github.com/leonardourci/deslop/releases/download/${release.tag_name}/deslop.tgz`,
  }
}

export function backgroundRelease() {
  const controller = new AbortController()
  let warning: string | undefined
  const current = installedVersion()
  void latestRelease({ signal: controller.signal })
    .then(({ version }) => {
      if (compareVersions({
        left: version,
        right: current,
      }) > 0) {
        warning = `deslop ${version} is available (this repo runs ${current}). Run: deslop upgrade`
      }
    })
    .catch(() => {})

  return {
    warning: () => warning,
    stop: () => controller.abort(),
  }
}
