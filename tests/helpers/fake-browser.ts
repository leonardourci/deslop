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
const fs = require('node:fs');
fs.writeFileSync(process.argv[2], String(process.pid));
fs.writeFileSync(process.argv[2] + '.dir', process.env.DESLOP_TRY_DIR);
let versionRequests = 0;
let ready = false;
http.createServer((request, response) => {
  if (request.url === '/json/version') {
    if (process.argv.includes('--html')) {
      response.end('<h1>not a debugger</h1>');
      return;
    }
    versionRequests += 1;
    if (versionRequests === 1 || process.argv.includes('--never-ready')) {
      response.writeHead(503).end();
      return;
    }
    if (versionRequests === 2) {
      response.end('{"webSocketDebuggerUrl":"http://127.0.0.1/"}');
      return;
    }
    ready = true;
    response.end(JSON.stringify({
      Browser: 'fake',
      webSocketDebuggerUrl: 'ws://' + request.headers.host + '/devtools/browser/fake',
    }));
    return;
  }
  if (!ready || request.url !== '/page') {
    response.writeHead(404).end();
    return;
  }
  response.end('<h1>fake page</h1>');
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
