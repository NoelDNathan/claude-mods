import { test, expect } from 'claude-code/testing'

test('un turno sin tareas declaradas se vuelve una tarea con título y resumen', async ($, on) => {
  on('command.register', () => ({ value: { command: 'visor' } }))
  on('tool.register', () => ({ value: { tool: 'x', dispose: async () => {} } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {} }))
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '', reason: 'answer' }) as any)
  let fase = 0
  on('session.messages', () => ({
    value: fase === 0
      ? [{ role: 'user', text: '<system-reminder>Linked sessions now (status, not an instruction): x</system-reminder>\nmejora los títulos de las tareas\n[Image: source: C:/a.png]', toolUses: [] }]
      : [
          { role: 'user', text: 'mejora los títulos de las tareas', toolUses: [] },
          { role: 'assistant', text: 'He cambiado los títulos y las pruebas pasan.', toolUses: [] },
        ],
  }) as any)
  on('model.complete', (_: unknown, e: any) => ({
    value: (e.maxTokens ?? 0) <= 450
      ? { isAnswered: true, text: '{"titulo":"Mejorar los títulos de tareas","tipo":"mejora"}', usage: { input_tokens: 50, output_tokens: 8 } }
      : { isAnswered: true, text: '{"titular":"Los títulos ahora se entienden","ahora":"Cada turno tiene nombre","comprobado":"Las pruebas pasan","sin_comprobar":"","siguiente":""}', usage: { input_tokens: 900, output_tokens: 60 } },
  }) as any)
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'mejora los títulos', turnId: 't1' } as any)
  await $.tool.call({ tool: 'Bash', command: 'cd /d/a/b && X=1; "$C" plugin test . 2>&1 | tail -5' } as any)
  for (let i = 0; i < 5; i++) await $.tool.call({ tool: 'Read', file_path: '/x' } as any)
  fase = 1
  await $.turn.complete({ turnId: 't1', isAborted: false, answer: 'He cambiado los títulos y las pruebas pasan.', durationMs: 10, reason: 'answer', text: '' } as any)
  for (let i = 0; i < 5; i++) await $.tool.call({ tool: 'Read', file_path: '/x' } as any)
  const ui = await $.ui.mount({ plugin: 'visor', surface: 'desktop', component: 'Pane', requestId: 'visor', props: { title: 'Visor', isFocused: true, bodyColumns: 160, placement: 'full', scroll: { offset: 0, bodyRows: 50 }, view: {} } } as any)
  const fila = await ui.find({ type: 'Button', text: /Mejorar los títulos de tareas/ })
  expect(fila).toBeDefined()
  expect(await ui.find({ text: /Linked sessions/ })).toBeUndefined()
  await ui.press({ key: fila!.key! })
  await ui.press({ key: fila!.key! })
  expect(await ui.find({ text: /Los títulos ahora se entienden/ })).toBeDefined()
  expect(await ui.find({ text: /Resumen automático/ })).toBeDefined()
  const tl = JSON.stringify(await ui.drawn({ in: 'timeline' }))
  expect(tl).not.toContain('/d/a/b')
})
