import type { Linter } from 'eslint'

export type MopMode = 'auto' | 'on' | 'off'
export type TestLayout = 'specs' | 'colocated' | {
  specs?: string[]
  helpers?: string[]
}
export type MopSettings = {
  facts?: Facts
  mops?: Record<string, MopMode>
  maxLines?: number
  comments?: 'strict' | 'off'
  logging?: 'app' | 'off'
  testLayout?: TestLayout
}
export type Facts = {
  generated?: string[]
  data?: string[]
  tools?: string[]
}
export type PackageContext = {
  root: string
  dependencies: Readonly<Record<string, string>>
}
export type DetectionContext = PackageContext & {
  packages: PackageContext[]
}
export type Mop = {
  detect: ({
    root,
    dependencies,
    packages,
  }: DetectionContext) => boolean
  flatConfig: ({
    maxLines,
    comments,
    logging,
    testLayout,
    facts,
  }: MopSettings & { facts: Facts }) => Linter.Config[]
}
