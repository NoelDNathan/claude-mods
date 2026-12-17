import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'visor',
  component: 'Pane',
  requestId: 'visor',
  props: {
    title: 'Visor',
    isFocused: false,
    bodyColumns: 140,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 50 },
    view: {},
  },
} as const

const arrancar = async ($: any, on: any) => {
  on('command.register', () => ({ value: { command: 'visor' } }))
  on('tool.register', () => ({ value: { tool: 'mcp__visor__registrar_avance', dispose: async () => {} } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {} }))
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
}

test('una tarea declarada aparece en la barra lateral, en cada superficie', async ($, on) => {
  await arrancar($, on)
  const r = await $.tool.call({
    tool: 'mcp__visor__registrar_avance',
    tarea: 'Comprobar el analizador de respuestas',
    estado: 'ejecutando',
    fase: 'Preparación',
    explicacion: { titular: 'El analizador ya entiende respuestas con comas' },
    para_ti: ['Revisar el informe final'],
  } as any)
  expect(String((r as any).result)).toContain('Avance registrado')
  await $.tool.call({ tool: 'Bash', command: 'pytest -q tests' } as any)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ text: /Comprobar el analizador/ })).toBeDefined()
    expect(await ui.find({ text: /Revisar el informe final/ })).toBeDefined()
    await ui.unmount()
  }
})

test('rechaza explicaciones con códigos que hay que recordar', async ($, on) => {
  await arrancar($, on)
  const r = await $.tool.call({
    tool: 'mcp__visor__registrar_avance',
    tarea: 'Arreglar T48',
    estado: 'finalizada',
  } as any)
  expect(String((r as any).result)).toContain('rechazado')
})

test('no da por finalizada una tarea cuya última validación falló', async ($, on) => {
  on('command.register', () => ({ value: { command: 'visor' } }))
  on('tool.register', () => ({ value: { tool: 'mcp__visor__registrar_avance', dispose: async () => {} } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('tool.call', (_: unknown, e: { tool: string; command?: string }) =>
    e.tool === 'Bash' && e.command?.includes('pytest') ? { result: {}, isError: true } : { result: {} },
  )
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'mcp__visor__registrar_avance', tarea: 'Validar el lector', estado: 'ejecutando' } as any)
  await $.tool.call({ tool: 'Bash', command: 'pytest -q' } as any)
  const r = await $.tool.call({ tool: 'mcp__visor__registrar_avance', tarea: 'Validar el lector', estado: 'finalizada' } as any)
  expect(String((r as any).result)).toContain('Validando')
})
