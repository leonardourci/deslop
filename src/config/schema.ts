export type Schema = {
  title?: string
  description?: string
  properties?: Record<string, Schema>
  items?: Schema
  additionalProperties?: Schema | boolean
  [key: string]: unknown
}

const text: Schema = {
  type: 'string',
  pattern: '\\S',
}
const strings: Schema = {
  type: 'array',
  items: text,
}
const MAXIMUM_TIMER_DELAY = 2_147_483_647
const MILLISECONDS_PER_MINUTE = 60_000
const minutes: Schema = {
  type: 'number',
  exclusiveMinimum: 0,
  maximum: MAXIMUM_TIMER_DELAY / MILLISECONDS_PER_MINUTE,
}
const model: Schema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    model: {
      ...text,
      title: 'Model',
      description: 'The model name passed to this provider.',
    },
    effort: {
      ...text,
      title: 'Reasoning effort',
      description: 'The effort value supported by this provider.',
    },
  },
}
const models: Schema = {
  type: 'object',
  additionalProperties: model,
}
const kind: Schema = {
  type: 'object',
  required: [
    'name',
    'match',
    'commands',
    'checks',
  ],
  properties: {
    name: {
      type: 'string',
      title: 'Name',
      description: 'A unique name for this kind of change.',
    },
    match: {
      ...strings,
      minItems: 1,
      title: 'Files',
      description: 'Globs matched in order; the first matching kind owns each file.',
    },
    commands: {
      ...strings,
      title: 'Local commands',
      description: 'Names from commands to run for this kind.',
    },
    checks: {
      ...strings,
      title: 'GitHub checks',
      description: 'Exact check or status names to wait for on the reviewed commit.',
    },
    instructions: {
      ...strings,
      title: 'Instructions',
      description: 'Skills to use; omitted means deslop chooses its built-in skills for the files.',
    },
    ciRequired: {
      type: 'boolean',
      default: false,
      title: 'Needed for the mark',
      description: 'Without these GitHub checks green there is no mark.',
    },
    try: {
      enum: [
        'none',
        'code',
        'ui',
      ],
      default: 'none',
      title: 'Try the change',
      description: 'No trial, a command-line trial, or a browser trial after checks pass.',
    },
  },
}

export const projectSchema: Schema = {
  type: 'object',
  required: [
    'commands',
    'kinds',
  ],
  additionalProperties: false,
  properties: {
    commands: {
      type: 'object',
      additionalProperties: text,
      title: 'Commands',
      description: 'Named shell commands deslop can run locally.',
      'x-deslop-group': 'commands',
    },
    kinds: {
      type: 'array',
      minItems: 1,
      items: kind,
      title: 'Change kinds',
      description: 'Ordered file patterns and the commands, CI checks and skills each needs.',
      'x-deslop-group': 'kinds',
    },
    instructions: {
      type: 'object',
      additionalProperties: {
        anyOf: [
          text,
          { const: false },
        ],
      },
      title: 'Instruction files',
      description: 'Override a skill with a file path, or false to disable it.',
      'x-deslop-group': 'more',
    },
    checkFixAttempts: {
      type: 'integer',
      minimum: 0,
      default: 3,
      title: 'Check repair attempts',
      description: 'How many times an agent may repair failed checks; zero reports failures without repair.',
      'x-deslop-group': 'limits',
    },
    commandTimeoutMinutes: {
      type: 'object',
      additionalProperties: {
        ...minutes,
        default: 15,
      },
      default: {},
      title: 'Command time limits',
      description: 'Awake minutes allowed for each named local command; omitted commands get 15 minutes.',
      'x-deslop-group': 'limits',
    },
    reviewerModels: {
      ...models,
      title: 'Project model preferences',
      description: 'Model and effort per provider; your own preferences take precedence.',
      'x-deslop-group': 'reviewer',
    },
    ciTimeoutMinutes: {
      ...minutes,
      default: 60,
      title: 'GitHub checks time limit',
      description: 'How long to wait for GitHub checks to finish. Time while the computer sleeps does not count.',
      'x-deslop-group': 'limits',
    },
    agentTimeoutMinutes: {
      ...minutes,
      default: 45,
      title: 'Reviewer time limit',
      description: "How long a reviewer may take before it is stopped. Your own setting wins over the project's.",
      'x-deslop-group': 'limits',
    },
    reviewers: {
      type: 'object',
      additionalProperties: {
        type: 'object',
        required: ['command'],
        properties: {
          command: {
            ...strings,
            minItems: 1,
            title: 'Command',
            description: 'Executable and arguments for a custom reviewer.',
          },
          resume: {
            ...strings,
            minItems: 1,
            title: 'Resume command',
            description: 'Executable and arguments for continuing a reviewer session.',
          },
        },
      },
      title: 'Custom reviewers',
      description: 'Commands for custom providers; the person chooses which providers run.',
      'x-deslop-group': 'reviewer',
    },
    publishLocal: {
      type: 'boolean',
      default: false,
      title: "Mark without GitHub's checks",
      description: 'Put the mark on GitHub after the commands on this computer pass. Checks marked as needed for the mark must still be green.',
      'x-deslop-group': 'github',
    },
    lintConfig: {
      ...text,
      title: 'Deslop lint configuration',
      description: 'ESLint config for an additional changed-files pass with automatic fixes, even when project commands or CI already lint.',
      'x-deslop-group': 'more',
    },
    fallbackLint: {
      type: 'boolean',
      default: true,
      title: 'Fallback lint',
      description: 'Use the shipped lint rules when no selected local lint command does the job.',
      'x-deslop-group': 'commands',
    },
    tryNotes: {
      ...text,
      title: 'Trial instructions',
      description: 'Notes for exercising the change with local stand-in values and commands.',
      'x-deslop-group': 'more',
    },
    tryPaths: {
      ...strings,
      default: [],
      title: 'Extra trial paths',
      description: 'Repository-relative paths a trial may read, including ignored build output; secret files stay closed.',
      'x-deslop-group': 'more',
    },
    tryBrowser: {
      ...text,
      title: 'Trial browser command',
      description: 'A browser command that serves DevTools on DESLOP_BROWSER_PORT.',
      'x-deslop-group': 'more',
    },
    reReview: {
      type: 'boolean',
      default: false,
      title: 'Review fixes again',
      description: 'Do one fresh review after the initial review commits fixes.',
      'x-deslop-group': 'reviewer',
    },
    prBody: {
      enum: [
        'suggest',
        'apply',
        'off',
      ],
      default: 'suggest',
      title: 'PR description updates',
      description: 'Suggest a corrected description, apply it after success, or leave it alone.',
      'x-deslop-group': 'github',
    },
    reuseIgnoresNames: {
      ...strings,
      default: [],
      title: 'Ignore file names for reuse',
      description: 'Files that may be renamed within their folder without a new review, as long as their content stays the same.',
      'x-deslop-group': 'more',
    },
    testLayout: {
      anyOf: [
        {
          enum: [
            'specs',
            'colocated',
          ],
        },
        {
          type: 'object',
          additionalProperties: false,
          properties: {
            specs: {
              ...strings,
              minItems: 1,
              title: 'Spec globs',
              description: 'Where behavior specs live.',
            },
            helpers: {
              ...strings,
              minItems: 1,
              title: 'Helper globs',
              description: 'Where test setup helpers live.',
            },
          },
        },
      ],
      default: 'specs',
      title: 'Test layout',
      description: 'Feature specs, colocated tests, or explicit spec/helper globs.',
      'x-deslop-group': 'more',
    },
    mops: {
      type: 'object',
      additionalProperties: false,
      properties: {
        base: {
          enum: [
            'auto',
            'on',
            'off',
          ],
          default: 'auto',
          title: 'Base rules',
          description: 'Activate the base rule stack automatically, explicitly, or turn it off.',
        },
      },
      default: { base: 'auto' },
      title: 'Rule stacks',
      description: 'Whether each available rule stack detects its dependencies or is explicitly enabled or disabled.',
      'x-deslop-group': 'more',
    },
    facts: {
      type: 'object',
      additionalProperties: false,
      properties: {
        generated: {
          ...strings,
          title: 'Generated files',
          description: 'Globs for output maintained by a generator.',
        },
        data: {
          ...strings,
          title: 'Data files',
          description: 'Globs for data rather than application code.',
        },
        tools: {
          ...strings,
          title: 'Operator tools',
          description: 'Globs for scripts and command-line tools.',
        },
      },
      default: {},
      title: 'Repository facts',
      description: 'File classifications used by the rule stacks.',
      'x-deslop-group': 'more',
    },
    maxLines: {
      type: 'integer',
      minimum: 1,
      default: 1000,
      title: 'Maximum file lines',
      description: 'The base stack file-length limit.',
      'x-deslop-group': 'limits',
    },
    comments: {
      enum: [
        'strict',
        'off',
      ],
      default: 'strict',
      title: 'Comment rules',
      description: 'Require comments to explain a necessary reason, or disable this rule.',
      'x-deslop-group': 'more',
    },
    logging: {
      enum: [
        'app',
        'off',
      ],
      default: 'app',
      title: 'Application logging rules',
      description: 'Reject application console logging, or disable this rule.',
      'x-deslop-group': 'more',
    },
  },
}

export const personSchema: Schema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    reviewer: {
      anyOf: [
        text,
        {
          ...strings,
          minItems: 1,
        },
      ],
      title: 'Reviewer',
      description: 'Provider or ordered fallback providers for all projects; omitted means detect the calling agent.',
      'x-deslop-group': 'reviewer',
    },
    reviewerModels: {
      ...models,
      title: 'Personal model preferences',
      description: 'Model and effort per provider for all projects; overrides project preferences.',
      'x-deslop-group': 'reviewer',
    },
    agentTimeoutMinutes: {
      ...minutes,
      title: 'Reviewer time limit',
      description: 'Awake minutes per agent call for all projects; overrides project settings.',
      'x-deslop-group': 'limits',
    },
    prices: {
      type: 'object',
      additionalProperties: {
        type: 'object',
        additionalProperties: false,
        required: [
          'in',
          'cached',
          'out',
        ],
        properties: {
          in: {
            type: 'number',
            minimum: 0,
            title: 'Input',
            description: 'Dollars per million uncached input tokens.',
          },
          cached: {
            type: 'number',
            minimum: 0,
            title: 'Cached input',
            description: 'Dollars per million cached input tokens.',
          },
          out: {
            type: 'number',
            minimum: 0,
            title: 'Output',
            description: 'Dollars per million output tokens.',
          },
        },
      },
      default: {},
      title: 'Model prices',
      description: 'Per-model prices for cost reporting, in dollars per million tokens.',
      'x-deslop-group': 'more',
    },
  },
}
