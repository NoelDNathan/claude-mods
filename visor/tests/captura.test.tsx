import { test, expect } from 'claude-code/testing'

// Lo que se vio en una captura real: turnos que no se cerraban, pasos del plan que desaparecían,
// barras que sumaban otros turnos y tareas viejas reutilizadas.
const PANE = { plugin: 'visor', surface: 'desktop', component: 'Pane', requestId: 'visor', props: { title: 'Visor', isFocused: true, bodyColumns: 160, placement: 'full', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as any

function base(on: any, mensajes: () => { role: string; text: string }[] = () => []) {
  on('command.register', () => ({ value: { command: 'visor' } }))
  on('tool.register', () => ({ value: { tool: 'x', dispose: async () => {} } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text }) as any)
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '', reason: 'answer' }) as any)
  on('session.messages', () => ({ value: mensajes() }) as any)
  on('tool.call', () => ({ result: {} }))
}
const valor = (text: string) => ({ value: { isAnswered: true, text, usage: { input_tokens: 40, output_tokens: 10 } } }) as any
const esperar = async ($: any) => {
  for (let i = 0; i < 4; i++) await $.tool.call({ tool: 'TodoWrite' } as any)
}
const fin = (id: string) => ({ turnId: id, isAborted: false, answer: 'Hecho.', durationMs: 5, reason: 'answer', text: '' }) as any
const filas = async (ui: any, pref = 't-') => (await ui.findAll({ type: 'Button' })).filter((b: any) => b.key?.startsWith(pref)).map((b: any) => String(b.props.label))

test('si se pierde el fin de un turno, el siguiente lo cierra y su mensaje abre una tarea propia', async ($, on) => {
  base(on)
  on('model.complete', (_: unknown, e: any) => {
    if (String(e.system).includes('Explicas')) return valor('{"titular":"Hecho","peticiones":["hecha"]}')
    if (String(e.prompt).includes('botón de ayuda')) return valor('{"tipo":"encargo","peticiones":[{"pide":"botón","tarea":"Añadir un botón de ayuda"}]}')
    return valor('{"tipo":"encargo","peticiones":[{"pide":"menú","tarea":"Rehacer el menú principal"}]}')
  })
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'rehaz el menú principal' } as any)
  await $.turn.start({ text: 'x', turnId: 't1' } as any)
  await esperar($)
  // El fin del turno t1 no llega (el mod se recargó). El usuario escribe y empieza otro turno.
  await $.prompt.submit({ text: 'añade un botón de ayuda' } as any)
  await $.turn.start({ text: 'y', turnId: 't2' } as any)
  await esperar($)
  const ui = await $.ui.mount(PANE)
  const f = await filas(ui)
  expect(f).toContain('Rehacer el menú principal')
  expect(f).toContain('Añadir un botón de ayuda')
  // El turno anterior ya no sale en marcha: queda en Finalizadas.
  const txt = JSON.stringify(await ui.findAll({ type: 'Text' }))
  expect(txt).toMatch(/Finalizadas/)
})

test('al cerrar el turno, los pasos pendientes del plan se dan por hechos y no desaparecen', async ($, on) => {
  base(on)
  on('model.complete', (_: unknown, e: any) => {
    if (String(e.system).includes('Explicas')) return valor('{"titular":"Hecho","peticiones":["hecha"]}')
    return valor('{"tipo":"encargo","peticiones":[{"pide":"pestaña","tarea":"Mejorar la pestaña de la tarea"}]}')
  })
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'mejora la pestaña de la tarea' } as any)
  await $.turn.start({ text: 'x', turnId: 't1' } as any)
  await esperar($)
  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items: [{ content: 'Leer el código', status: 'in_progress' }, { content: 'Rediseñar la pestaña', status: 'pending' }, { content: 'Probar y copiar', status: 'pending' }] } as any)
  await $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', recap: 'Hecho.' } as any)
  await $.turn.complete(fin('t1'))
  await esperar($)
  // El turno siguiente trae otro plan: los pasos del anterior siguen ahí.
  await $.prompt.submit({ text: 'mejora la pestaña de la tarea, un poco más' } as any)
  await $.turn.start({ text: 'y', turnId: 't2' } as any)
  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items: [{ content: 'Otro ajuste', status: 'in_progress' }] } as any)
  await esperar($)
  const ui = await $.ui.mount(PANE)
  // La tarea del primer turno conserva sus tres pasos (antes solo quedaba «Leer el código»).
  expect((await filas(ui)).some((f: string) => /Mejorar la pestaña de la tarea · 3 subtareas/.test(f))).toBe(true)
})

test('la barra de cada turno suma solo los pasos de ese turno', async ($, on) => {
  base(on)
  on('model.complete', (_: unknown, e: any) => {
    if (String(e.system).includes('Explicas')) return valor('{"titular":"Hecho","peticiones":["hecha"]}')
    if (String(e.prompt).includes('sigue')) return valor('{"tipo":"seguir","peticiones":[{"pide":"sigue","tarea":1}]}')
    return valor('{"tipo":"encargo","peticiones":[{"pide":"informe","tarea":"Crear el informe mensual"}]}')
  })
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
  for (const [k, txt, n] of [[1, 'crea el informe mensual', 5], [2, 'sigue con el informe', 1]] as const) {
    await $.prompt.submit({ text: txt } as any)
    await $.turn.start({ text: 'x', turnId: `t${k}` } as any)
    await esperar($)
    await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items: [{ content: `Paso del turno ${k}`, status: 'in_progress' }] } as any)
    for (let i = 0; i < n; i++) await $.tool.call({ tool: 'Bash', input: { command: `echo ${i}`, description: `Orden ${k}.${i}` } } as any)
    await $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', recap: 'Hecho.' } as any)
    await $.turn.complete(fin(`t${k}`))
    await esperar($)
  }
  const ui = await $.ui.mount(PANE)
  const tl = await ui.find({ key: 'timeline' })
  const clips = ((tl as any)?.props?.props?.clips ?? []) as { p: string; tl: number; n: string; a: number }[]
  const tareas = clips.filter(c => c.p === 'items').sort((a, b) => a.a - b.a)
  expect(tareas.length).toBe(2)
  // Cada barra cuenta solo las órdenes de su turno (5 y 1); antes las dos contaban las 6.
  expect(tareas[0]!.tl - tareas[1]!.tl).toBe(4)
})

test('«Arréglalos» se clasifica con lo último que respondió el asistente', async ($, on) => {
  const prompts: string[] = []
  base(on, () => [
    { role: 'user', text: 'revisa el visor' },
    { role: 'assistant', text: 'He encontrado cinco fallos en el visor. ¿Arreglo los cinco hallazgos ahora?' },
    { role: 'user', text: 'Arréglalos' },
  ])
  on('model.complete', (_: unknown, e: any) => {
    if (String(e.system).includes('Lees un mensaje')) prompts.push(String(e.prompt))
    return valor('{"tipo":"encargo","peticiones":[{"pide":"Arréglalos","tarea":"Arreglar los fallos del visor"}]}')
  })
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'Arréglalos' } as any)
  await $.turn.start({ text: 'x', turnId: 't1' } as any)
  await esperar($)
  expect(prompts[0]).toContain('cinco hallazgos')
})

test('un turno guardado que se cerró horas después de su último trabajo se recorta al cargar', async ($, on) => {
  const h0 = Date.UTC(2026, 11, 17, 15, 22)
  const min = 60_000
  const blq = (id: string, pista: string, inicio: number, fin: number, tarea?: string) => ({ id, pista, nombre: id, inicio, fin, estado: 'ok', tools: 0, coste: 0, dec: 0, bugs: 0, tok: { i: 0, o: 0, r: 0, w: 0 }, ...(tarea ? { tarea } : {}) })
  const fin = h0 + 18 * 60 * min
  const guardado = {
    v: 1, sesion: 'ses-1', titulo: 'Prueba', carpeta: '/proyecto', inicio: h0, actividad: fin, usuario: fin, ocupada: false, coste: 0, fases: [], decisiones: [],
    bloques: [blq('turno', 'items', h0, fin, 'turno:a'), blq('cmd', 'terminal', h0 + min, h0 + 4 * min, 'turno:a')],
    tareas: [
      { id: 'turno:a', titulo: 'Arreglar los fallos', estado: 'finalizada', inicio: h0, fin, bloque: 'turno' },
      { id: 'turno:b', titulo: 'Tarea hermana', estado: 'finalizada', inicio: h0, fin },
    ],
    mensajes: [], pasos: [],
  }
  on('command.register', () => ({ value: { command: 'visor' } }))
  on('tool.register', () => ({ value: { tool: 'x', dispose: async () => {} } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'ses-1' }) as any)
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: '/datos' } }) as any)
  on('fs.read', (_: unknown, e: any) => (String(e.path).endsWith('ses-1.json') ? ({ value: JSON.stringify(guardado) } as any) : ({ error: 'no existe' } as any)))
  on('fs.list', () => ({ value: [] }) as any)
  on('session.messages', () => ({ value: [] }) as any)
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount(PANE)
  const tl = await ui.find({ key: 'timeline' })
  const clips = ((tl as any)?.props?.props?.clips ?? []) as { p: string; a: number; b: number | null }[]
  const barra = clips.find(c => c.p === 'items')
  expect(barra).toBeDefined()
  // Acaba con su último comando (4 min), no 18 horas después.
  expect(barra!.b).toBe(h0 + 4 * min)
})
