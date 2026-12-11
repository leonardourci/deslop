# Base mop

The `base` mop applies to JavaScript and TypeScript, including JSX, TSX, CommonJS and ES module
extensions. Detection always succeeds. `flatConfig()` returns ESLint flat configuration entries;
`detect({ dependencies })` is the corresponding detection function.

The defaults are `maxLines: 1000`, `comments: 'strict'` and `logging: 'app'`. The file limit counts blank
lines and comments. Explicit `facts.generated` and `facts.data` globs exempt matching files from
the line limit. `facts.tools` permits console logging; tests receive that exception only when they
match an explicit tool glob.
All other rules still apply to files matching these facts.

## Types and names

JavaScript and TypeScript recommended rules apply. TypeScript prohibits `any` and non-null
assertions, requires type-only imports, and permits unused bindings prefixed with `_`.
Declaration identifiers use ASCII letters, digits and underscores, with no leading digit;
property names keep their external spelling.

Bad:

```ts
import { User } from './user.js'
export const load = (value: any) => value!
```

Good:

```ts
import type { User } from './user.js'

export const load = ({ user }: { user: User }) => user
```

## Named APIs and external contracts

Owned functions take one destructured object argument, or no arguments. Inline and named functions
used exclusively as external callbacks retain the caller's signature. Imported APIs, standard
collection callbacks, event handlers, constructors, setters, overrides and structurally identifiable
ESLint rule factories and visitors are external contracts. Imported contextual function types and
classes implementing imported interfaces also retain their contract signatures. An owned object method named `map`
does not grant an exception. These checks use syntax and bindings rather than a TypeScript project.

Bad:

```ts
export const greet = (name: string, title: string) => `${title} ${name}`
```

Good:

```ts
export const greet = ({
  name,
  title,
}: {
  name: string
  title: string
}) => `${title} ${name}`
```

## Formatting

Use single quotes with escaping avoided, no semicolons, two-space indentation, trailing commas
for multiline lists and parentheses only when an arrow parameter needs them. Braces always enclose
control-flow bodies and stay on separate lines. Multiline type members have no delimiter; inline
type members use semicolons. Lists of two or more objects, destructured properties, type members,
interface members, array entries, arguments and parameters put each entry on its own line.
Existing multiline single-entry objects stay expanded.

Separate imports from other statements, add blank lines before returns and around multiline
blocks, and omit padding immediately after a switch case. At most one empty line is allowed;
trailing spaces and padded blocks are forbidden. Class members receive blank lines except after
single-line members. Chained calls beyond depth two break across lines. Code lines allow 100
characters, excluding comments, strings, templates, URLs and regular expressions.

Bad:

```ts
export const options = { first: 1, second: 0 };
export const values = [0, 1];
```

Good:

```ts
export const options = {
  first: 1,
  second: 0,
}
export const values = [
  0,
  1,
]
```

## Control flow and declarations

Nesting depth is one. Avoid `else` after a return, lone nested `if` statements and nested ternaries.
Top-level types and data constants precede function declarations and function-valued constants.
Magic numbers require a name, except `-1`, `0`, `1`, array indexes, default values, numeric literal
types and readonly class properties.

Bad:

```ts
export function available({ enabled }: { enabled: boolean }) {
  if (enabled) {
    return true
  } else {
    return false
  }
}
const capacity = 12
```

Good:

```ts
const capacity = 12

export function available({ enabled }: { enabled: boolean }) {
  return enabled && capacity > 1
}
```

## Imports and barrels

Import the defining module directly. Re-exporting another module is rejected.

Bad:

```ts
export * from './feature.js'
```

Good:

```ts
import { feature } from './feature.js'

export const run = () => feature()
```

## Comments and logging

Strict comments use a line beginning `// KEEP: ` followed by a reason. License notices, preservation
notices, TypeScript reference directives, `@ts-check` and JSDoc type annotations remain available.
`comments: 'off'` permits ordinary comments. ESLint disable/enable and TypeScript ignore/nocheck/expect-error
directives are rejected in both modes, and inline ESLint configuration is disabled.
The existing `deslop/no-em-dash` rule rejects em dashes in strings and comments.

Bad:

```ts
// Explain the obvious.
console.log('loaded')
```

Good:

```ts
// KEEP: The upstream protocol requires this exact spelling.
export const status = 'READY'
```

Application code cannot call raw console methods. Use the application's logger, explicitly classify
command-line tools through `facts.tools`, or select `logging: 'off'`.
