import { test, expect } from 'claude-code/testing'

// Cómo se nombran y se enlazan los turnos que no traen una petición nueva (casos vistos en datos reales).
const PANE = { plugin: 'visor', surface: 'desktop', component: 'Pane', requestId: 'visor', props: { title: 'Visor', isFocused: true, bodyColumns: 160, placement: 'full', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as any

function base(on: any, ultimo: { v: string } = { v: '' }, historia?: { role: string; text: string }[]) {
  on('command.register', () => ({ value: { command: 'visor' } }))
  on('tool.register', () => ({ value: { tool: 'x', dispose: async () => {} } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text }) as any)
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '', reason: 'answer' }) as any)
  on('session.messages', () => ({ value: historia ?? (ultimo.v ? [{ role: 'user', text: ultimo.v }] : []) }) as any)
  on('tool.call', () => ({ result: {} }))
}
const valor = (text: string) => ({ value: { isAnswered: true, text, usage: { input_tokens: 40, output_tokens: 10 } } }) as any
const esperar = async ($: any) => {
  for (let i = 0; i < 4; i++) await $.tool.call({ tool: 'TodoWrite' } as any)
}
const fin = (id: string) => ({ turnId: id, isAborted: false, answer: 'Hecho.', durationMs: 5, reason: 'answer', text: '' }) as any
const filas = async (ui: any): Promise<string[]> => (await ui.findAll({ type: 'Button' })).filter((b: any) => b.key?.startsWith('t-')).map((b: any) => String(b.props.label))
const clasif = (e: any) => String(e.system).includes('Lees un mensaje')

async function primerTurno($: any) {
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'sube el commit a github' } as any)
  await $.turn.start({ text: 'x', turnId: 't1' } as any)
  await esperar($)
  await $.turn.complete(fin('t1'))
  await esperar($)
}
const ENCARGO = '{"tipo":"encargo","peticiones":[{"pide":"sube","tarea":"Subir el commit a GitHub"}]}'

test('«okay vuelve a probar» continúa la tarea anterior en vez de crear otra', async ($, on) => {
  base(on)
  on('model.complete', (_: unknown, e: any) => {
    if (!clasif(e)) return valor('{"titular":"Hecho","peticiones":["hecha"]}')
    if (String(e.prompt).includes('vuelve a probar')) return valor('{"tipo":"seguir","peticiones":[]}')
    return valor(ENCARGO)
  })
  await primerTurno($)
  await $.prompt.submit({ text: 'okay vuelve a probar' } as any)
  await $.turn.start({ text: 'y', turnId: 't2' } as any)
  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items: [{ content: 'Push again', status: 'in_progress' }] } as any)
  await esperar($)
  const ui = await $.ui.mount(PANE)
  const f = await filas(ui)
  expect(f.filter(x => x.startsWith('Subir el commit a GitHub')).length).toBe(1)
  expect(f.some(x => x.includes('vuelve a probar'))).toBe(false)
})

test('el aviso «Something went wrong…» de la app no es un input y sigue la tarea anterior', async ($, on) => {
  const ultimo = { v: '' }
  base(on, ultimo)
  on('model.complete', (_: unknown, e: any) => (clasif(e) ? valor(ENCARGO) : valor('{"titular":"Hecho","peticiones":["hecha"]}')))
  await primerTurno($)
  const aviso = 'Something went wrong while you were working. Please continue from where you left off.'
  ultimo.v = aviso
  await $.prompt.submit({ text: aviso } as any)
  await $.turn.start({ text: 'y', turnId: 't2' } as any)
  await esperar($)
  const ui = await $.ui.mount(PANE)
  const f = await filas(ui)
  expect(f.some(x => /Something went wrong|Seguir tras un aviso/.test(x))).toBe(false)
  expect(f.filter(x => x.startsWith('Subir el commit a GitHub')).length).toBe(1)
  // En la pista «Tú» no aparece.
  const tl = await ui.find({ key: 'timeline' })
  const clips = ((tl as any)?.props?.props?.clips ?? []) as { p: string; n: string }[]
  expect(clips.filter(c => c.p === 'usuario').some(c => c.n.includes('Something went wrong'))).toBe(false)
})

test('un comando solo («/visor») no crea tarea', async ($, on) => {
  base(on)
  on('model.complete', (_: unknown, e: any) => (clasif(e) ? valor(ENCARGO) : valor('{"titular":"Abierto","peticiones":["parcial"]}')))
  await primerTurno($)
  await $.prompt.submit({ text: '/visor' } as any)
  await $.turn.start({ text: 'y', turnId: 't2' } as any)
  await esperar($)
  await $.turn.complete(fin('t2'))
  await esperar($)
  const ui = await $.ui.mount(PANE)
  expect((await filas(ui)).some(x => x.startsWith('/visor'))).toBe(false)
})

test('una pregunta que acaba en trabajo recibe un título de Haiku, no el texto del mensaje', async ($, on) => {
  base(on)
  on('model.complete', (_: unknown, e: any) => {
    if (String(e.system).includes('Pones título')) return valor('{"titulo":"Revisar cómo se ve el visor"}')
    if (!clasif(e)) return valor('{"titular":"Hecho","peticiones":["hecha"]}')
    if (String(e.prompt).includes('analiza')) return valor('{"tipo":"pregunta","peticiones":[]}')
    return valor(ENCARGO)
  })
  await primerTurno($)
  await $.prompt.submit({ text: 'analiza como se ve ahora y dime si está bien' } as any)
  await $.turn.start({ text: 'y', turnId: 't2' } as any)
  await esperar($)
  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items: [{ content: 'Render the visor', status: 'in_progress' }] } as any)
  await esperar($)
  const ui = await $.ui.mount(PANE)
  const f = await filas(ui)
  expect(f.some(x => x.startsWith('Revisar cómo se ve el visor'))).toBe(true)
  expect(f.some(x => x.startsWith('analiza como'))).toBe(false)
})

test('si la clasificación falla una vez, se reintenta', async ($, on) => {
  base(on)
  let n = 0
  on('model.complete', (_: unknown, e: any) => {
    if (!clasif(e)) return valor('{"titular":"Hecho","peticiones":["hecha"]}')
    n++
    if (n === 1) return { value: { isAnswered: false, text: '' } } as any
    return valor('{"tipo":"encargo","peticiones":[{"pide":"súbelo","tarea":"Subir el commit a GitHub"}]}')
  })
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'Súbelo' } as any)
  await $.turn.start({ text: 'x', turnId: 't1' } as any)
  await esperar($)
  const ui = await $.ui.mount(PANE)
  expect(n).toBe(2)
  expect(await filas(ui)).toContain('Subir el commit a GitHub')
})

test('un input dura lo que su turno, no hasta el siguiente mensaje', async ($, on) => {
  base(on)
  on('model.complete', (_: unknown, e: any) => (clasif(e) ? valor(ENCARGO) : valor('{"titular":"Hecho","peticiones":["hecha"]}')))
  await primerTurno($)
  await $.prompt.submit({ text: 'otra cosa más' } as any)
  const ui = await $.ui.mount(PANE)
  const tl = await ui.find({ key: 'timeline' })
  const clips = ((tl as any)?.props?.props?.clips ?? []) as { p: string; n: string; a: number; b: number | null }[]
  const turno = clips.find(c => c.p === 'items')!
  const input = clips.find(c => c.p === 'usuario' && c.n.startsWith('sube'))!
  // Acaba con su turno; antes acababa al llegar «otra cosa más».
  expect(input.b).toBe(turno.b)
})

test('varias peticiones con el mismo trozo literal cuentan como una', async ($, on) => {
  base(on)
  on('model.complete', (_: unknown, e: any) => {
    if (!clasif(e)) return valor('{"titular":"Hecho","peticiones":["hecha"]}')
    if (String(e.prompt).includes('Arréglalo')) return valor('{"tipo":"encargo","peticiones":[{"pide":"Arréglalo","tarea":1},{"pide":"Arréglalo","tarea":"Evitar tareas en comandos"},{"pide":"arréglalo","tarea":"Otra cosa"}]}')
    return valor(ENCARGO)
  })
  await primerTurno($)
  await $.prompt.submit({ text: 'Arréglalo' } as any)
  await $.turn.start({ text: 'y', turnId: 't2' } as any)
  await esperar($)
  const ui = await $.ui.mount(PANE)
  const f = await filas(ui)
  expect(f.some(x => /Evitar tareas|Otra cosa/.test(x))).toBe(false)
})

test('un turno que abre un aviso no repite el último input del usuario', async ($, on) => {
  const ultimo = { v: '' }
  base(on, ultimo)
  on('model.complete', (_: unknown, e: any) => (clasif(e) ? valor(ENCARGO) : valor('{"titular":"Hecho","peticiones":["hecha"]}')))
  await primerTurno($)
  // Acaba una tarea de fondo: empieza un turno sin mensaje nuevo; el último texto del usuario es el de antes.
  ultimo.v = 'sube el commit a github'
  await $.turn.start({ text: 'aviso', turnId: 't2' } as any)
  await esperar($)
  const ui = await $.ui.mount(PANE)
  const tl = await ui.find({ key: 'timeline' })
  const clips = ((tl as any)?.props?.props?.clips ?? []) as { p: string; n: string }[]
  expect(clips.filter(c => c.p === 'usuario').length).toBe(1)
  expect((await filas(ui)).filter(x => x.startsWith('Subir el commit a GitHub')).length).toBe(1)
})

test('una sesión compactada no toma como título el resumen automático', async ($, on) => {
  const RES = 'This session is being continued from a previous conversation that ran out of context. Summary: …'
  base(on, { v: '' }, [{ role: 'user', text: RES }, { role: 'user', text: 'arregla el menú de ajustes' }])
  on('model.complete', (_: unknown, e: any) => (clasif(e) ? valor(ENCARGO) : valor('{"titular":"Hecho","peticiones":["hecha"]}')))
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'sube el commit a github' } as any)
  await $.turn.start({ text: 'x', turnId: 't1' } as any)
  await esperar($)
  const ui = await $.ui.mount(PANE)
  const tl = await ui.find({ key: 'timeline' })
  const clips = ((tl as any)?.props?.props?.clips ?? []) as { sn: string }[]
  expect(clips.length).toBeGreaterThan(0)
  expect(clips.every(c => !c.sn.startsWith('This session'))).toBe(true)
  expect(clips[0]!.sn).toMatch(/^arregla el menú de ajustes/)
})
