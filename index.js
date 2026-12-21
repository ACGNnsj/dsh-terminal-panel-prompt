// dsh-terminal-panel-prompt 2.0 — configurable system-prompt section replacement.
//
// Listens on the `system-prompt/assemble` waterfall and, after downstream
// handlers have composed the assembly, rewrites `sections[].text` according
// to an ordered rule list. The presentation has no text field of its own —
// the final prompt is rendered from sections — so editing text is the whole
// intervention. Contexts and variables are never touched.
//
// Rule model (Wayfinder prompt-replacement, tickets 02/04):
//   { section, action, find?, replacement? }
//   - section: exact section name, case-sensitive.
//   - replace-section:   text := replacement (find unused); other fields kept.
//   - replace-substring: every occurrence of find := replacement.
//   - remove-substring:  every occurrence of find := '' (replacement rejected).
//   - No hit (missing section, missing substring, complete section) is a
//     silent no-op. An empty result is allowed and withdraws the section at
//     render time. Rules apply in array order, each seeing the previous
//     result; the built-in default rule runs before all user rules.
// Matching is on the evaluated, pre-interpolation text. Substring work uses
// split/join so replacement text is literal (no $-pattern surprises) and
// every occurrence is replaced.

const PASSWORD_WARNING = ' Never type passwords or one-time codes; ask the user to enter them in the terminal.'

const BUILTIN_RULES = [
  { section: 'tool:pty-panel', action: 'remove-substring', find: PASSWORD_WARNING },
]

const ACTIONS = new Set(['replace-section', 'replace-substring', 'remove-substring'])

// Newer schemastery resolves `.volatile()` fields to detached references:
// plain frozen objects exposing `get()` and a shared write symbol, rather
// than the underlying value itself. Unwrap that protocol before validating
// so `config.rules` is treated the same way by older and newer hosts. When
// no rules were configured, the reference yields no value; treat that as an
// empty list (with no user config the built-in rule still applies).
function unwrapVolatile(value) {
  if (value !== null && typeof value === 'object' && Symbol.for('cosmokit.volatile.write') in value && typeof value.get === 'function') {
    return value.get()
  }
  return value
}

function unwrapRules(rules) {
  return unwrapVolatile(rules)
}

// The schema is what gives the config a settings surface. `@deepseek-ai/schemastery`
// default-exports the builder (no named `Schema`), so pick whichever shape
// actually has `.object`. A soft import keeps this module importable without a
// host profile around it (e.g. in `npm test`): without a schema the plugin
// still runs on defaults and `apply` still reads the raw config argument.
function pickSchemaBuilder(namespace) {
  if (namespace === null || typeof namespace !== 'object') return null
  for (const candidate of [namespace.Schema, namespace.default?.Schema, namespace.default]) {
    if (candidate !== null && candidate !== undefined && typeof candidate.object === 'function') {
      return candidate
    }
  }
  return null
}

let Schema = null
try {
  Schema = pickSchemaBuilder(await import('@deepseek-ai/schemastery'))
} catch {
  Schema = null
}

export const Config = Schema === null
  ? undefined
  : Schema.object({
      rules: Schema.array(Schema.object({
        section: Schema.string().description('目标 section 的精确名，如 "tool:pty-panel"。'),
        action: Schema.string().description('replace-section | replace-substring | remove-substring。'),
        find: Schema.string().description('replace-substring / remove-substring 时必填的精确子串（非空）。'),
        replacement: Schema.string().description('replace-section / replace-substring 时必填的替换文本（可为空字符串）。'),
      })).description('提示词替换规则，按数组顺序依次应用；内置默认规则（删终端密码提醒句）排在最前。').volatile(),
      disableBuiltin: Schema.boolean().description('关闭内置默认规则（删除终端密码/验证码提醒句）。默认 false，即仍删除；设为 true 保留该安全提醒。').volatile(),
    }).description('通用提示词替换：按 section 名整段替换，或子串替换/删除任意插件的系统提示词。')

// Shape-check user rules at load time and name the offending index. A malformed
// rule is a configuration error, not a no-hit: fail loudly here instead of
// silently shipping a prompt the user did not intend.
export function validateRules(rules) {
  const unwrapped = unwrapRules(rules)
  if (unwrapped === undefined || unwrapped === null) return []
  if (!Array.isArray(unwrapped)) {
    throw new TypeError('dsh-terminal-panel-prompt: config.rules must be an array')
  }
  return unwrapped.map((rule, index) => {
    const at = `dsh-terminal-panel-prompt: config.rules[${index}]`
    if (rule === null || typeof rule !== 'object' || Array.isArray(rule)) {
      throw new TypeError(`${at}: each rule must be an object`)
    }
    const { section, action, find, replacement } = rule
    if (typeof section !== 'string' || section === '') {
      throw new TypeError(`${at}: "section" must be a non-empty string`)
    }
    if (!ACTIONS.has(action)) {
      throw new TypeError(`${at}: unknown action ${JSON.stringify(action)} (expected replace-section | replace-substring | remove-substring)`)
    }
    if (action === 'replace-section') {
      if (find !== undefined) {
        throw new TypeError(`${at}: "find" is not used by replace-section`)
      }
      if (typeof replacement !== 'string') {
        throw new TypeError(`${at}: "replacement" is required for replace-section (use "" to withdraw the section)`)
      }
      return { section, action, replacement }
    }
    if (typeof find !== 'string' || find === '') {
      throw new TypeError(`${at}: "find" must be a non-empty string for ${action}`)
    }
    if (action === 'remove-substring') {
      if (replacement !== undefined) {
        throw new TypeError(`${at}: "replacement" is not accepted by remove-substring (deletion is the action)`)
      }
      return { section, action, find }
    }
    if (typeof replacement !== 'string') {
      throw new TypeError(`${at}: "replacement" is required for replace-substring (use "" to delete the substring)`)
    }
    return { section, action, find, replacement }
  })
}

function applyRuleToText(text, rule) {
  switch (rule.action) {
    case 'replace-section':
      return rule.replacement
    case 'replace-substring':
      return text.split(rule.find).join(rule.replacement)
    case 'remove-substring':
      return text.split(rule.find).join('')
    default:
      // Unreachable: validateRules rejects unknown actions, and the built-in
      // rule is a literal. Kept as a guard, not as control flow.
      throw new TypeError(`dsh-terminal-panel-prompt: unknown action ${JSON.stringify(rule.action)}`)
  }
}

export function applyRules(sections, rules) {
  let result = sections
  for (const rule of rules) {
    result = result.map((section) => {
      if (section.name !== rule.section || section.complete || typeof section.text !== 'string') {
        return section
      }
      const text = applyRuleToText(section.text, rule)
      return text === section.text ? section : { ...section, text }
    })
  }
  return result
}

export const inject = ['systemPrompt']

export function apply(ctx, config) {
  // Fail fast at load for a malformed initial config (named index, as before).
  validateRules(config?.rules)
  ctx.on('system-prompt/assemble', async (assembly, context, next) => {
    const result = await next()
    if (!Array.isArray(result?.sections)) return result
    // `.volatile()` fields are live references: unwrap and validate them on
    // every assembly so settings edits apply without reloading the plugin.
    const builtinDisabled = Boolean(unwrapVolatile(config?.disableBuiltin))
    const rules = [
      ...(builtinDisabled ? [] : BUILTIN_RULES),
      ...validateRules(config?.rules),
    ]
    return { ...result, sections: applyRules(result.sections, rules) }
  })
}
