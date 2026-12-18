import { test, expect } from 'claude-code/testing'

const PANE = { plugin: 'visor', surface: 'desktop', component: 'Pane', requestId: 'visor', props: { title: 'Visor', isFocused: true, bodyColumns: 160, placement: 'full', scroll: { offset: 0, bodyRows: 50 }, view: {} } } as any

const arrancar = async ($: any, on: any, pedidos: string[], titulo: string) => {
  on('command.register', () => ({ value: { command: 'visor' } }))
  on('tool.register', () => ({ value: { tool: 'x', dispose: async () => {} } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {} }))
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '', reason: 'answer' }) as any)
  on('session.messages', () => ({ value: [{ role: 'user', text: pedidos[pedidos.length - 1], toolUses: [] }] }) as any)
  on('model.complete', (_: unknown, e: any) => ({
    value: (e.maxTokens ?? 0) <= 450
      ? { isAnswered: true, text: JSON.stringify({ tipo: 'encargo', tareas: [titulo] }), usage: { input_tokens: 50, output_tokens: 8 } }
      : { isAnswered: true, text: '{"titular":"Hecho"}', usage: { input_tokens: 100, output_tokens: 10 } },
  }) as any)
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
}
const esperar = async ($: any) => {
  for (let i = 0; i < 5; i++) await $.tool.call({ tool: 'Read', file_path: '/x' } as any)
}

test('un turno interrumpido no bloquea las tareas de los turnos siguientes', async ($, on) => {
  const pedidos = ['primer encargo']
  await arrancar($, on, pedidos, 'Hacer el primer encargo')
  await $.turn.start({ text: 'a', turnId: 't1' } as any)
  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items: [{ content: 'Paso largo', status: 'in_progress' }] } as any)
  await $.turn.complete({ turnId: 't1', isAborted: true, answer: '', durationMs: 5, reason: 'aborted', text: '' } as any)
  pedidos.push('segundo encargo distinto')
  await $.turn.start({ text: 'b', turnId: 't2' } as any)
  await esperar($)
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Button', text: /Hacer el primer encargo/ })).toBeDefined()
  // El paso del plan queda como subtarea de la primera petición, en espera; el segundo mensaje tiene su propia tarea.
  expect(await ui.find({ type: 'Button', text: /Paso largo/ })).toBeDefined()
  expect((await ui.findAll({ type: 'Button', text: /Hacer el primer encargo/ })).length).toBe(2)
})

test('un título con códigos se descarta y el texto entre <> se conserva', async ($, on) => {
  await arrancar($, on, ['cambia <b>Hola</b> si x<5 y y>3'], 'Revisar la T48')
  await $.turn.start({ text: 'a', turnId: 't1' } as any)
  await esperar($)
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ text: /T48/ })).toBeUndefined()
  expect(await ui.find({ type: 'Button', text: /cambia <b>Hola<\/b> si x<5/ })).toBeDefined()
})
