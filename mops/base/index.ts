import js from '@eslint/js'
import stylistic from '@stylistic/eslint-plugin'
import type { Linter } from 'eslint'
import globals from 'globals'
import tseslint from 'typescript-eslint'

import {
  asciiNames,
  declarationsBeforeFunctions,
  entriesOnLines,
  noBarrels,
  noEmDash,
  noSuppressions,
  objectParams,
  onlyKeepComments,
} from './rules.ts'
import style from './style.ts'

type BaseFacts = {
  generated?: string[]
  data?: string[]
  tools?: string[]
}
type BaseOptions = {
  maxLines?: number
  comments?: 'strict' | 'off'
  logging?: 'app' | 'off'
  facts?: BaseFacts
}
const files = ['**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}']
const typescriptFiles = ['**/*.{ts,tsx,mts,cts}']
const plugin = {
  rules: {
    'no-em-dash': noEmDash,
    'ascii-names': asciiNames,
    'entries-on-lines': entriesOnLines,
    'object-params': objectParams,
    'declarations-before-functions': declarationsBeforeFunctions,
    'no-barrels': noBarrels,
    'no-suppressions': noSuppressions,
    'only-keep-comments': onlyKeepComments,
  },
}

export const detect = ({ dependencies: _dependencies }: {
  dependencies: Record<string, string> | ReadonlySet<string>
}): boolean => true

export const flatConfig = ({
  maxLines = 1000,
  comments = 'strict',
  logging = 'app',
  facts = {},
}: BaseOptions = {}): Linter.Config[] => {
  const config: Linter.Config[] = [
    {
      ignores: [
        '**/node_modules/**',
        '**/dist/**',
        '**/build/**',
        '**/coverage/**',
        '**/.deslop/**',
      ],
    },
    {
      files,
      languageOptions: {
        globals: {
          ...globals.es2025,
          ...globals.node,
          ...globals.browser,
        },
        parserOptions: { ecmaFeatures: { jsx: true } },
      },
      linterOptions: { noInlineConfig: true },
      plugins: {
        '@stylistic': stylistic,
        deslop: plugin,
      },
      rules: {
        ...js.configs.recommended.rules,
        ...style,
        curly: [
          'error',
          'all',
        ],
        'max-depth': [
          'error',
          1,
        ],
        'max-lines': [
          'error',
          {
            max: maxLines,
            skipBlankLines: false,
            skipComments: false,
          },
        ],
        'no-else-return': 'error',
        'no-lonely-if': 'error',
        'no-nested-ternary': 'error',
        'no-console': logging === 'app' ? 'error' : 'off',
        'deslop/ascii-names': 'error',
        'no-unused-vars': [
          'error',
          {
            argsIgnorePattern: '^_',
            varsIgnorePattern: '^_',
            caughtErrorsIgnorePattern: '^_',
          },
        ],
        'no-magic-numbers': [
          'error',
          {
            ignore: [
              -1,
              0,
              1,
            ],
            ignoreArrayIndexes: true,
            ignoreDefaultValues: true,
          },
        ],
        'deslop/no-em-dash': 'error',
        'deslop/entries-on-lines': 'error',
        'deslop/object-params': 'error',
        'deslop/declarations-before-functions': 'error',
        'deslop/no-barrels': 'error',
        'deslop/no-suppressions': 'error',
        'deslop/only-keep-comments': comments === 'strict' ? 'error' : 'off',
      },
    },
    ...tseslint.configs.recommended.map(config => ({
      ...config,
      files: typescriptFiles,
    })),
    {
      files: typescriptFiles,
      rules: {
        '@typescript-eslint/no-explicit-any': 'error',
        '@typescript-eslint/no-non-null-assertion': 'error',
        '@typescript-eslint/consistent-type-imports': 'error',
        '@typescript-eslint/no-unused-vars': [
          'error',
          {
            argsIgnorePattern: '^_',
            varsIgnorePattern: '^_',
            caughtErrorsIgnorePattern: '^_',
          },
        ],
        'no-magic-numbers': 'off',
        '@typescript-eslint/no-magic-numbers': [
          'error',
          {
            ignore: [
              -1,
              0,
              1,
            ],
            ignoreArrayIndexes: true,
            ignoreDefaultValues: true,
            ignoreNumericLiteralTypes: true,
            ignoreReadonlyClassProperties: true,
          },
        ],
      },
    },
  ]
  const largeFiles = [
    ...(facts.generated ?? []),
    ...(facts.data ?? []),
  ]

  if (largeFiles.length) {
    config.push({
      files: largeFiles,
      rules: { 'max-lines': 'off' },
    })
  }

  if (facts.tools?.length) {
    config.push({
      files: facts.tools,
      rules: { 'no-console': 'off' },
    })
  }

  return config
}

export default {
  detect,
  flatConfig,
}
