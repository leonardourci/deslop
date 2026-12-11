import { createJiti } from 'jiti'

const { createConfig } = await createJiti(import.meta.url).import('../mops/index.ts')
export { createConfig }
export default createConfig({ root: process.cwd() })
