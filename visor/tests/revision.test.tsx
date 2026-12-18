import { test, expect } from 'claude-code/testing'

// Pruebas de los arreglos de la revisión: tareas que se funden mientras tanto, mensajes a mitad de turno
// y subtareas repartidas con el mensaje que toca.
const PANE = { plugin: 'visor', surface: 'desktop', component: 'Pane', requestId: 'visor', props: { title: 'Visor', isFocused: true, bodyColumns: 160, placement: 'full', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as any

type Respuesta = { text: string }
function base(on: any) {
  on('command.register', () => ({ value: { command: 'visor' } }))
  on('tool.register', () => ({ value: { tool: 'x', dispose: async () => {} } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text }) as any)
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '', reason: 'answer' }) as any)
  on('session.messages', () => ({ value: [] }) as any)
  on('tool.call', () => ({ result: {} }))
}
const valor = (r: Respuesta) => ({ value: { isAnswered: true, text: r.text, usage: { input_tokens: 40, output_tokens: 10 } } }) as any
/** Puerta: la respuesta de Haiku no llega hasta que la prueba la abre. */
function puerta() {
  let abrir!: () => void
  const p = new Promise<void>(r => (abrir = r))
  return { p, abrir }
}
const esperar = async ($: any) => {
  for (let i = 0; i < 4; i++) await $.tool.call({ tool: 'TodoWrite' } as any)
}

test('si la clasificación funde la tarea del turno en otra, sus comandos y su resumen pasan a esa tarea', async ($, on) => {
  base(on)
  const clas = puerta()
  const resu = puerta()
  on('model.complete', async (_: unknown, e: any) => {
    const sys = String(e.system)
    if (sys.includes('Explicas')) {
      await resu.p
      return valor({ text: '{"titular":"Seguimos con la lista","peticiones":["hecha"]}' })
    }
    if (String(e.prompt).includes('sigue con la lista')) {
      await clas.p
      return valor({ text: '{"tipo":"seguir","peticiones":[{"pide":"sigue","tarea":1}]}' })
    }
    return valor({ text: '{"tipo":"encargo","peticiones":[{"pide":"haz la lista","tarea":"Hacer la lista de la compra"}]}' })
  })
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'haz la lista de la compra' } as any)
  await $.turn.start({ text: 'x', turnId: 't1' } as any)
  await esperar($)
  await $.turn.complete({ turnId: 't1', isAborted: false, answer: 'Hecha.', durationMs: 5, reason: 'answer', text: '' } as any)
  resu.abrir()
  await esperar($)
  // Segundo mensaje: la clasificación tarda, y entretanto corre un comando y acaba el turno.
  const resu2 = puerta()
  ;(resu as any).p = resu2.p
  await $.prompt.submit({ text: 'sigue con la lista' } as any)
  await $.turn.start({ text: 'y', turnId: 't2' } as any)
  await $.tool.call({ tool: 'Bash', input: { command: 'npm run build', description: 'Compilar' } } as any)
  await $.turn.complete({ turnId: 't2', isAborted: false, answer: 'Seguido.', durationMs: 5, reason: 'answer', text: '' } as any)
  clas.abrir()
  await esperar($)
  resu2.abrir()
  await esperar($)
  const ui = await $.ui.mount(PANE)
  const filas = (await ui.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('t-'))
  // Una sola tarea: la del turno se fundió en la lista.
  expect(filas.length).toBe(1)
  expect(JSON.stringify(filas)).toContain('Hacer la lista de la compra')
  // Al seleccionarla, el comando del segundo turno sigue encendido en la línea de tiempo.
  await ui.press({ key: filas[0]!.key! })
  await (ui as any).resize({ columns: 110, rows: 20, in: 'timeline' })
  const tl = JSON.stringify(await ui.drawn({ in: 'timeline' }))
  expect(tl).toContain('#1D9E75')
  expect(tl).not.toContain('#1b3f33')
  // Y el resumen del segundo turno llegó a la tarea que quedó.
  await ui.press({ key: filas[0]!.key! })
  await esperar($)
  expect(await ui.find({ text: /Seguimos con la lista/ })).toBeDefined()
})

test('un mensaje escrito mientras Claude trabaja suma sus tareas a ese turno y no se pega al siguiente', async ($, on) => {
  base(on)
  on('model.complete', (_: unknown, e: any) => {
    if (String(e.system).includes('Explicas')) return valor({ text: '{"titular":"Hecho","peticiones":["hecha","hecha"]}' })
    if (String(e.prompt).includes('además')) return valor({ text: '{"tipo":"encargo","peticiones":[{"pide":"además","tarea":"Añadir un botón de ayuda"}]}' })
    return valor({ text: '{"tipo":"encargo","peticiones":[{"pide":"menú","tarea":"Rehacer el menú principal"}]}' })
  })
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'rehaz el menú principal' } as any)
  await $.turn.start({ text: 'x', turnId: 't1' } as any)
  await esperar($)
  // A mitad de turno el usuario escribe otra cosa.
  await $.prompt.submit({ text: 'y además un botón de ayuda' } as any)
  await esperar($)
  await $.turn.complete({ turnId: 't1', isAborted: false, answer: 'Hecho.', durationMs: 5, reason: 'answer', text: '' } as any)
  await esperar($)
  // Un aviso automático abre otro turno, sin mensaje nuevo del usuario.
  await $.turn.start({ text: 'aviso', turnId: 't2' } as any)
  await esperar($)
  await $.turn.complete({ turnId: 't2', isAborted: false, answer: 'Visto.', durationMs: 5, reason: 'answer', text: '' } as any)
  await esperar($)
  const ui = await $.ui.mount(PANE)
  const filas = (await ui.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('t-')).map(b => String(b.props.label))
  expect(filas).toContain('Rehacer el menú principal')
  expect(filas).toContain('Añadir un botón de ayuda')
  // El turno del aviso no se queda con el mensaje escrito a mitad del anterior.
  expect(filas.filter(f => f.includes('botón de ayuda')).length).toBe(1)
  expect(filas).toContain('Seguir tras un aviso')
})

test('las subtareas se reparten con el mensaje en curso aunque continúe una tarea anterior', async ($, on) => {
  base(on)
  const prompts: string[] = []
  on('model.complete', (_: unknown, e: any) => {
    const sys = String(e.system)
    if (sys.includes('Relacionas')) {
      prompts.push(String(e.prompt))
      return valor({ text: '{"1":2}' })
    }
    if (sys.includes('Explicas')) return valor({ text: '{"titular":"Hecho","peticiones":["hecha","hecha"]}' })
    if (String(e.prompt).includes('mejora el informe')) return valor({ text: '{"tipo":"mejora","peticiones":[{"pide":"mejora el informe","tarea":1},{"pide":"exporta","tarea":"Exportar el informe a PDF"}]}' })
    return valor({ text: '{"tipo":"encargo","peticiones":[{"pide":"informe","tarea":"Crear el informe mensual"}]}' })
  })
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'crea el informe mensual' } as any)
  await $.turn.start({ text: 'x', turnId: 't1' } as any)
  await esperar($)
  await $.turn.complete({ turnId: 't1', isAborted: false, answer: 'Hecho.', durationMs: 5, reason: 'answer', text: '' } as any)
  await esperar($)
  await $.prompt.submit({ text: 'mejora el informe y exporta a PDF' } as any)
  await $.turn.start({ text: 'y', turnId: 't2' } as any)
  await esperar($)
  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items: [{ content: 'Generar el PDF', status: 'in_progress' }] } as any)
  await esperar($)
  // Haiku recibió el mensaje en curso, no el que creó el informe.
  expect(prompts.length).toBeGreaterThan(0)
  expect(prompts[prompts.length - 1]).toContain('mejora el informe y exporta a PDF')
  expect(prompts[prompts.length - 1]).toContain('Exportar el informe a PDF')
})
