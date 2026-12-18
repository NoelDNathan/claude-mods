import { test, expect } from 'claude-code/testing'

const PANE = { plugin: 'visor', surface: 'desktop', component: 'Pane', requestId: 'visor', props: { title: 'Visor', isFocused: true, bodyColumns: 160, placement: 'full', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as any

test('input en su pista, sección Ahora y cerrar una sola pestaña', async ($, on) => {
  on('command.register', () => ({ value: { command: 'visor' } }))
  on('tool.register', () => ({ value: { tool: 'x', dispose: async () => {} } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text }) as any)
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('session.messages', () => ({ value: [] }) as any)
  let soltar: () => void = () => {}
  on('tool.call', (_: unknown, e: any) => (e.tool === 'Bash' && e.command.includes('pytest') ? new Promise(r => (soltar = () => r({ result: {} }))) : { result: {} }))
  on('model.complete', () => ({ value: { isAnswered: true, text: '{"titulo":"Saber si se usa Haiku","tipo":"pregunta"}', usage: { input_tokens: 50, output_tokens: 8 } } }) as any)
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: '¿estás usando haiku?' } as any)
  await $.turn.start({ text: '¿estás usando haiku?', turnId: 't1' } as any)
  const prueba = $.tool.call({ tool: 'Bash', command: 'python -m pytest -q', description: 'Pasar las pruebas' } as any)
  for (let i = 0; i < 4; i++) await $.tool.call({ tool: 'Read', file_path: '/x' } as any)

  const ui = await $.ui.mount(PANE)
  await (ui as any).resize({ columns: 110, rows: 20, in: 'timeline' })
  // Pista «Tú» con el mensaje, en el color de las preguntas.
  const tl = JSON.stringify(await ui.drawn({ in: 'timeline' }))
  expect(tl).toContain('Input')
  expect(tl).toContain('#C9A227')
  // Sección Ahora.
  await ui.press({ key: 'lado-a' })
  expect(await ui.find({ text: /Trabajando desde hace/ })).toBeDefined()
  expect(await ui.find({ text: /Pasar las pruebas/ })).toBeDefined()
  expect(await ui.find({ text: /Saber si se usa Haiku/ })).toBeDefined()
  // Dos pestañas y se cierra solo una.
  await ui.press({ key: 'ahora-m-local' }).catch(() => undefined)
  const tareaBtn = (await ui.findAll({ type: 'Button' })).find(b => b.key?.startsWith('ahora-t-'))
  await ui.press({ key: tareaBtn!.key! })
  const tabsX = (await ui.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('tabx-'))
  expect(tabsX.length).toBe(2)
  await ui.press({ key: tabsX[0]!.key! })
  expect((await ui.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('tabx-')).length).toBe(1)
  soltar()
  await prueba
})

test('un mensaje con varias peticiones da varias tareas y los pasos de Claude cuelgan de ellas', async ($, on) => {
  on('command.register', () => ({ value: { command: 'visor' } }))
  on('tool.register', () => ({ value: { tool: 'x', dispose: async () => {} } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text }) as any)
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('session.messages', () => ({ value: [] }) as any)
  on('tool.call', () => ({ result: {} }))
  on('model.complete', (_: unknown, e: any) => ({
    value: String(e.system).includes('Relacionas')
      ? { isAnswered: true, text: '{"1":2}', usage: { input_tokens: 40, output_tokens: 6 } }
      : { isAnswered: true, text: '{"tipo":"mejora","tareas":["Añadir sección «Ahora» al inspector","Permitir cerrar cada pestaña"]}', usage: { input_tokens: 60, output_tokens: 20 } },
  }) as any)
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'añade una sección Ahora y deja cerrar pestañas' } as any)
  await $.turn.start({ text: 'x', turnId: 't1' } as any)
  for (let i = 0; i < 3; i++) await $.tool.call({ tool: 'Read', file_path: '/x' } as any)
  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items: [{ content: 'Botón × en cada pestaña', status: 'in_progress' }] } as any)
  for (let i = 0; i < 4; i++) await $.tool.call({ tool: 'Read', file_path: '/x' } as any)
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Button', text: /Añadir sección «Ahora» al inspector/ })).toBeDefined()
  const cerrar = await ui.find({ type: 'Button', text: /Permitir cerrar cada pestaña/ })
  expect(cerrar).toBeDefined()
  // Los pasos del plan no tienen pista propia: el trabajo sale en «Pasos».
  await (ui as any).resize({ columns: 110, rows: 20, in: 'timeline' })
  const tl = JSON.stringify(await ui.drawn({ in: 'timeline' }))
  expect(tl).not.toContain('Subtareas')
  // El paso de Claude aparece como subtarea, y su pestaña dice de qué petición es parte.
  const paso = (await ui.findAll({ type: 'Button' })).find(b => b.key?.startsWith('ts-'))
  expect(paso).toBeDefined()
  // Un clic resalta; dos seguidos abren.
  await ui.press({ key: paso!.key! })
  await ui.press({ key: paso!.key! })
  expect(await ui.find({ text: /Parte de la petición/ })).toBeDefined()
  expect((await ui.findAll({ type: 'Button' })).some(b => b.key?.startsWith('padre-') && /Permitir cerrar cada pestaña/.test(JSON.stringify(b)))).toBe(true)
})

test('un input que sigue con una tarea no crea otra, y los pasos salen por categoría', async ($, on) => {
  on('command.register', () => ({ value: { command: 'visor' } }))
  on('tool.register', () => ({ value: { tool: 'x', dispose: async () => {} } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text }) as any)
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '', reason: 'answer' }) as any)
  on('session.messages', () => ({ value: [] }) as any)
  on('tool.call', () => ({ result: {} }))
  let n = 0
  on('model.complete', (_: unknown, e: any) => ({
    value: String(e.system).includes('Explicas')
      ? { isAnswered: true, text: '{"titular":"Hecho","peticiones":["hecha"]}', usage: { input_tokens: 40, output_tokens: 6 } }
      : { isAnswered: true, text: n++ === 0 ? '{"tipo":"encargo","tareas":["Añadir la sección Ahora"]}' : '{"tipo":"mejora","tareas":[1]}', usage: { input_tokens: 60, output_tokens: 20 } },
  }) as any)
  const esperar = async () => {
    for (let i = 0; i < 3; i++) await $.tool.call({ tool: 'TodoWrite' } as any)
  }
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'añade una sección Ahora' } as any)
  await $.turn.start({ text: 'x', turnId: 't1' } as any)
  await esperar()
  await $.turn.complete({ turnId: 't1', isAborted: false, answer: 'Hecho.', durationMs: 5, reason: 'answer', text: '' } as any)
  await $.prompt.submit({ text: 'mejora la sección Ahora, que se vea el paso en curso' } as any)
  await $.turn.start({ text: 'y', turnId: 't2' } as any)
  await esperar()
  for (let i = 0; i < 3; i++) await $.tool.call({ tool: 'Read', file_path: `/src/a${i}.ts` } as any)
  await $.tool.call({ tool: 'Edit', file_path: '/src/a0.ts', old_string: 'a', new_string: 'b' } as any)
  await $.tool.call({ tool: 'Bash', command: 'npm test', description: 'Pasar las pruebas' } as any)
  const ui = await $.ui.mount(PANE)
  // Una sola tarea, con los dos inputs.
  expect((await ui.findAll({ type: 'Button', text: /Añadir la sección Ahora/ })).length).toBe(1)
  await (ui as any).resize({ columns: 110, rows: 20, in: 'timeline' })
  const tl = JSON.stringify(await ui.drawn({ in: 'timeline' }))
  expect(tl).toContain('Pasos')
  const filaAhora = (await ui.findAll({ type: 'Button' })).find(b => /Añadir la sección Ahora/.test(JSON.stringify(b)) && b.key?.startsWith('t-'))!.key!
  await ui.press({ key: filaAhora })
  await ui.press({ key: filaAhora })
  expect(await ui.find({ text: /Inputs que la han ido pidiendo/ })).toBeDefined()
  expect(await ui.find({ text: /Qué ha hecho el agente/ })).toBeDefined()
  expect(await ui.find({ text: /Revisar · 3 archivos/ })).toBeDefined()
  expect(await ui.find({ text: /Programar: a0.ts/ })).toBeDefined()
  expect(await ui.find({ text: /Probar: Pasar las pruebas/ })).toBeDefined()
})

test('un clic en un input resalta lo relacionado y apaga lo demás; doble clic lo abre', async ($, on) => {
  on('command.register', () => ({ value: { command: 'visor' } }))
  on('tool.register', () => ({ value: { tool: 'x', dispose: async () => {} } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text }) as any)
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '', reason: 'answer' }) as any)
  on('session.messages', () => ({ value: [] }) as any)
  on('tool.call', () => ({ result: {} }))
  let n = 0
  on('model.complete', (_: unknown, e: any) => ({
    value: String(e.system).includes('Explicas')
      ? { isAnswered: true, text: '{"titular":"Hecho","peticiones":["hecha"]}', usage: { input_tokens: 40, output_tokens: 6 } }
      : { isAnswered: true, text: n++ === 0 ? '{"tipo":"encargo","tareas":["Crear la primera cosa"]}' : '{"tipo":"pregunta","tareas":["Explicar la segunda cosa"]}', usage: { input_tokens: 60, output_tokens: 20 } },
  }) as any)
  const esperar = async () => {
    for (let i = 0; i < 3; i++) await $.tool.call({ tool: 'TodoWrite' } as any)
    await $.tool.call({ tool: 'Read', input: { file_path: '/proyecto/a.ts' } } as any)
  }
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'crea la primera cosa' } as any)
  await $.turn.start({ text: 'x', turnId: 't1' } as any)
  await esperar()
  await $.turn.complete({ turnId: 't1', isAborted: false, answer: 'Hecho.', durationMs: 5, reason: 'answer', text: '' } as any)
  await $.prompt.submit({ text: '¿y la segunda cosa?' } as any)
  await $.turn.start({ text: 'y', turnId: 't2' } as any)
  await esperar()
  await $.turn.complete({ turnId: 't2', isAborted: false, answer: 'Hecho.', durationMs: 5, reason: 'answer', text: '' } as any)
  const ui = await $.ui.mount(PANE)
  await (ui as any).resize({ columns: 110, rows: 20, in: 'timeline' })
  const cajas = (nodo: any, out: any[] = []): any[] => {
    if (nodo && typeof nodo === 'object') {
      if (nodo.type === 'Box' && nodo.props?.backgroundColor) out.push(nodo.props)
      for (const h of nodo.children ?? []) cajas(h, out)
    }
    return out
  }
  const antes = cajas(await ui.drawn({ in: 'timeline' }))
  // El input de la pregunta, en la fila de los inputs, con su color.
  const input = antes.filter(b => b.top >= 2 && b.top <= 3 && b.backgroundColor === '#C9A227').sort((a, b) => b.left - a.left)[0]
  expect(input).toBeDefined()
  expect(antes.some(b => b.backgroundColor === '#7F77DD')).toBe(true)
  await (ui as any).pointer({ type: 'down', x: input.left, y: input.top, button: 'left', in: 'timeline' } as any)
  await (ui as any).pointer({ type: 'up', x: input.left, y: input.top, button: 'left', in: 'timeline' } as any)
  const despues = cajas(await ui.drawn({ in: 'timeline' }))
  // La tarea del primer input se apaga; el input elegido sigue con su color.
  expect(despues.some(b => b.backgroundColor === '#363451')).toBe(true)
  expect(despues.some(b => b.top === input.top && b.backgroundColor === '#C9A227')).toBe(true)
  // Segundo clic seguido: se abre en una pestaña.
  await (ui as any).pointer({ type: 'down', x: input.left, y: input.top, button: 'left', in: 'timeline' } as any)
  await (ui as any).pointer({ type: 'up', x: input.left, y: input.top, button: 'left', in: 'timeline' } as any)
  for (let i = 0; i < 3; i++) await $.tool.call({ tool: 'TodoWrite' } as any)
  expect((await ui.findAll({ type: 'Button' })).some(b => b.key?.startsWith('tabx-'))).toBe(true)
  // Clic en una tarea: se ven su input y su paso; el otro input y el otro paso se apagan.
  const tareas = cajas(await ui.drawn({ in: 'timeline' })).filter(b => b.backgroundColor === '#7F77DD' || b.backgroundColor === '#363451')
  expect(tareas.length).toBe(2)
  await (ui as any).pointer({ type: 'down', x: tareas[0].left, y: tareas[0].top, button: 'left', in: 'timeline' } as any)
  await (ui as any).pointer({ type: 'up', x: tareas[0].left, y: tareas[0].top, button: 'left', in: 'timeline' } as any)
  const ahora = cajas(await ui.drawn({ in: 'timeline' })).map(b => b.backgroundColor)
  expect(ahora.filter(c => c === '#7F77DD').length).toBe(1)
  expect(ahora.filter(c => c === '#4F7BE0' || c === '#C9A227').length).toBe(1)
  expect(ahora.filter(c => c === '#293551' || c === '#4b401e').length).toBe(1)
  expect(ahora.filter(c => c === '#3D8FB8').length).toBe(1)
  expect(ahora.filter(c => c === '#243b46').length).toBe(1)
})

test('en el inspector un clic resalta la tarea y lo suyo, también en la línea de tiempo; un mensaje con dos peticiones da dos tareas', async ($, on) => {
  on('command.register', () => ({ value: { command: 'visor' } }))
  on('tool.register', () => ({ value: { tool: 'x', dispose: async () => {} } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text }) as any)
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '', reason: 'answer' }) as any)
  on('session.messages', () => ({ value: [] }) as any)
  on('tool.call', () => ({ result: {} }))
  on('model.complete', (_: unknown, e: any) => ({
    value: String(e.system).includes('Explicas')
      ? { isAnswered: true, text: '{"titular":"Hecho","peticiones":["hecha","hecha"]}', usage: { input_tokens: 40, output_tokens: 6 } }
      : String(e.system).includes('Relacionas')
        ? { isAnswered: true, text: '{"1":1}', usage: { input_tokens: 40, output_tokens: 6 } }
        : { isAnswered: true, text: '{"tipo":"mejora","peticiones":[{"pide":"mejora la pestaña","tarea":"Mejorar la pestaña de la tarea"},{"pide":"color a los grupos","tarea":"Colorear los grupos del inspector"}]}', usage: { input_tokens: 60, output_tokens: 20 } },
  }) as any)
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'mejora la pestaña y además da color a los grupos' } as any)
  await $.turn.start({ text: 'x', turnId: 't1' } as any)
  for (let i = 0; i < 3; i++) await $.tool.call({ tool: 'TodoWrite' } as any)
  await $.tool.call({ tool: 'Read', input: { file_path: '/proyecto/a.ts' } } as any)
  await $.turn.complete({ turnId: 't1', isAborted: false, answer: 'Hecho.', durationMs: 5, reason: 'answer', text: '' } as any)
  const ui = await $.ui.mount(PANE)
  const filas = (await ui.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('t-'))
  const txt = JSON.stringify(filas)
  expect(txt).toContain('Mejorar la pestaña de la tarea')
  expect(txt).toContain('Colorear los grupos del inspector')
  const otra = filas.find(b => /Colorear/.test(JSON.stringify(b)))!
  const una = filas.find(b => /Mejorar la pestaña/.test(JSON.stringify(b)))!
  await ui.press({ key: una.key! })
  // Un clic no abre nada: resalta esa tarea y apaga la otra.
  expect((await ui.findAll({ type: 'Button' })).some(b => b.key?.startsWith('tabx-'))).toBe(false)
  const tras = (await ui.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('t-'))
  expect((tras.find(b => b.key === otra.key) as any).props?.dimColor).toBe(true)
  expect((tras.find(b => b.key === una.key) as any).props?.dimColor).toBe(false)
  await (ui as any).resize({ columns: 110, rows: 20, in: 'timeline' })
  const tl = JSON.stringify(await ui.drawn({ in: 'timeline' }))
  // Cada tarea del input tiene su barra: la elegida con su color, la otra apagada.
  expect(tl).toContain('#363451')
  expect(tl).toContain('#7F77DD')
  // Un segundo clic seguido la abre en una pestaña, y el resalte sigue.
  await ui.press({ key: una.key! })
  for (let i = 0; i < 3; i++) await $.tool.call({ tool: 'TodoWrite' } as any)
  expect((await ui.findAll({ type: 'Button' })).some(b => b.key?.startsWith('tabx-'))).toBe(true)
  expect(JSON.stringify(await ui.drawn({ in: 'timeline' }))).toContain('#363451')
  // Clic en la otra fila: ahora se apaga la primera.
  await ui.press({ key: otra.key! })
  expect(((await ui.findAll({ type: 'Button' })).find(b => b.key === una.key) as any).props?.dimColor).toBe(true)
})

test('con muchísimos pasos la línea de tiempo se sigue dibujando (props por debajo del límite)', async ($, on) => {
  on('command.register', () => ({ value: { command: 'visor' } }))
  on('tool.register', () => ({ value: { tool: 'x', dispose: async () => {} } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text }) as any)
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '', reason: 'answer' }) as any)
  on('session.messages', () => ({ value: [] }) as any)
  on('tool.call', () => ({ result: {} }))
  on('model.complete', () => ({ value: { isAnswered: true, text: '{"tipo":"encargo","peticiones":[{"pide":"x","tarea":"Hacer una cosa grande"}]}', usage: { input_tokens: 10, output_tokens: 5 } } }) as any)
  await $.session.start({ cwd: '/proyecto', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'haz una cosa grande '.repeat(200) } as any)
  await $.turn.start({ text: 'x', turnId: 't1' } as any)
  for (let i = 0; i < 1200; i++)
    await $.tool.call({ tool: i % 2 ? 'Edit' : 'Read', input: { file_path: `/proyecto/carpeta/muy/larga/archivo-numero-${i}.ts` } } as any)
  const ui = await $.ui.mount(PANE)
  await (ui as any).resize({ columns: 110, rows: 20, in: 'timeline' })
  const tl = JSON.stringify(await ui.drawn({ in: 'timeline' }))
  expect(tl).toContain('Pasos')
  expect(await ui.find({ text: /Hacer una cosa grande/ })).toBeDefined()
})
