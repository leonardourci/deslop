import type { Rule } from 'eslint'

const callbackNames = new Set([
  'map',
  'flatMap',
  'filter',
  'find',
  'findIndex',
  'findLast',
  'findLastIndex',
  'some',
  'every',
  'reduce',
  'reduceRight',
  'sort',
  'toSorted',
  'forEach',
  'from',
  'then',
  'catch',
  'finally',
  'replace',
  'replaceAll',
  'on',
  'once',
  'addListener',
  'addEventListener',
  'removeEventListener',
  'throws',
  'rejects',
  'test',
  'it',
  'describe',
  'before',
  'after',
  'beforeEach',
  'afterEach',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'queueMicrotask',
  'requestAnimationFrame',
  'createServer',
  'execFile',
  'watch',
  'evaluate',
  'route',
  'send',
])
const functionTypes = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
])
export const asciiNames: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { name: 'Use ASCII letters, digits and underscores for declared name {{name}}.' },
  },
  create(context) {
    return {
      'Program:exit'() {
        const identifiers = new Set(context.sourceCode.scopeManager.scopes
          .flatMap(scope => scope.variables.flatMap(variable => variable.identifiers)))
        identifiers.forEach(identifier => {
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(identifier.name)) {
            context.report({
              node: identifier,
              messageId: 'name',
              data: { name: identifier.name },
            })
          }
        })
      },
    }
  },
}

export const objectParams: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { object: 'Use one destructured object parameter for named arguments.' },
  },
  create(context) {
    return {
      'FunctionDeclaration, FunctionExpression, ArrowFunctionExpression, TSFunctionType, TSMethodSignature, TSCallSignatureDeclaration, TSDeclareFunction, TSConstructorType, TSConstructSignatureDeclaration, TSEmptyBodyFunctionExpression'(node) {
        if (!node.params.length || registeredCallback({
          node,
          source: context.sourceCode,
        }) || externalContract({
          node,
          source: context.sourceCode,
        })) {
          return
        }

        const parameter = node.params[0].type === 'AssignmentPattern'
          ? node.params[0].left : node.params[0]

        if (node.params.length !== 1 || parameter.type !== 'ObjectPattern') {
          context.report({
            node,
            messageId: 'object',
          })
        }
      },
    }
  },
}

export const declarationsBeforeFunctions: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { order: 'Put top-level types and constants before functions.' },
  },
  create(context) {
    return {
      Program(program) {
        const nodes = program.body.map(node => unwrap({ node }))
        const first = nodes.findIndex(node => holdsFunction({ node }))

        if (first < 0) {
          return
        }

        nodes.slice(first + 1).forEach(node => {
          if ([
            'TSTypeAliasDeclaration',
            'TSInterfaceDeclaration',
            'VariableDeclaration',
          ]
            .includes(node.type) && !holdsFunction({ node })) {
            context.report({
              node,
              messageId: 'order',
            })
          }
        })
      },
    }
  },
}

export const noBarrels: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { barrel: 'Import from the defining module instead of adding a barrel export.' },
  },
  create(context) {
    return {
      'ExportAllDeclaration, ExportNamedDeclaration, ExportDefaultDeclaration'(node) {
        const names = node.specifiers?.map(specifier => specifier.local) ?? [node.declaration]
        const forwardsImport = names.some(name => name?.type === 'Identifier' && importedBinding({
          node: name,
          source: context.sourceCode,
        }))

        if (node.source || forwardsImport) {
          context.report({
            node,
            messageId: 'barrel',
          })
        }
      },
    }
  },
}

export const noSuppressions: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: { suppression: 'Lint and TypeScript suppression directives are forbidden.' },
  },
  create(context) {
    return {
      Program() {
        context.sourceCode.getAllComments().forEach(comment => {
          const eslintDirective = /^\s*eslint-(?:disable(?:-(?:next-)?line)?|enable)(?:\s|$)/u
          const typescriptDirective = /^\s*[/*]*\s*@ts-(?:ignore|nocheck|expect-error)/mu

          if (eslintDirective.test(comment.value) || typescriptDirective.test(comment.value)) {
            context.report({
              loc: comment.loc,
              messageId: 'suppression',
            })
          }
        })
      },
    }
  },
}

export const onlyKeepComments: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { comment: 'Use a line comment with KEEP: followed by a reason.' },
  },
  create(context) {
    return {
      Program() {
        context.sourceCode.getAllComments().forEach(comment => {
          const preserved = String(comment.type) === 'Shebang' || /@license\b|@preserve\b|copyright\b|SPDX-License-Identifier:/iu
            .test(comment.value) || /^\s*(?:@ts-check\b|\/\s*<reference\b)/u
            .test(comment.value)
          const typed = comment.type === 'Block'
            && (/@(?:type|typedef|param|returns?|satisfies|implements|extends|property|enum|this|import)\s+\{/u.test(comment.value)
              || /@(?:template|callback)\s+(?:\{[^}]+\}\s*)?[A-Za-z_$][\w$]*|@overload\b/u.test(comment.value))
          const keep = comment.type === 'Line' && /^ KEEP: \S/u.test(comment.value)

          if (!preserved && !typed && !keep) {
            context.report({
              loc: comment.loc,
              messageId: 'comment',
            })
          }
        })
      },
    }
  },
}

export const entriesOnLines: Rule.RuleModule = {
  meta: {
    type: 'layout',
    fixable: 'whitespace',
    schema: [],
    messages: { entries: 'Put each entry and its enclosing delimiter on separate lines.' },
  },
  create(context) {
    const source = context.sourceCode

    const check = ({
      node,
      entries,
      force = false,
    }) => {
      if (!entries.length) {
        return
      }

      const array = node.type === 'ArrayExpression' || node.type === 'ArrayPattern'
      const open = array ? source.getFirstToken(node) : source.getTokenBefore(entries[0])
      const last = entries.at(-1)
      const after = source.getTokenAfter(last)
      const close = array ? source.getLastToken(node) : afterComma({
        source,
        token: after,
      })
      const multiline = entries.length > 1 || (force && open.loc.end.line !== close.loc.start.line)

      if (!multiline) {
        return
      }

      const previous = [
        open,
        ...entries.slice(
          0,
          -1,
        ),
      ]
      const gaps = entries.flatMap((
        entry,
        index,
      ) => {
        const separator = source.getTokenBefore(entry, {
          filter: token => !array || token.value !== '(',
        })
        const start = array ? source.getTokenAfter(separator) : entry

        return start.loc.start.line === previous[index].loc.end.line
          ? [[
            separator.range[1],
            start.range[0],
          ]] : []
      })

      const beforeClose = source.getTokenBefore(close)
      const finalEntryEnd = array ? beforeClose.loc.end.line : last.loc.end.line

      if (finalEntryEnd === close.loc.start.line) {
        gaps.push([
          beforeClose.range[1],
          close.range[0],
        ])
      }

      if (!gaps.length) {
        return
      }

      context.report({
        node,
        messageId: 'entries',
        fix: fixer => gaps.filter(([
          start,
          end,
        ]) => !source.text.slice(
          start,
          end,
        ).trim())
          .map(range => fixer.replaceTextRange(
            range,
            '\n',
          )),
      })
    }

    return {
      'ObjectExpression, ObjectPattern, TSTypeLiteral, TSInterfaceBody'(node) {
        check({
          node,
          entries: node.properties ?? node.members ?? node.body,
          force: true,
        })
      },
      'ArrayExpression, ArrayPattern'(node) {
        check({
          node,
          entries: node.elements.filter(Boolean),
        })
      },
      'FunctionDeclaration, FunctionExpression, ArrowFunctionExpression, TSFunctionType, TSMethodSignature, TSCallSignatureDeclaration, TSDeclareFunction, TSConstructorType, TSConstructSignatureDeclaration, TSEmptyBodyFunctionExpression'(node) {
        check({
          node,
          entries: node.params,
        })
      },
    }
  },
}

export const noEmDash: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { punctuation: 'Replace the em dash with plain punctuation.' },
  },
  create(context) {
    function check(
      node,
      text,
    ) {
      if (/\u2014/u.test(text)) {
        context.report({
          node,
          messageId: 'punctuation',
        })
      }
    }

    return {
      Literal(node) {
        if (typeof node.value === 'string') {
          check(
            node,
            node.value,
          )
        }
      },
      TemplateElement(node) {
        check(
          node,
          node.value.cooked || node.value.raw,
        )
      },
      Program() {
        context.sourceCode.getAllComments().forEach(comment => {
          if (/\u2014/u.test(comment.value)) {
            context.report({
              loc: comment.loc,
              messageId: 'punctuation',
            })
          }
        })
      },
    }
  },
}

const afterComma = ({
  source,
  token,
}) => token.value === ',' ? source.getTokenAfter(token) : token

const unwrap = ({ node }) => node.declaration ?? node
const holdsFunction = ({ node }) => node.type === 'FunctionDeclaration'
  || (node.type === 'VariableDeclaration' && node.declarations.every(item =>
    functionTypes.has(item.init?.type)))
const callName = ({ node }) => node.type === 'Identifier' ? node.name : node.property?.name

const importedCall = ({
  node,
  source,
}) => {
  const root = node.type === 'MemberExpression' ? node.object : node

  if (root.type !== 'Identifier') {
    return false
  }

  return importedBinding({
    node: root,
    source,
  })
}

const externalContract = ({
  node,
  source,
}) => {
  const parent = node.parent

  if (parent.type === 'CallExpression' && parent.arguments.includes(node)) {
    return knownCallback({
      node: parent.callee,
      source,
    })
      || importedCall({
        node: parent.callee,
        source,
      })
  }

  if (parent.type === 'NewExpression') {
    return [
      'Promise',
      'MutationObserver',
      'ResizeObserver',
      'IntersectionObserver',
    ]
      .includes(callName({ node: parent.callee }))
  }

  if (parent.type === 'JSXExpressionContainer' && parent.parent.type === 'JSXAttribute') {
    return /^on[A-Z]/.test(parent.parent.name.name)
  }

  if (parent.type === 'MethodDefinition') {
    return parent.kind === 'constructor' || parent.kind === 'set' || parent.override
      || contextualContract({
        node,
        source,
      })
  }

  return eslintContract({ node }) || contextualContract({
    node,
    source,
  })
}

const binding = ({
  node,
  source,
}) => {
  let scope = source.getScope(node)

  while (scope && !scope.set.has(node.name)) {
    scope = scope.upper
  }

  return scope?.set.get(node.name)
}

const importedBinding = ({
  node,
  source,
}) => binding({
  node,
  source,
})?.defs.some(definition => definition.type === 'ImportBinding') ?? false

const knownCallback = ({
  node,
  source,
}) => {
  if (!callbackNames.has(callName({ node }))) {
    return false
  }

  if (node.type === 'Identifier') {
    return !binding({
      node,
      source,
    })?.defs.length
  }

  const root = node.object
  const definition = root.type === 'Identifier' ? binding({
    node: root,
    source,
  })?.defs[0] : undefined

  return !definition || ![
    'FunctionName',
    'ClassName',
  ].includes(definition.type)
    && definition.node.init?.type !== 'ObjectExpression'
}

const eslintContract = ({ node }) => {
  let ancestor = node.parent

  while (ancestor && !(ancestor.type === 'Property' && ancestor.key.name === 'create'
    && ancestor.parent.properties?.some(property => property.key?.name === 'meta'))) {
    ancestor = ancestor.parent
  }

  return Boolean(ancestor)
}

const registeredCallback = ({
  node,
  source,
}) => {
  const declaration = node.parent.type === 'VariableDeclarator' ? node.parent : node
  const statement = declaration.type === 'VariableDeclarator' ? declaration.parent : declaration

  if (statement.parent.type === 'ExportNamedDeclaration'
    || statement.parent.type === 'ExportDefaultDeclaration') {
    return false
  }

  const reads = source.getDeclaredVariables(declaration)
    .filter(variable => variable.identifiers.includes(declaration.id))
    .flatMap(variable => variable.references.filter(reference => reference.isRead()))

  return reads.length > 0 && reads.every(reference => {
    const identifier = reference.identifier
    const parent = identifier.parent

    return parent.type === 'CallExpression' && parent.arguments.includes(identifier)
      && (knownCallback({
        node: parent.callee,
        source,
      })
        || importedCall({
          node: parent.callee,
          source,
        }))
  })
}

const contextualContract = ({
  node,
  source,
}) => {
  const parent = node.parent
  const annotation = parent.type === 'VariableDeclarator'
    ? parent.id.typeAnnotation?.typeAnnotation : parent.typeAnnotation
  const reference = annotation?.type === 'TSTypeReference' ? annotation.typeName : undefined

  if (reference?.type === 'Identifier') {
    return binding({
      node: reference,
      source,
    })?.defs.some(definition =>
      definition.type === 'ImportBinding') ?? false
  }

  const owner = parent.parent
  const implementation = owner?.type === 'ClassBody'
    ? owner.parent.implements?.some(contract => {
      const identifier = contract.expression

      return identifier.type === 'Identifier' && binding({
        node: identifier,
        source,
      })?.defs
        .some(definition => definition.type === 'ImportBinding')
    }) : false

  return Boolean(implementation)
}
