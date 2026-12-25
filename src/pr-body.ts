import { costLine } from './cost.ts'
import type { RunData } from './types.ts'

const DISPLAY_SHA_LENGTH = 12
const BODY_START = '<!-- deslop:pr-body -->'
const BODY_END = '<!-- deslop:pr-body:end -->'
const BLOCK = /(<!-- deslop:begin -->)[\s\S]*?(<!-- deslop:end -->)/

export const PR_BODY_PROMPT = `The intent above is this PR's body. If it needs edits (a template section is missing, a claim has no evidence line, or text no longer matches the diff), write the full suggested body into the findings file between a line ${BODY_START} and a line ${BODY_END}. Change only the lines that need it and keep everything else verbatim, including file trees, checklists and every HTML comment, since tools may read them. Leave the markers out when the body needs no edit. A claim with no evidence line is also a finding.`
export const PR_TRY_PROMPT = `You may add Evidence lines for what you tried, each ending with "(deslop try)", to the suggested PR body between ${BODY_START} and ${BODY_END} in the findings file; when there is no suggested body yet, start it from the PR body in the intent.`

export function splitPrBody({ findings }: { findings: string }) {
  const blocks = new RegExp(
    '^' + BODY_START + '[ \t]*\\r?\\n([\\s\\S]*?)^' + BODY_END + '[ \\t]*\\r?$',
    'gm',
  )
  let body: string | undefined
  const remaining = findings.replace(
    blocks,
    (
      _,
      content: string,
    ) => {
      const suggestion = content.trim()

      if (suggestion) {
        body = suggestion
      }

      return ''
    },
  )

  return {
    findings: remaining === findings ? findings : remaining.trim(),
    body,
  }
}

function deslopLines({ data }: { data: RunData }) {
  const checks = data.checks.map(check => `${check.name} ${check.ok ? 'pass' : 'fail'}`).join(', ') || 'none run'
  const questions = data.questions?.open
    ? `${data.questions.open} open (${data.questions.blockers} blocker)`
    : 'none open'

  return [
    `checks: ${checks}`,
    `questions: ${questions}`,
    costLine({ cost: data.cost }),
    `run: ${data.id} at ${data.head.slice(
      0,
      DISPLAY_SHA_LENGTH,
    )}, verdict ${data.verdict}`,
  ].join('\n')
}

export function suggestedBody({
  current,
  findings,
  data,
}: {
  current: string
  findings: string
  data: RunData
}) {
  const split = splitPrBody({ findings })
  const dropped = split.body === undefined
    ? []
    : [...current.matchAll(/<!--[\s\S]*?-->/g)]
      .map(([comment]) => comment)
      .filter(comment => !comment.startsWith('<!-- deslop:') && !split.body.includes(comment))
  const body = [
    split.body ?? current,
    ...dropped,
  ].join('\n\n').replace(
    BLOCK,
    (
      _,
      start,
      end,
    ) => `${start}\n${deslopLines({ data })}\n${end}`,
  )

  return {
    findings: split.findings,
    suggestion: body.trim() === current.trim() ? undefined : body,
  }
}
