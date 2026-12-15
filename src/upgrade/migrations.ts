export type Migration = {
  version: string
  run: ({ root }: { root: string }) => string[] | Promise<string[]>
}

export const oldestVersion = '0.3.0'
export const migrations: Migration[] = []
