import type { Linter } from 'eslint'

const chainDepth = 2
const indentation = 2

const rules: Linter.RulesRecord = {
  '@stylistic/list-style': [
    'error',
    {
      overrides: {
        '()': 'off',
        '<>': 'off',
        '{}': { singleLine: { spacing: 'always' } },
        '[]': {
          singleLine: {
            spacing: 'never',
            maxItems: 1,
          },
        },
        CallExpression: {
          singleLine: {
            spacing: 'never',
            maxItems: 1,
          },
        },
        NewExpression: {
          singleLine: {
            spacing: 'never',
            maxItems: 1,
          },
        },
        FunctionDeclaration: {
          singleLine: {
            spacing: 'never',
            maxItems: 1,
          },
        },
        FunctionExpression: {
          singleLine: {
            spacing: 'never',
            maxItems: 1,
          },
        },
        ArrowFunctionExpression: {
          singleLine: {
            spacing: 'never',
            maxItems: 1,
          },
        },
      },
    },
  ],
  '@stylistic/jsx-wrap-multilines': [
    'error',
    {
      declaration: 'parens-new-line',
      assignment: 'parens-new-line',
      return: 'parens-new-line',
      arrow: 'parens-new-line',
      condition: 'parens-new-line',
      logical: 'parens-new-line',
      prop: 'parens-new-line',
    },
  ],
  '@stylistic/quotes': [
    'error',
    'single',
    { avoidEscape: true },
  ],
  '@stylistic/space-infix-ops': 'error',
  '@stylistic/key-spacing': [
    'error',
    {
      beforeColon: false,
      afterColon: true,
    },
  ],
  '@stylistic/comma-spacing': [
    'error',
    {
      before: false,
      after: true,
    },
  ],
  '@stylistic/keyword-spacing': 'error',
  '@stylistic/space-before-blocks': 'error',
  '@stylistic/space-in-parens': [
    'error',
    'never',
  ],
  '@stylistic/type-annotation-spacing': 'error',
  '@stylistic/eol-last': [
    'error',
    'always',
  ],
  '@stylistic/semi': [
    'error',
    'never',
  ],
  '@stylistic/comma-dangle': [
    'error',
    'always-multiline',
  ],
  '@stylistic/indent': [
    'error',
    indentation,
  ],
  '@stylistic/arrow-parens': [
    'error',
    'as-needed',
  ],
  '@stylistic/max-len': [
    'error',
    {
      code: 100,
      ignoreUrls: true,
      ignoreStrings: true,
      ignoreTemplateLiterals: true,
      ignoreRegExpLiterals: true,
      ignoreComments: true,
    },
  ],
  '@stylistic/newline-per-chained-call': [
    'error',
    { ignoreChainWithDepth: chainDepth },
  ],
  '@stylistic/member-delimiter-style': [
    'error',
    {
      multiline: { delimiter: 'none' },
      singleline: {
        delimiter: 'semi',
        requireLast: false,
      },
    },
  ],
  '@stylistic/no-multiple-empty-lines': [
    'error',
    {
      max: 1,
      maxEOF: 0,
      maxBOF: 0,
    },
  ],
  '@stylistic/no-trailing-spaces': 'error',
  '@stylistic/padded-blocks': [
    'error',
    'never',
  ],
  '@stylistic/brace-style': [
    'error',
    '1tbs',
    { allowSingleLine: false },
  ],
  '@stylistic/lines-between-class-members': [
    'error',
    'always',
    { exceptAfterSingleLine: true },
  ],
  '@stylistic/padding-line-between-statements': [
    'error',
    {
      blankLine: 'always',
      prev: '*',
      next: 'return',
    },
    {
      blankLine: 'always',
      prev: '*',
      next: 'multiline-block-like',
    },
    {
      blankLine: 'always',
      prev: 'multiline-block-like',
      next: '*',
    },
    {
      blankLine: 'always',
      prev: 'import',
      next: '*',
    },
    {
      blankLine: 'any',
      prev: 'import',
      next: 'import',
    },
    {
      blankLine: 'any',
      prev: 'case',
      next: '*',
    },
  ],
}

export default rules
