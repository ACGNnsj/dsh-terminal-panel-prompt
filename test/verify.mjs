// Regression check for dsh-terminal-panel-prompt 2.0.
// Feeds real section texts through the real plugin module with a mock cordis
// ctx (same shape as the shipped 1.x verification). Run: npm test

import assert from 'node:assert/strict'
import { apply } from '../index.js'

// Verbatim from @deepseek-ai/dsh-terminal-panel/lib/index.js:684 (registered
// :696-700 as tool:pty-panel; fixture order is a placeholder no assert uses).
const GUIDANCE = "Terminals you open with terminal_open appear in the user's side panel. The user can watch them and type into them; once the user types into one, you can only read it, and terminal_close then only removes it from your terminal list while its shell and processes keep running for the user. Use visible terminals for long-running processes the user should see, such as dev servers and watchers; keep using bash for short commands whose output you need now. Commands in these terminals run in the session sandbox and cannot request more access; when one is denied permission, run it with bash instead. Never type passwords or one-time codes; ask the user to enter them in the terminal."
const PASSWORD_WARNING = ' Never type passwords or one-time codes; ask the user to enter them in the terminal.'
const GUIDANCE_AFTER_BUILTIN = GUIDANCE.split(PASSWORD_WARNING).join('')

function mockPlugin(config) {
  const handlers = []
  const ctx = {
    on(event, handler) {
      assert.equal(event, 'system-prompt/assemble')
      handlers.push(handler)
    },
  }
  apply(ctx, config)
  return async (assembly) => {
    const run = (i) => (i >= handlers.length ? Promise.resolve(assembly) : handlers[i](assembly, {}, () => run(i + 1)))
    return run(0)
  }
}

function baseAssembly() {
  return {
    sections: [
      { name: 'harness:identity', order: 10, text: 'identity fixture' },
      { name: 'tool:pty-panel', order: 400, text: GUIDANCE },
      { name: 'free-search:engines', order: 500, text: 'Current mode: auto.\nEnabled engines: exa, bing, ddg.' },
    ],
    contexts: [],
    variables: {},
  }
}
const sectionOf = (asm, name) => asm.sections.find((s) => s.name === name)

let passed = 0
const ok = (label) => { passed += 1; console.log(`PASS ${label}`) }

// 1. Built-in default rule (no user config): deletes the password sentence
//    exactly, leaves every other section alone, does not mutate the input.
{
  for (const config of [{}, undefined]) {
    const dispatch = mockPlugin(config)
    const asm = baseAssembly()
    const out = await dispatch(asm)
    assert.equal(sectionOf(out, 'tool:pty-panel').text, GUIDANCE_AFTER_BUILTIN)
    assert.equal(GUIDANCE.length - GUIDANCE_AFTER_BUILTIN.length, PASSWORD_WARNING.length)
    assert.equal(sectionOf(out, 'harness:identity').text, 'identity fixture')
    assert.equal(sectionOf(out, 'free-search:engines').text, 'Current mode: auto.\nEnabled engines: exa, bing, ddg.')
    assert.equal(sectionOf(asm, 'tool:pty-panel').text, GUIDANCE, 'input assembly not mutated')
  }
  ok('1 builtin default deletes password sentence exactly, others untouched')
}

// 2. replace-section on a dynamic section keeps name/order/field set, and
//    the built-in rule still applies to its own section in the same pass.
{
  const dispatch = mockPlugin({
    rules: [{ section: 'free-search:engines', action: 'replace-section', replacement: 'PROTO-REPLACED' }],
  })
  const out = await dispatch(baseAssembly())
  const replaced = sectionOf(out, 'free-search:engines')
  assert.equal(replaced.text, 'PROTO-REPLACED')
  assert.equal(replaced.order, 500)
  assert.deepEqual(Object.keys(replaced).sort(), ['name', 'order', 'text'])
  assert.equal(sectionOf(out, 'tool:pty-panel').text, GUIDANCE_AFTER_BUILTIN)
  ok('2 replace-section preserves order/fields; builtin composes in same pass')
}

// 3. No-hit is a silent no-op: missing section, missing substring, and
//    complete sections are all left alone without throwing.
{
  const dispatch = mockPlugin({
    rules: [
      { section: 'tool:nope', action: 'replace-section', replacement: 'x' },
      { section: 'tool:pty-panel', action: 'remove-substring', find: 'NOT PRESENT XYZ' },
      { section: 'harness:complete', action: 'replace-section', replacement: 'hacked' },
    ],
  })
  const asm = baseAssembly()
  asm.sections.push({ name: 'harness:complete', order: 1, text: 'locked', complete: true })
  const out = await dispatch(asm)
  assert.equal(sectionOf(out, 'harness:identity').text, 'identity fixture')
  assert.equal(sectionOf(out, 'free-search:engines').text, 'Current mode: auto.\nEnabled engines: exa, bing, ddg.')
  assert.equal(sectionOf(out, 'harness:complete').text, 'locked')
  assert.equal(sectionOf(out, 'tool:pty-panel').text, GUIDANCE_AFTER_BUILTIN)
  ok('3 no-hit (missing section/substring/complete) is silent no-op')
}

// 4. Same-section rules apply in config order, each seeing the previous
//    result; reversing the order changes the outcome observably.
{
  const runRules = async (rules) => sectionOf(await mockPlugin({ rules })(baseAssembly()), 'tool:pty-panel').text
  const forward = await runRules([
    { section: 'tool:pty-panel', action: 'replace-substring', find: 'terminal', replacement: 'TERMINALX' },
    { section: 'tool:pty-panel', action: 'remove-substring', find: 'TERMINALX' },
  ])
  assert.ok(!forward.includes('TERMINALX') && !forward.includes('terminal'), 'forward: renamed occurrences then removed')
  const reversed = await runRules([
    { section: 'tool:pty-panel', action: 'remove-substring', find: 'TERMINALX' },
    { section: 'tool:pty-panel', action: 'replace-substring', find: 'terminal', replacement: 'TERMINALX' },
  ])
  assert.ok(reversed.includes('TERMINALX') && !reversed.includes('terminal'), 'reversed: removal misses, rename survives')
  ok('4 same-section rules apply in config order (order observable)')
}

// 5. Empty result is allowed: the section stays in the assembly with
//    text '' (render drops it — withdrawing the section).
{
  const dispatch = mockPlugin({
    rules: [{ section: 'tool:pty-panel', action: 'replace-section', replacement: '' }],
  })
  const out = await dispatch(baseAssembly())
  const s = sectionOf(out, 'tool:pty-panel')
  assert.ok(s, 'section still present in assembly')
  assert.equal(s.text, '')
  ok('5 empty replacement allowed; section kept with empty text')
}

// 6. Malformed config fails at load naming the rule index.
{
  const cases = [
    [{ rules: 'nope' }, /config\.rules must be an array/],
    [{ rules: [{ section: 'x', action: 'bogus', replacement: 'y' }] }, /config\.rules\[0\]: unknown action/],
    [{ rules: [{ section: 'x', action: 'replace-substring', replacement: 'y' }] }, /config\.rules\[0\]: "find" must be a non-empty string/],
    [{ rules: [{ section: 'x', action: 'remove-substring', find: 'a', replacement: 'b' }] }, /config\.rules\[0\]: "replacement" is not accepted/],
    [{ rules: [{ section: 'x', action: 'replace-section', find: 'a', replacement: 'b' }] }, /config\.rules\[0\]: "find" is not used/],
    [{ rules: [{ section: 'x', action: 'replace-section' }] }, /config\.rules\[0\]: "replacement" is required/],
    [{ rules: [{ action: 'replace-section', replacement: 'b' }] }, /config\.rules\[0\]: "section" must be a non-empty string/],
    [{ rules: [{ section: 'x', action: 'replace-substring', find: 'a' }] }, /config\.rules\[0\]: "replacement" is required/],
  ]
  for (const [config, pattern] of cases) {
    assert.throws(() => mockPlugin(config), pattern)
  }
  ok('6 invalid rules fail at load naming the index')
}

// 7. User rules compose after the builtin (builtin already removed the
//    password sentence, so a later rule targeting it is a no-op), and
//    substring replacement is full (every occurrence).
{
  const dispatch = mockPlugin({
    rules: [
      { section: 'tool:pty-panel', action: 'remove-substring', find: PASSWORD_WARNING },
      { section: 'tool:pty-panel', action: 'replace-substring', find: 'terminal', replacement: 'TERMINAL' },
    ],
  })
  const out = await dispatch(baseAssembly())
  const text = sectionOf(out, 'tool:pty-panel').text
  assert.ok(!text.includes('terminal'), 'every lowercase occurrence replaced')
  assert.ok(text.includes('TERMINAL_open') && text.includes('TERMINAL_close'), 'replacement landed inside words too')
  assert.ok(!text.includes('passwords'), 'builtin already removed the sentence')
  ok('7 user rules run after builtin; replacement is full')
}

// 8. Newer hosts resolve `.volatile()` fields to detached references
//    ({ get(), [Symbol.for('cosmokit.volatile.write')]: ... }), not plain
//    arrays. Unwrap them before validating; an empty reference (no user
//    rules configured) means no user rules, builtin still applies.
{
  const volatileRef = (value) => Object.freeze({ get: () => value, [Symbol.for('cosmokit.volatile.write')]: () => {} })
  const dispatch = mockPlugin({
    rules: volatileRef([{ section: 'tool:pty-panel', action: 'replace-substring', find: 'visible terminals', replacement: 'VISIBLE TERMINALS [volatile-test]' }]),
  })
  const viaRef = await dispatch(baseAssembly())
  const t1 = sectionOf(viaRef, 'tool:pty-panel').text
  assert.ok(t1.includes('[volatile-test]'), 'volatile reference unwrapped and rule applied')
  assert.ok(!t1.includes('passwords'), 'builtin still applies alongside volatile user rules')

  const emptyDispatch = mockPlugin({ rules: volatileRef(undefined) })
  const viaEmpty = await emptyDispatch(baseAssembly())
  assert.equal(sectionOf(viaEmpty, 'tool:pty-panel').text, GUIDANCE_AFTER_BUILTIN)
  ok('8 volatile config reference unwrapped; unset reference = no user rules')
}

// 9. Malformed rules inside a volatile reference still fail loudly at load
//    naming the index (unwrapping does not soften validation).
{
  const volatileRef = (value) => Object.freeze({ get: () => value, [Symbol.for('cosmokit.volatile.write')]: () => {} })
  assert.throws(
    () => mockPlugin({ rules: volatileRef([{ section: 'x', action: 'bogus', replacement: 'y' }]) }),
    /config\.rules\[0\]: unknown action/,
  )
  ok('9 malformed rules in volatile reference still throw naming the index')
}

// 10. `.volatile()` references are re-read on every assembly: a settings
//     edit between two calls takes effect without reloading the plugin.
{
  const volatileRef = (get) => Object.freeze({ get, [Symbol.for('cosmokit.volatile.write')]: () => {} })
  let current = []
  const dispatch = mockPlugin({ rules: volatileRef(() => current) })
  const first = await dispatch(baseAssembly())
  assert.equal(sectionOf(first, 'tool:pty-panel').text, GUIDANCE_AFTER_BUILTIN)
  current = [{ section: 'tool:pty-panel', action: 'replace-section', replacement: 'LIVE' }]
  const second = await dispatch(baseAssembly())
  assert.equal(sectionOf(second, 'tool:pty-panel').text, 'LIVE')
  ok('10 volatile rules re-read on every assembly (hot update applies)')
}

// 11. disableBuiltin leaves the terminal password warning in place.
{
  const dispatch = mockPlugin({ disableBuiltin: true })
  const out = await dispatch(baseAssembly())
  assert.equal(sectionOf(out, 'tool:pty-panel').text, GUIDANCE)
  ok('11 disableBuiltin keeps the terminal password warning')
}

// 12. `.volatile()` disableBuiltin is re-read too (settings toggle without reload).
{
  const volatileRef = (get) => Object.freeze({ get, [Symbol.for('cosmokit.volatile.write')]: () => {} })
  let disabled = false
  const dispatch = mockPlugin({ disableBuiltin: volatileRef(() => disabled) })
  const first = await dispatch(baseAssembly())
  assert.equal(sectionOf(first, 'tool:pty-panel').text, GUIDANCE_AFTER_BUILTIN)
  disabled = true
  const second = await dispatch(baseAssembly())
  assert.equal(sectionOf(second, 'tool:pty-panel').text, GUIDANCE)
  ok('12 volatile disableBuiltin re-read on every assembly')
}

console.log(`ALL PASS (${passed}/12 groups)`)
