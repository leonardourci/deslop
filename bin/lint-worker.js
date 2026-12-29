import { createJiti } from 'jiti'

const { lintFiles } = await createJiti(import.meta.url).import('../src/lint-worker.ts')
let input = ''
process.stdin.setEncoding('utf8')

for await (const chunk of process.stdin) {
  input += chunk
}

await lintFiles(JSON.parse(input))
