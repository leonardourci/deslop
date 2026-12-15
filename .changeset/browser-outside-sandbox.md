---
"deslop": minor
---

`ui` try turns on Codex can now drive a browser: set `tryBrowser` to a command that serves the Chrome DevTools Protocol on `$DESLOP_BROWSER_PORT`, and deslop runs it outside Codex's macOS sandbox, hands the agent `DESLOP_BROWSER_URL` and stops it after the turn.
