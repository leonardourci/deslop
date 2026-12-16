---
"deslop": minor
---

Set `tryBrowser` to run a headless browser outside the agent sandbox during `ui` try turns. The command must serve the Chrome DevTools Protocol on `$DESLOP_BROWSER_PORT`. Deslop gives the agent `DESLOP_BROWSER_URL` and stops the browser after the turn.
