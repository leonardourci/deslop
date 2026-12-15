import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function writeFakeBrowser({ home }: { home: string }) {
  const script = join(
    home,
    'browser.cjs',
  )
  writeFileSync(
    script,
    `const http = require('node:http');
require('node:fs').writeFileSync(process.argv[2], String(process.pid));
http.createServer((request, response) => {
  response.end(request.url === '/json/version' ? '{"Browser":"fake"}' : '<h1>fake page</h1>');
}).listen(Number(process.env.DESLOP_BROWSER_PORT), '127.0.0.1');`,
  )

  return {
    script,
    pidFile: join(
      home,
      'browser.pid',
    ),
  }
}
