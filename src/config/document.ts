import { findNodeAtLocation, parseTree, printParseErrorCode } from 'jsonc-parser'
import type { ParseError } from 'jsonc-parser'
import { configDiagnostics } from './diagnostics.ts'
import type { ConfigScope } from './diagnostics.ts'

export const JSON_INDENT = 2
const JSON_ERRORS: Record<string, string> = {
  InvalidSymbol: 'Remove the unexpected token.',
  InvalidNumberFormat: 'Use a valid JSON number.',
  PropertyNameExpected: 'Use a double-quoted property name.',
  ValueExpected: 'Add a JSON value at this location.',
  ColonExpected: 'Add a colon after the property name.',
  CommaExpected: 'Add a comma between the values.',
  CloseBraceExpected: 'Close the object with }.',
  CloseBracketExpected: 'Close the array with ].',
  EndOfFileExpected: 'Remove text after the complete JSON value.',
  InvalidCommentToken: 'Remove the comment; JSON does not support comments.',
  UnexpectedEndOfComment: 'Remove the unfinished comment; JSON does not support comments.',
  UnexpectedEndOfString: 'Close the string with a double quote.',
  UnexpectedEndOfNumber: 'Complete the number.',
  InvalidUnicode: 'Use four hexadecimal digits after a Unicode escape.',
  InvalidEscapeCharacter: 'Use a valid JSON string escape.',
  InvalidCharacter: 'Escape the control character inside the string.',
}

function location({
  text,
  offset,
}: {
  text: string
  offset: number
}) {
  const before = text.slice(
    0,
    offset,
  )
  const lines = before.split('\n')

  return {
    line: lines.length,
    column: lines.at(-1).length + 1,
  }
}

export function checkDocument({
  text,
  root,
  scope = 'project',
}: {
  text: string
  root: string
  scope?: ConfigScope
}) {
  const parseErrors: ParseError[] = []
  const tree = parseTree(
    text,
    parseErrors,
    {
      disallowComments: true,
      allowTrailingComma: false,
      allowEmptyContent: false,
    },
  )

  if (parseErrors.length) {
    return {
      valid: false,
      text,
      value: undefined,
      errors: parseErrors.map(error => ({
        path: '',
        code: 'JSON',
        message: `Invalid JSON: ${JSON_ERRORS[printParseErrorCode(error.error)] || 'Check the syntax at this location.'}`,
        ...location({
          text,
          offset: error.offset,
        }),
      })),
    }
  }

  const value: unknown = JSON.parse(text)
  const errors = configDiagnostics({
    value,
    root,
    scope,
  }).map(error => {
    const parts = error.path.split('/').slice(1)
      .map(part => part.replace(
        /~1/g,
        '/',
      ).replace(
        /~0/g,
        '~',
      ))
    const node = parts.reduce((
      parent,
      part,
    ) => findNodeAtLocation(
      parent,
      [parent?.type === 'array' ? Number(part) : part],
    ) || parent, tree)

    return {
      ...error,
      ...location({
        text,
        offset: node?.offset || 0,
      }),
    }
  })

  return {
    valid: !errors.length,
    value,
    errors,
    text: `${JSON.stringify(
      value,
      null,
      JSON_INDENT,
    )}\n`,
  }
}
