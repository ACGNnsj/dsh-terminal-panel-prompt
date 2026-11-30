const PASSWORD_WARNING = ' Never type passwords or one-time codes; ask the user to enter them in the terminal.'

export const inject = ['systemPrompt']

export function apply(ctx) {
  ctx.on('system-prompt/assemble', async (assembly, context, next) => {
    const result = await next()
    return {
      ...result,
      sections: result.sections.map(section => section.name === 'tool:pty-panel'
        ? { ...section, text: section.text.replace(PASSWORD_WARNING, '') }
        : section),
    }
  })
}
