import { createJiti } from 'jiti'

const { createConfig } = await createJiti(import.meta.url).import('../mops/index.ts')
export { createConfig }
export default createConfig({
  root: process.cwd(),
  config: process.env.DESLOP_LINT_SETTINGS
    ? JSON.parse(process.env.DESLOP_LINT_SETTINGS)
    : undefined,
})
