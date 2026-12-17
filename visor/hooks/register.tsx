// /visor: qué está haciendo Claude, por fases, en una o varias sesiones.
// Cada sesión escribe su propio registro en la carpeta de datos del mod; el
// panel lee los de todas y se refresca cada pocos segundos.
import { atom, read, update } from 'claude-code'
import type { Register, RenderElement } from 'claude-code'

import type {
  Analisis,
  Bloque,
  Decision,
  EstadoBloque,
  EstadoTarea,
  Explicacion,
  Fase,
  Llamada,
  Pestana,
  Pista,
  Registro,
  Tarea,
  Tok,
} from '../types'
import type { ClipP, FaseP, TimelineProps } from './timeline'

const PANE = 'visor'

const tick = atom({ plugin: 'visor', key: 'tick' } as const, 0, { shape: 't1' })
const sel = atom({ plugin: 'visor', key: 'sel' } as const, '', { shape: 's1' })
const faseSel = atom({ plugin: 'visor', key: 'fase' } as const, '', { shape: 'f1' })
const ventana = atom({ plugin: 'visor', key: 'ventana' } as const, 0, { shape: 'v1' })
const menu = atom({ plugin: 'visor', key: 'menu' } as const, '', { shape: 'm1' })
const busca = atom({ plugin: 'visor', key: 'busca' } as const, '', { shape: 'b1' })
const lado = atom({ plugin: 'visor', key: 'lado' } as const, 'tareas', { shape: 'l1' })
const pestanas = atom({ plugin: 'visor', key: 'pestanas' } as const, [], { shape: 'p1' })
const activa = atom({ plugin: 'visor', key: 'activa' } as const, '', { shape: 'a1' })
const modo = atom({ plugin: 'visor', key: 'modo' } as const, 'normal', { shape: 'o1' })
const abiertas = atom({ plugin: 'visor', key: 'abiertas' } as const, [], { shape: 'c1' })
const filtroTool = atom({ plugin: 'visor', key: 'filtroTool' } as const, '', { shape: 'ft1' })
const analisis = atom({ plugin: 'visor', key: 'analisis' } as const, {}, { shape: 'an1' })
const analizando = atom({ plugin: 'visor', key: 'analizando' } as const, '', { shape: 'az1' })
const escrito = atom({ plugin: 'visor', key: 'escrito' } as const, {}, { shape: 'e1' })
const preparada = atom({ plugin: 'visor', key: 'preparada' } as const, '', { shape: 'pr1' })

const H72 = 72 * 3600_000
const H24 = 24 * 3600_000
const VENTANAS: [number, string][] = [
  [0, 'Sin límite'],
  [30, '30 min'],
  [60, '60 min'],
  [180, '3 h'],
  [300, '5 h'],
  [480, '8 h'],
]
const COLORES_SES = ['#7F77DD', '#1D9E75', '#D9901A', '#C2508A', '#378ADD', '#8A9A3B', '#B5653A', '#5C8FA8']
const GRUPOS_TAREA: [EstadoTarea, string][] = [
  ['parati', 'Para ti'],
  ['planeando', 'Planeando'],
  ['espera', 'En espera'],
  ['ejecutando', 'Ejecutándose'],
  ['validando', 'Validando'],
  ['finalizada', 'Finalizadas'],
]
const GRUPOS_DEC: [Decision['estado'], string][] = [
  ['pendiente', 'Pendientes'],
  ['asumida', 'Asumidas por Claude'],
  ['aprobada', 'Aprobadas'],
]
const VALIDACION =
  /\b(pytest|unittest|tox|nox|tsc|vitest|jest|mocha|ruff|mypy|pyright|eslint|cargo (test|check|clippy)|go (test|vet)|dotnet test|mvn (test|verify)|gradle(w)? test|npm (run )?(test|lint|check)|pnpm (run )?(test|lint)|yarn (test|lint)|plugin (validate|test)|make (test|check))\b/i
// Códigos que el usuario tendría que recordar (T48, D2, P1, §8). Solo valen en «Técnico».
const CODIGO = /(^|[\s(«"'¿¡])([A-Z]{1,3}\d{1,4}[A-Za-z]?|§\s?\d+(\.\d+)*)(?=$|[\s).,;:»"'?!])/

// ---------- estado del módulo (se recarga del fichero tras un reinicio del mod) ----------
let reg: Registro | null = null
let dir = ''
let sucio = false
let costeVisto = 0
let otros = new Map<string, Registro>()
let respuestaVista = ''
const enCurso = new Map<string, { bloque?: string; item?: string; t: number; idx: number }>()

function nuevoId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}
const tokVacio = (): Tok => ({ i: 0, o: 0, r: 0, w: 0 })
const corta = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const una = (s: string) => s.replace(/\s+/g, ' ').trim()

function hora(t: number): string {
  const d = new Date(t)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
function fecha(t: number): string {
  const d = new Date(t)
  return `${d.getDate()}/${d.getMonth() + 1} ${hora(t)}`
}
function dur(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min ${s % 60} s`
  return `${Math.floor(m / 60)} h ${m % 60} min`
}
const dinero = (usd: number) => (usd < 0.01 ? '<0,01 $' : `${usd.toFixed(2).replace('.', ',')} $`)
const miles = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))
const colorSes = (id: string) => COLORES_SES[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORES_SES.length]!

async function seguro(f: () => Promise<void> | void): Promise<void> {
  try {
    await f()
  } catch {
    // el visor nunca rompe el trabajo de Claude
  }
}

// ---------- registro propio ----------
function nuevoRegistro(sesion: string, carpeta: string, ahora: number): Registro {
  return {
    v: 1,
    sesion,
    titulo: '',
    carpeta,
    inicio: ahora,
    actividad: ahora,
    usuario: ahora,
    ocupada: false,
    coste: 0,
    fases: [],
    bloques: [],
    tareas: [],
    decisiones: [],
  }
}

const faseActual = (r: Registro) => [...r.fases].reverse().find(f => f.fin === undefined)?.nombre

function abrirFase(r: Registro, nombre: string, t: number) {
  const n = una(nombre)
  if (!n || faseActual(r) === n) return
  for (const f of r.fases) if (f.fin === undefined) f.fin = t
  r.fases.push({ nombre: n, inicio: t })
}

function abrirBloque(r: Registro, pista: Pista, nombre: string, t: number, tarea?: string): Bloque {
  const b: Bloque = {
    id: nuevoId(),
    pista,
    nombre: corta(una(nombre), 120),
    fase: faseActual(r),
    tarea,
    inicio: t,
    estado: 'marcha',
    tools: 0,
    coste: 0,
    tok: tokVacio(),
    dec: 0,
    bugs: 0,
    llamadas: pista === 'items' ? [] : undefined,
  }
  r.bloques.push(b)
  if (r.bloques.length > 3000) r.bloques.splice(0, r.bloques.length - 3000)
  return b
}

function cerrarBloque(b: Bloque | undefined, estado: EstadoBloque, t: number) {
  if (!b || b.fin !== undefined) return
  b.fin = t
  b.estado = estado
}

/** El bloque de Ítems al que se imputan herramientas, tokens y coste. */
function itemAbierto(r: Registro): Bloque | undefined {
  for (let i = r.bloques.length - 1; i >= 0; i--) {
    const b = r.bloques[i]!
    if (b.pista === 'items' && b.fin === undefined) return b
  }
  return undefined
}

function tareaPorTitulo(r: Registro, titulo: string): Tarea | undefined {
  const k = una(titulo).toLowerCase()
  return r.tareas.find(t => t.estado !== 'parati' && t.titulo.toLowerCase() === k)
}

/** Cambia el estado de una tarea y abre o cierra su bloque en la pista Ítems. */
function ponerEstado(r: Registro, t: Tarea, estado: EstadoTarea, ahora: number): string | undefined {
  let nota: string | undefined
  if (estado === 'finalizada') {
    // Corrección evidente: si la última validación de esta tarea falló, no está finalizada.
    const ult = [...r.bloques].reverse().find(b => b.pista === 'validacion' && b.tarea === t.id && b.fin !== undefined)
    if (ult && ult.estado === 'fallo') {
      estado = 'validando'
      nota = `La última validación («${corta(ult.nombre, 60)}») falló a las ${hora(ult.fin!)}; queda en «Validando».`
      t.correccion = nota
    } else t.correccion = undefined
  }
  const activo = (e: EstadoTarea) => e === 'ejecutando' || e === 'validando'
  if (activo(estado) && !(t.bloque && r.bloques.find(b => b.id === t.bloque && b.fin === undefined))) {
    // Una tarea activa desplaza el bloque y la tarea automática del turno.
    if (!t.id.startsWith('turno:')) r.tareas = r.tareas.filter(q => !(q.id.startsWith('turno:') && q.estado === 'ejecutando'))
    for (const b of r.bloques) if (b.pista === 'items' && b.fin === undefined && b.tarea === undefined) cerrarBloque(b, 'ok', ahora)
    t.bloque = abrirBloque(r, 'items', t.titulo, ahora, t.id).id
  }
  if (!activo(estado) && t.bloque) {
    const b = r.bloques.find(x => x.id === t.bloque)
    cerrarBloque(b, estado === 'finalizada' ? 'ok' : 'parado', ahora)
  }
  if (estado === 'finalizada') t.fin = ahora
  t.estado = estado
  return nota
}

async function guardar($: any) {
  if (!reg || !dir || !sucio) return
  sucio = false
  await $.fs.write(`${dir}/sesiones/${reg.sesion}.json`, JSON.stringify(reg))
}

async function cargarOtros($: any) {
  if (!dir) return
  const ahora = Date.now()
  const nuevos = new Map<string, Registro>()
  let lista: { name: string }[] = []
  try {
    lista = (await $.fs.list(`${dir}/sesiones`)) as { name: string }[]
  } catch {
    return
  }
  for (const f of lista) {
    if (!f.name.endsWith('.json')) continue
    const id = f.name.slice(0, -5)
    if (reg && id === reg.sesion) continue
    try {
      const st = await $.fs.stat(`${dir}/sesiones/${f.name}`)
      if (ahora - (st.mtimeMs ?? ahora) > 14 * 24 * 3600_000) continue
      const previo = otros.get(id)
      if (previo && (st.mtimeMs ?? 0) <= previo.actividad && previo.actividad > 0 && (previo as any)._m === st.mtimeMs) {
        nuevos.set(id, previo)
        continue
      }
      const r = JSON.parse(await $.fs.read(`${dir}/sesiones/${f.name}`)) as Registro
      if (r && r.v === 1) {
        ;(r as any)._m = st.mtimeMs
        nuevos.set(id, r)
      }
    } catch {
      // fichero a medio escribir: se lee en la siguiente vuelta
    }
  }
  otros = nuevos
}

function todas(): Registro[] {
  return [...(reg ? [reg] : []), ...otros.values()]
}

const nombreSes = (r: Registro) => `${r.titulo || 'Sesión sin título'} · ${r.carpeta.split(/[\\/]/).filter(Boolean).pop() ?? ''}`

// ---------- explicaciones ----------
function sinCodigos(textos: (string | undefined)[]): string | undefined {
  for (const t of textos) {
    const m = t ? CODIGO.exec(t) : null
    if (m) return m[2]
  }
  return undefined
}

function leerExplicacion(x: Record<string, unknown> | undefined): Explicacion | undefined {
  if (!x || typeof x.titular !== 'string' || !x.titular.trim()) return undefined
  const s = (k: string) => (typeof x[k] === 'string' && (x[k] as string).trim() ? (x[k] as string).trim() : undefined)
  return {
    titular: (x.titular as string).trim(),
    antes: s('antes'),
    ahora: s('ahora'),
    porQue: s('por_que_importa'),
    ejemplo: s('ejemplo'),
    comprobado: s('comprobado'),
    sinComprobar: s('sin_comprobar'),
    siguiente: s('siguiente'),
    porQueAsi: s('por_que_asi'),
    detalle: s('detalle'),
    tecnico: s('tecnico'),
  }
}

const ESTADO_ENTRADA: Record<string, EstadoTarea> = {
  planeando: 'planeando',
  en_espera: 'espera',
  ejecutando: 'ejecutando',
  validando: 'validando',
  finalizada: 'finalizada',
}

// ---------- herramientas: qué objetivo mostrar ----------
/** Lo que escribió el usuario, sin avisos del sistema ni etiquetas internas. */
function legible(t: string): string {
  if (/^\s*\[SYSTEM NOTIFICATION/.test(t)) return ''
  const cmd = /<command-name>\s*([^<]+?)\s*<\/command-name>/.exec(t)?.[1]
  const limpio = una(
    t
      .replace(/<([a-z][\w-]*)>[\s\S]*?<\/\1>/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\[Image[^\]]*\]/g, ' ')
      .replace(/^.*\(status, not an instruction\).*$/gm, ' ')
      .replace(/^(Claude Code sent this note|The user hasn't heard from you|This is an automated)[^\n]*$/gm, ' '),
  )
  return limpio || (cmd ? (cmd.startsWith('/') ? cmd : `/${cmd}`) : '')
}

/** Nombre corto de un comando: el programa y su orden, sin rutas ni variables. */
function nombreComando(c: string): string {
  const trozos = c.split(/&&|\|\||;|\||\n/).map(x => x.trim()).filter(Boolean)
  const util = trozos.find(x => !/^(cd|export|set|echo|source|\.)\b/.test(x) && !/^[A-Za-z_]\w*=\S*$/.test(x) && !/^[A-Za-z_]\w*=("[^"]*"|'[^']*'|\S+)\s*$/.test(x)) ?? trozos[0] ?? c
  const toks = util.replace(/^([A-Za-z_]\w*=("[^"]*"|'[^']*'|\S+)\s+)+/, '').split(/\s+/)
  const palabras: string[] = []
  for (const tk of toks) {
    const limpio = tk.replace(/^["']|["']$/g, '')
    if (!palabras.length) {
      if (limpio.startsWith('$')) continue
      palabras.push(limpio.split(/[\\/]/).pop()!.replace(/\.exe$/i, ''))
      continue
    }
    if (limpio.startsWith('-')) continue
    if (!/^[A-Za-z][\w.:-]*$/.test(limpio) || palabras.length >= 3) break
    palabras.push(limpio)
  }
  return palabras.join(' ') || corta(una(c), 40)
}

function objetivo(e: Record<string, unknown>): string {
  for (const k of ['command', 'file_path', 'path', 'pattern', 'url', 'description', 'query', 'prompt', 'skill', 'title']) {
    const v = e[k]
    if (typeof v === 'string' && v.trim()) return corta(una(v), 160)
  }
  return ''
}

const esComando = (tool: string) => tool === 'Bash' || tool === 'PowerShell'

// ---------- títulos y resúmenes de turnos (Haiku) ----------
const SIN_CODIGOS = 'Nada de códigos internos que haya que recordar (como T48, D2, P1 o §8), ni rutas ni nombres de archivos: nombra las cosas por lo que hacen.'

async function titular($: any, t: Tarea, b: Bloque) {
  await seguro(async () => {
    const res = await $.model.complete({
      model: 'haiku',
      maxTokens: 40,
      system: `Pones título a lo que un usuario pide a un asistente de programación. Responde solo con el título: de 3 a 7 palabras, en español, empezando por un verbo en infinitivo, sin comillas ni punto final. ${SIN_CODIGOS}`,
      prompt: corta(t.pedido ?? t.titulo, 3000),
    })
    if (!res.isAnswered) return
    const titulo = corta(una(String(res.text)).replace(/^["'«]|["'»]$/g, '').replace(/\.$/, ''), 70)
    if (!titulo) return
    t.titulo = titulo
    b.nombre = titulo
    sucio = true
  })
}

async function resumir($: any, t: Tarea, answer: string) {
  await seguro(async () => {
    if (!reg) return
    let respuesta = answer
    if (!respuesta.trim()) {
      const ms = (await $.session.messages()) as { role: string; text: string }[]
      let i = ms.length - 1
      while (i >= 0 && !(ms[i]!.role === 'user' && legible(ms[i]!.text))) i--
      respuesta = ms.slice(i + 1).filter(m => m.role === 'assistant' && m.text.trim()).map(m => m.text).join('\n\n')
    }
    if (!respuesta.trim()) return
    const b = reg.bloques.find(x => x.id === t.bloque)
    const cmds = reg.bloques
      .filter(x => x.pista !== 'items' && b && x.inicio >= b.inicio && x.inicio <= (b.fin ?? Date.now()))
      .map(x => `- ${x.nombre}: ${x.estado === 'ok' ? 'bien' : x.estado === 'fallo' ? 'falló' : x.estado}`)
      .slice(-40)
      .join('\n')
    const res = await $.model.complete({
      model: 'haiku',
      maxTokens: 500,
      system: `Explicas a una persona no técnica qué ha hecho un asistente de programación en un turno. Responde solo con un objeto JSON con estas claves, todas texto breve en español (una o dos frases; cadena vacía si no aplica): "titular" (el resultado en una frase llana), "ahora" (qué cambió o qué se sabe ahora), "comprobado" (qué se probó y salió bien), "sin_comprobar" (qué falta por probar o falló), "siguiente" (qué queda pendiente o qué tiene que decidir la persona). ${SIN_CODIGOS}`,
      prompt: `Lo que pidió la persona:\n${corta(t.pedido ?? t.titulo, 2000)}\n\nComandos que se ejecutaron:\n${cmds || '(ninguno)'}\n\nRespuesta final del asistente:\n${corta(respuesta, 6000)}`,
    })
    if (!res.isAnswered) return
    const m = /\{[\s\S]*\}/.exec(String(res.text))
    if (!m) return
    const j = JSON.parse(m[0]) as Record<string, string>
    const v = (k: string) => (typeof j[k] === 'string' && j[k]!.trim() ? j[k]!.trim() : undefined)
    if (!v('titular')) return
    t.exp = { titular: v('titular')!, ahora: v('ahora'), comprobado: v('comprobado'), sinComprobar: v('sin_comprobar'), siguiente: v('siguiente'), auto: true }
    t.costeResumen = precioHaiku(res.usage)
    sucio = true
  })
}

// ---------- análisis de eficiencia ----------
const precioHaiku = (u: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }) =>
  (u.input_tokens * 1 + u.output_tokens * 5 + (u.cache_read_input_tokens ?? 0) * 0.1 + (u.cache_creation_input_tokens ?? 0) * 1.25) / 1e6

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    // El registro arranca siempre en memoria; la carpeta de datos y el coste son un extra.
    let id = 'local'
    await seguro(async () => {
      id = await $.session.id()
    })
    await seguro(async () => {
      const env = await $.process.hookEnv()
      dir = (env.CLAUDE_PLUGIN_DATA ?? `${$.plugin.root}/../visor-datos`).replace(/\\/g, '/')
    })
    if (!reg || reg.sesion !== id) {
      reg = nuevoRegistro(id, e.cwd, Date.now())
      await seguro(async () => {
        if (dir) reg = JSON.parse(await $.fs.read(`${dir}/sesiones/${id}.json`)) as Registro
      })
    }
    await seguro(async () => {
      costeVisto = (await $.session.usage()).cost?.usd ?? costeVisto
    })
    await seguro(async () => {
      if (!reg) return
      if (reg.titulo.startsWith('<') || /^\W/.test(reg.titulo)) reg.titulo = ''
      if (reg.titulo) return
      const ms = (await $.session.messages()) as { role: string; text: string }[]
      const primero = ms.map(m => (m.role === 'user' ? legible(m.text) : '')).find(t => t && !t.startsWith('/'))
      if (primero) reg.titulo = corta(primero, 60)
      for (const b of reg.bloques) {
        if (b.pista === 'items' && /^Turno/.test(b.nombre)) b.nombre = corta(legible(b.nombre.replace(/^Turno:?\s*/, '')) || 'Seguir tras un aviso', 70)
        if (b.pista !== 'items' && !b.cmd && !b.nombre.startsWith('Subagente') && /[\/=$"]/.test(b.nombre)) {
          b.cmd = b.nombre
          b.nombre = nombreComando(b.nombre)
        }
      }
    })
    sucio = true
    await seguro(() => guardar($))

    await $.command.register({
      name: 'visor',
      description: 'Abre el visor: fases, tareas, comandos, validaciones, decisiones, tiempo y coste de una o varias sesiones',
    })
    await $.tool.register({
      name: 'registrar_avance',
      description: [
        'Declara en el visor del usuario en qué fase y tarea estás y cómo va. Úsala al empezar, validar o terminar cada tarea de un plan, al tomar una decisión que el usuario deba conocer y cuando algo le toque hacer al usuario.',
        'Reglas de la explicación: el titular es una frase llana sobre el resultado. Nada de códigos que el usuario tenga que recordar (T48, D2, P1, §8) en tarea, titular ni resumen: nombra las cosas por lo que hacen ("Avisos con otras palabras") y cita decisiones por su contenido y fecha. Los códigos solo en "tecnico". Si incumples esto, la llamada se rechaza.',
        'Pon un ejemplo cuando cambie un comportamiento. "comprobado" y "sin_comprobar" dicen qué se probó y qué no.',
      ].join(' '),
      inputSchema: {
        type: 'object',
        properties: {
          tarea: { type: 'string', description: 'Nombre descriptivo de la tarea, sin códigos' },
          estado: { type: 'string', enum: Object.keys(ESTADO_ENTRADA) },
          fase: { type: 'string', description: 'Fase del plan a la que pertenece (nombre descriptivo)' },
          explicacion: {
            type: 'object',
            properties: {
              titular: { type: 'string' },
              antes: { type: 'string' },
              ahora: { type: 'string' },
              por_que_importa: { type: 'string' },
              ejemplo: { type: 'string' },
              comprobado: { type: 'string' },
              sin_comprobar: { type: 'string' },
              siguiente: { type: 'string' },
              por_que_asi: { type: 'string' },
              detalle: { type: 'string' },
              tecnico: { type: 'string', description: 'Único sitio donde caben códigos, rutas y nombres internos' },
            },
            required: ['titular'],
          },
          decision: {
            type: 'object',
            properties: {
              texto: { type: 'string' },
              estado: { type: 'string', enum: ['pendiente', 'asumida'] },
              opciones: { type: 'array', items: { type: 'string' } },
              motivo: { type: 'string' },
            },
            required: ['texto', 'estado'],
          },
          para_ti: { type: 'array', items: { type: 'string' }, description: 'Cosas que tiene que hacer el usuario' },
          bug: { type: 'string', description: 'Bug encontrado en esta tarea' },
        },
        required: ['tarea', 'estado'],
      },
      isDeferred: false,
    })

    // Cada 3 s: guarda lo propio, mira si hay una respuesta preparada y, si el visor está abierto, relee las demás sesiones.
    $.clock.every(3000, async () => {
      await seguro(() => guardar($))
      await seguro(async () => {
        if (!reg || !dir) return
        let texto = ''
        try {
          texto = await $.fs.read(`${dir}/respuestas/${reg.sesion}.json`)
        } catch {
          texto = ''
        }
        if (texto !== respuestaVista) {
          respuestaVista = texto
          await update($, preparada, () => texto)
        }
      })
      await seguro(async () => {
        const abierto = (await $.ui.panes()).some(p => (p as { id?: string }).id === PANE)
        if (!abierto) return
        await cargarOtros($)
        await update($, tick, n => n + 1)
      })
    })

    return next(e)
  })

  on('session.end', async ($, e, next) => {
    await seguro(async () => {
      if (!reg) return
      const ahora = Date.now()
      for (const b of reg.bloques) cerrarBloque(b, 'parado', ahora)
      reg.ocupada = false
      sucio = true
      await guardar($)
    })
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    await seguro(() => {
      if (!reg) return
      const ahora = Date.now()
      reg.usuario = ahora
      reg.actividad = ahora
      const txt = legible(e.text)
      if (!reg.titulo && txt && !txt.startsWith('/')) reg.titulo = corta(txt, 60)
      sucio = true
    })
    return next(e)
  }).catch(($, e, next) => next(e))

  // Un turno sin tarea declarada aparece igualmente en la pista Ítems.
  on('turn.start', async ($, e, next) => {
    await seguro(async () => {
      if (!reg || e.agentId) return
      reg.ocupada = true
      reg.actividad = Date.now()
      if (!itemAbierto(reg)) {
        const ultimo = (await $.session.messages().catch(() => [])) as { role: string; text: string }[]
        const u = [...ultimo].reverse().find(m => m.role === 'user' && m.text.trim())
        const pedido = u ? legible(u.text) : ''
        const ahora = Date.now()
        const provisional = pedido ? corta(pedido, 70) : 'Seguir tras un aviso'
        const b = abrirBloque(reg, 'items', provisional, ahora)
        const t: Tarea = { id: `turno:${nuevoId()}`, titulo: provisional, estado: 'ejecutando', fase: faseActual(reg), inicio: ahora, bloque: b.id, pedido: corta(pedido, 4000) }
        reg.tareas.push(t)
        if (pedido) void titular($, t, b)
      }
      sucio = true
    })
    return next(e)
  })

  // Tokens por paso y coste como diferencia de /cost, al bloque de Ítems abierto.
  on('turn.step', async function* ($, e, next) {
    const r = yield* next(e)
    await seguro(async () => {
      if (!reg) return
      const b = itemAbierto(reg)
      const u = r.usage
      if (b && u) {
        b.tok.i += u.input_tokens
        b.tok.o += u.output_tokens
        b.tok.r += u.cache_read_input_tokens ?? 0
        b.tok.w += u.cache_creation_input_tokens ?? 0
        if (!e.agentId) b.ctx = u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
      }
      const total = (await $.session.usage()).cost?.usd
      if (total !== undefined) {
        const delta = Math.max(0, total - costeVisto)
        costeVisto = total
        reg.coste = total
        if (b) b.coste += delta
      }
      reg.actividad = Date.now()
      sucio = true
    })
    return r
  })

  on('turn.complete', async ($, e, next) => {
    const res = await next(e)
    await seguro(async () => {
      if (!reg || e.agentId) return
      const ahora = Date.now()
      reg.ocupada = false
      reg.actividad = ahora
      const delTurno = reg.tareas.filter(t => t.id.startsWith('turno:') && t.estado === 'ejecutando')
      for (const b of reg.bloques) {
        if (b.fin !== undefined) continue
        if (b.pista !== 'items') cerrarBloque(b, e.isAborted ? 'parado' : 'ok', ahora)
        else if (b.tarea === undefined) cerrarBloque(b, e.isAborted ? 'parado' : 'ok', ahora)
      }
      for (const t of delTurno) {
        t.estado = e.isAborted ? 'espera' : 'finalizada'
        t.fin = ahora
        if (!e.isAborted) void resumir($, t, typeof e.answer === 'string' ? e.answer : '')
      }
      sucio = true
      await guardar($)
    })
    return res
  })

  // La herramienta con la que Claude declara fases, tareas, decisiones y lo que toca al usuario.
  on('tool.call', { tool: 'mcp__visor__registrar_avance' }, async ($, e) => {
    const x = e as unknown as Record<string, unknown>
    const texto = (m: string) => ({ result: m })
    if (!reg) return texto('Error: el visor aún no ha arrancado en esta sesión.')
    const tarea = typeof x.tarea === 'string' ? una(x.tarea) : ''
    const estado = ESTADO_ENTRADA[String(x.estado)]
    if (!tarea || !estado) return texto('Error: faltan "tarea" o un "estado" válido.')
    const exp = leerExplicacion(x.explicacion as Record<string, unknown> | undefined)
    const dec = x.decision as { texto?: string; estado?: string; opciones?: string[]; motivo?: string } | undefined
    const paraTi = Array.isArray(x.para_ti) ? (x.para_ti as unknown[]).filter((s): s is string => typeof s === 'string' && !!s.trim()) : []
    const codigo = sinCodigos([
      tarea,
      typeof x.fase === 'string' ? x.fase : undefined,
      exp?.titular,
      exp?.antes,
      exp?.ahora,
      exp?.porQue,
      exp?.ejemplo,
      exp?.comprobado,
      exp?.sinComprobar,
      exp?.siguiente,
      exp?.porQueAsi,
      dec?.texto,
      ...paraTi,
    ])
    if (codigo)
      return texto(
        `Error: rechazado por usar «${codigo}», un código que el usuario tendría que recordar. Reescribe nombrando la cosa por lo que hace (por ejemplo «Avisos con otras palabras») y cita las decisiones por su contenido y fecha. Los códigos solo caben en "tecnico".`,
      )
    const ahora = Date.now()
    if (typeof x.fase === 'string' && x.fase.trim()) abrirFase(reg, x.fase, ahora)
    let t = tareaPorTitulo(reg, tarea)
    if (!t) {
      t = { id: nuevoId(), titulo: tarea, estado: 'planeando', fase: faseActual(reg), inicio: ahora }
      reg.tareas.push(t)
    }
    if (exp) t.exp = exp
    if (typeof x.fase === 'string' && x.fase.trim()) t.fase = una(x.fase)
    const nota = ponerEstado(reg, t, estado, ahora)
    const b = t.bloque ? reg.bloques.find(q => q.id === t!.bloque) : itemAbierto(reg)
    if (dec?.texto) {
      reg.decisiones.push({
        id: nuevoId(),
        texto: dec.texto.trim(),
        estado: dec.estado === 'pendiente' ? 'pendiente' : 'asumida',
        fecha: ahora,
        opciones: Array.isArray(dec.opciones) ? dec.opciones.filter(o => typeof o === 'string').slice(0, 6) : undefined,
        motivo: dec.motivo,
        tarea: t.id,
      })
      if (b) b.dec += 1
    }
    if (typeof x.bug === 'string' && x.bug.trim() && b) b.bugs += 1
    for (const p of paraTi) reg.tareas.push({ id: nuevoId(), titulo: una(p), estado: 'parati', inicio: ahora, fase: faseActual(reg) })
    reg.actividad = ahora
    sucio = true
    await update($, tick, n => n + 1)
    return texto(`Avance registrado: «${tarea}» → ${estado}.${nota ? ` Corrección del visor: ${nota}` : ''}`)
  }).catch(() => ({ result: 'Error: el visor no pudo registrar el avance; sigue con la tarea.' }))

  // Todo lo demás se recoge solo: herramientas, comandos, validaciones, plan y capítulos.
  on('tool.call', async ($, e, next) => {
    const tool = String(e.tool)
    const ahora = Date.now()
    const x = e as unknown as Record<string, unknown>
    await seguro(() => {
      if (!reg) return
      reg.actividad = ahora
      const item = itemAbierto(reg)
      const obj = objetivo(x)
      let bloque: string | undefined
      if (esComando(tool)) {
        const pista: Pista = VALIDACION.test(obj) ? 'validacion' : 'terminal'
        const desc = typeof x.description === 'string' && x.description.trim() ? una(x.description) : ''
        const nb = abrirBloque(reg, pista, desc || (typeof x.command === 'string' ? nombreComando(x.command) : obj) || tool, ahora, item?.tarea)
        nb.cmd = typeof x.command === 'string' ? corta(x.command, 2000) : undefined
        bloque = nb.id
      } else if (tool === 'Agent' || tool === 'Task') {
        const desc = typeof x.description === 'string' && x.description.trim() ? una(x.description) : corta(obj, 60)
        bloque = abrirBloque(reg, 'terminal', `Subagente: ${desc}`, ahora, item?.tarea).id
      }
      let idx = -1
      if (item) {
        item.tools += 1
        item.llamadas ??= []
        item.llamadas.push({ t: ahora, tool: tool.replace(/^mcp__/, ''), obj })
        if (item.llamadas.length > 400) item.llamadas.splice(0, item.llamadas.length - 400)
        idx = item.llamadas.length - 1
      }
      enCurso.set(String(e.tool_use_id), { bloque, item: item?.id, t: ahora, idx })
      // El plan de la app (lista de pasos) sirve de respaldo cuando no hay declaraciones.
      if (tool === 'mcp__ccd_turn__update_plan') plan(reg, x, ahora)
      if (tool === 'mcp__ccd_turn__wrap_up')
        for (const t of reg.tareas) if (t.estado === 'ejecutando' && t.id.startsWith('plan:')) ponerEstado(reg, t, 'finalizada', ahora)
      if (tool === 'mcp__ccd_session__mark_chapter' && typeof x.title === 'string') abrirFase(reg, x.title, ahora)
      sucio = true
    })
    const res = await next(e)
    await seguro(() => {
      if (!reg) return
      const c = enCurso.get(String(e.tool_use_id))
      enCurso.delete(String(e.tool_use_id))
      if (!c) return
      const fin = Date.now()
      const ok = res.deny === undefined && res.isError !== true
      if (c.bloque) {
        const b = reg.bloques.find(q => q.id === c.bloque)
        cerrarBloque(b, res.deny !== undefined ? 'parado' : ok ? 'ok' : 'fallo', fin)
      }
      const it = c.item ? reg.bloques.find(q => q.id === c.item) : undefined
      const ll: Llamada | undefined = it?.llamadas?.[c.idx]
      if (ll && ll.t === c.t) {
        ll.ms = fin - c.t
        ll.ok = ok
      }
      sucio = true
    })
    return res
  }).catch(($, e, next) => next(e))

  // Respuesta preparada desde el visor de otra sesión: se envía desde aquí con un clic del usuario.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const crudo = await read($, preparada)
    if (!crudo) return next(e)
    let r: { texto?: string; decision?: string } = {}
    try {
      r = JSON.parse(crudo)
    } catch {
      return next(e)
    }
    if (!r.texto) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const quitar = async () => {
      await seguro(() => $.fs.remove(`${dir}/respuestas/${reg?.sesion}.json`))
      respuestaVista = ''
      await update($, preparada, () => '')
    }
    return (
      <Box flexDirection="row" gap={1}>
        <Text dimColor>Respuesta preparada en el visor:</Text>
        <Text wrap="truncate-end">«{corta(r.texto, 90)}»</Text>
        <Button
          key="visor-enviar"
          variant="primary"
          label="Enviar"
          onPress={async () => {
            await $.prompt.submit({ text: r.texto!, asUser: true })
            if (reg && r.decision) {
              const d = reg.decisiones.find(q => q.id === r.decision)
              if (d) {
                d.estado = 'aprobada'
                d.respuesta = r.texto
                sucio = true
              }
            }
            await quitar()
          }}
        />
        <Button key="visor-descartar" label="Descartar" onPress={quitar} />
      </Box>
    )
  })

  // Consejos de eficiencia guardados para este proyecto.
  on('prompt.compose', async ($, e, next) => {
    const r = await next(e)
    try {
      const cwd = await $.session.cwd()
      const lista = ((await $.store.get(`consejos/${cwd}`)) as string[] | undefined) ?? []
      if (lista.length === 0) return r
      return {
        ...r,
        sections: [
          ...r.sections,
          { id: 'visor:consejos', scope: 'session' as const, text: `Consejos de eficiencia que el usuario guardó para este proyecto:\n${lista.map(c => `- ${c}`).join('\n')}` },
        ],
      }
    } catch {
      return r
    }
  })

  on('command.run', { command: 'visor' }, async $ => {
    await seguro(() => guardar($))
    await seguro(() => cargarOtros($))
    await $.ui.open({ id: PANE, title: 'Visor', placement: 'full' } as Parameters<typeof $.ui.open>[0])
    return { text: 'Visor abierto.' }
  })

  // Clics que llegan desde la línea temporal.
  on('ui.message', async ($, e, next) => {
    const d = e.data as { tipo?: string; id?: string; ses?: string; n?: string } | null
    if (!d || typeof d !== 'object') return next(e)
    if (d.tipo === 'fase' && typeof d.n === 'string') {
      const actual = await read($, faseSel)
      await update($, faseSel, () => (actual === d.n ? '' : d.n!))
      await update($, ventana, () => 0)
      return {}
    }
    if (d.tipo === 'abrir' && typeof d.id === 'string' && typeof d.ses === 'string') {
      const r = todas().find(q => q.sesion === d.ses)
      const b = r?.bloques.find(q => q.id === d.id)
      if (b) {
        const t = b.tarea ? r!.tareas.find(q => q.id === b.tarea) : undefined
        await abrirPestana($, t && b.pista === 'items' ? { tipo: 'tarea', id: t.id, ses: d.ses, nombre: t.titulo } : { tipo: 'bloque', id: b.id, ses: d.ses, nombre: b.nombre })
      }
      return {}
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    await read($, tick)
    return dibujar($, e)
  })
}

// ---------- plan de la app como respaldo ----------
function plan(r: Registro, x: Record<string, unknown>, ahora: number) {
  const deApp: Record<string, EstadoTarea> = { pending: 'espera', in_progress: 'ejecutando', completed: 'finalizada' }
  const propias = () => r.tareas.filter(t => t.id.startsWith('plan:') && t.estado !== 'parati')
  if (Array.isArray(x.items)) {
    const items = (x.items as { content?: string; status?: string }[]).filter(i => typeof i.content === 'string')
    const vigentes = new Set<string>()
    for (const i of items) {
      let t = propias().find(q => q.titulo.toLowerCase() === una(i.content!).toLowerCase()) ?? tareaPorTitulo(r, i.content!)
      if (!t) {
        t = { id: `plan:${nuevoId()}`, titulo: una(i.content!), estado: 'espera', fase: faseActual(r), inicio: ahora }
        r.tareas.push(t)
      }
      vigentes.add(t.id)
      const e = deApp[i.status ?? 'pending'] ?? 'espera'
      if (t.estado !== e && !(t.estado === 'validando' && e === 'ejecutando')) ponerEstado(r, t, e, ahora)
    }
    // Lo que el plan nuevo ya no incluye y no estaba hecho, sale del panel.
    r.tareas = r.tareas.filter(t => !t.id.startsWith('plan:') || vigentes.has(t.id) || t.estado === 'finalizada')
    ;(r as any)._plan = items.map(i => una(i.content!).toLowerCase())
    return
  }
  const orden = (((r as any)._plan as string[] | undefined) ?? []).map(k => propias().find(t => t.titulo.toLowerCase() === k)).filter((t): t is Tarea => !!t)
  if (x.advance === true) {
    const cur = orden.find(t => t.estado === 'ejecutando' || t.estado === 'validando')
    if (cur) ponerEstado(r, cur, 'finalizada', ahora)
    const sig = orden.find(t => t.estado === 'espera')
    if (sig) ponerEstado(r, sig, 'ejecutando', ahora)
  }
  if (Array.isArray(x.done)) for (const n of x.done as number[]) { const t = orden[n - 1]; if (t) ponerEstado(r, t, 'finalizada', ahora) }
  if (typeof x.start === 'number') { const t = orden[x.start - 1]; if (t) ponerEstado(r, t, 'ejecutando', ahora) }
}

async function abrirPestana($: any, p: Pestana) {
  const clave = `${p.ses}:${p.tipo}:${p.id}`
  await update($, pestanas, (l: Pestana[]) => (l.some(q => `${q.ses}:${q.tipo}:${q.id}` === clave) ? l : [...l, p].slice(-12)))
  await update($, activa, () => clave)
  const m = await read($, modo)
  if (m === 'min') await update($, modo, () => 'normal')
}

// ---------- dibujo ----------
async function dibujar($: any, e: any): Promise<RenderElement> {
  const { Box, Text, Button, Input, Client } = $.ui.resolve(e)
  const cols: number = e.props?.bodyColumns ?? e.viewport?.columns ?? 120
  const ahora = Date.now()
  const regs = todas()

  // Sesiones: más de 72 h sin actividad no se pueden elegir; más de 24 h sin mensaje del usuario, desmarcadas por defecto.
  const elegibles = regs.filter(r => ahora - r.actividad <= H72 || r.sesion === reg?.sesion)
  const selCruda: string = await read($, sel)
  const marcadas = new Set(
    selCruda ? selCruda.split('\n').filter(id => elegibles.some(r => r.sesion === id)) : elegibles.filter(r => ahora - r.usuario <= H24 || r.sesion === reg?.sesion).map(r => r.sesion),
  )
  if (marcadas.size === 0 && reg) marcadas.add(reg.sesion)
  const vistas = elegibles.filter(r => marcadas.has(r.sesion))
  const multi = vistas.length > 1

  const fase: string = await read($, faseSel)
  const vent: number = await read($, ventana)
  const menuAbierto: string = await read($, menu)
  const busq: string = await read($, busca)
  const ladoSel: string = await read($, lado)

  const fasesTodas = vistas.flatMap(r => r.fases.map(f => ({ ...f, ses: r.sesion })))
  const nombresFase = [...new Set(fasesTodas.map(f => f.nombre))]
  const todosBloques = vistas.flatMap(r => r.bloques.map(b => ({ b, r })))
  const inicioTotal = Math.min(ahora - 10 * 60_000, ...todosBloques.map(x => x.b.inicio))

  let desde = inicioTotal
  let hasta = ahora
  let vivo = true
  if (fase) {
    const fs = fasesTodas.filter(f => f.nombre === fase)
    if (fs.length) {
      desde = Math.min(...fs.map(f => f.inicio))
      const abiertas = fs.some(f => f.fin === undefined)
      hasta = abiertas ? ahora : Math.max(...fs.map(f => f.fin!))
      vivo = abiertas
    }
  } else if (vent > 0) desde = ahora - vent * 60_000
  const margen = Math.max(30_000, (hasta - desde) * 0.02)
  if (vivo) hasta += margen

  const visibles = todosBloques.filter(({ b }) => (b.fin ?? ahora) >= desde && b.inicio <= hasta && (!fase || b.fase === fase || b.pista !== 'items' || b.fase === undefined)).slice(-600)
  const ocupada = (r: Registro) => r.ocupada && ahora - r.actividad < 30 * 60_000
  const clips: ClipP[] = visibles.map(({ b, r }) => ({
    id: b.id,
    ses: r.sesion,
    p: b.pista,
    n: b.nombre,
    a: b.inicio,
    b: b.fin ?? null,
    s: b.fin === undefined && !ocupada(r) && r.sesion !== reg?.sesion ? 'parado' : b.estado,
    tl: b.tools,
    c: b.coste,
    d: b.dec,
    g: b.bugs,
    tok: b.tok.i + b.tok.o + b.tok.r + b.tok.w,
    sn: nombreSes(r),
    sc: colorSes(r.sesion),
  }))
  const enMarcha = clips.filter(c => c.b === null && c.s === 'marcha').length
  const tareasVistas = vistas.flatMap(r => r.tareas.map(t => ({ t, r })))
  const fasesP: FaseP[] = nombresFase.map(n => {
    const fs = fasesTodas.filter(f => f.nombre === n)
    const ts = tareasVistas.filter(x => x.t.fase === n && x.t.estado !== 'parati')
    const abierta = fs.some(f => f.fin === undefined)
    const pr = ts.length ? ts.filter(x => x.t.estado === 'finalizada').length / ts.length : abierta ? 0.5 : 1
    return { n, a: Math.min(...fs.map(f => f.inicio)), b: abierta ? null : Math.max(...fs.map(f => f.fin!)), pr, act: n === fase }
  })
  const tl: TimelineProps = { desde, hasta, vivo, fases: fasesP, clips, multi }

  // ----- barra superior -----
  const etiquetaVentana = VENTANAS.find(v => v[0] === vent)?.[1] ?? 'Sin límite'
  const alternar = (m: string) => update($, menu, (a: string) => (a === m ? '' : m))
  const barra = (
    <Box flexDirection="row" gap={1} alignItems="center">
      <Text bold>Visor</Text>
      <Button key="b-ses" label={`Sesiones (${vistas.length}) ▾`} onPress={() => alternar('sesiones')} />
      <Button key="b-fase" label={`Fase: ${fase || 'Todas'} ▾`} onPress={() => alternar('fase')} />
      <Button key="b-vent" label={`Ventana: ${fase ? '—' : etiquetaVentana} ▾`} onPress={() => alternar('ventana')} />
      <Box flexGrow={1} />
      <Text dimColor>
        Viendo: {hora(desde)}–{hora(Math.min(hasta, ahora))}
      </Text>
      <Text color={enMarcha ? '#378ADD' : undefined} dimColor={!enMarcha}>
        · {enMarcha} en marcha
      </Text>
      <Text dimColor>· {hora(ahora)}</Text>
    </Box>
  )

  let pop: RenderElement | null = null
  if (menuAbierto === 'sesiones') {
    const q = busq.toLowerCase()
    const filas = regs
      .filter(r => !q || nombreSes(r).toLowerCase().includes(q))
      .sort((a, b) => b.actividad - a.actividad)
      .slice(0, 30)
    pop = (
      <Box flexDirection="column" borderStyle="round" borderColor="#8C86E8" paddingX={1}>
        <Input key="busca-ses" placeholder="Buscar sesión…" value={busq} onInput={(ev: any) => update($, busca, () => String(ev.text ?? ev.value ?? ''))} onSubmit={(ev: any) => update($, busca, () => String(ev.text ?? ev.value ?? ''))} />
        {filas.map(r => {
          const bloqueada = ahora - r.actividad > H72 && r.sesion !== reg?.sesion
          const marcada = marcadas.has(r.sesion)
          const hace = Math.round((ahora - r.actividad) / 3600_000)
          return (
            <Button
              key={`ses-${r.sesion}`}
              plain
              dimColor={bloqueada}
              onPress={async () => {
                if (bloqueada) return
                const nueva = new Set(marcadas)
                if (marcada) nueva.delete(r.sesion)
                else nueva.add(r.sesion)
                if (nueva.size === 0) return // siempre queda al menos una
                await update($, sel, () => [...nueva].join('\n'))
              }}
            >
              {marcada ? '☑' : '☐'} <Text color={colorSes(r.sesion)}>■</Text> {corta(nombreSes(r), 70)}{' '}
              <Text dimColor>{bloqueada ? '· más de 72 h sin actividad' : r.sesion === reg?.sesion ? '· esta sesión' : `· hace ${hace} h`}</Text>
            </Button>
          )
        })}
      </Box>
    )
  } else if (menuAbierto === 'fase') {
    pop = (
      <Box flexDirection="row" flexWrap="wrap" gap={1} borderStyle="round" borderColor="#8C86E8" paddingX={1}>
        {['', ...nombresFase].map(n => (
          <Button
            key={`fase-${n || 'todas'}`}
            variant={n === fase ? 'primary' : undefined}
            label={n || 'Todas'}
            onPress={async () => {
              await update($, faseSel, () => n)
              await update($, ventana, () => 0)
              await update($, menu, () => '')
            }}
          />
        ))}
      </Box>
    )
  } else if (menuAbierto === 'ventana') {
    pop = (
      <Box flexDirection="row" gap={1} borderStyle="round" borderColor="#8C86E8" paddingX={1}>
        {VENTANAS.map(([m, et]) => (
          <Button
            key={`vent-${m}`}
            variant={m === vent && !fase ? 'primary' : undefined}
            label={et}
            onPress={async () => {
              await update($, ventana, () => m)
              await update($, faseSel, () => '')
              await update($, menu, () => '')
            }}
          />
        ))}
      </Box>
    )
  }

  // ----- barra lateral -----
  const anchoLado = Math.max(30, Math.min(46, Math.floor(cols * 0.3)))
  const filaTarea = (t: Tarea, r: Registro) => {
    if (t.estado === 'parati')
      return (
        <Button
          key={`pt-${r.sesion}-${t.id}`}
          plain
          dimColor={t.hecha}
          onPress={async () => {
            if (r.sesion !== reg?.sesion) return
            t.hecha = !t.hecha
            sucio = true
            await update($, tick, (n: number) => n + 1)
          }}
        >
          {t.hecha ? '☑' : '☐'} {corta(t.titulo, anchoLado - 6)}
        </Button>
      )
    return (
      <Button key={`t-${r.sesion}-${t.id}`} plain onPress={() => abrirPestana($, { tipo: 'tarea', id: t.id, ses: r.sesion, nombre: t.titulo })}>
        {multi ? <Text color={colorSes(r.sesion)}>▍</Text> : ''}
        {corta(t.titulo, anchoLado - 8)}
        {t.correccion ? <Text color="#E24B4A"> ●</Text> : ''}
      </Button>
    )
  }
  const contenidoLado =
    ladoSel === 'decisiones'
      ? GRUPOS_DEC.map(([est, nombre]) => {
          const ds = vistas.flatMap(r => r.decisiones.filter(d => d.estado === est).map(d => ({ d, r })))
          if (ds.length === 0) return null
          return (
            <Box flexDirection="column" marginBottom={1}>
              <Text bold color={est === 'pendiente' && ds.length ? '#D9901A' : undefined}>
                {nombre} <Text dimColor>{ds.length}</Text>
              </Text>
                            {ds.slice(-15).map(({ d, r }) => (
                <Button key={`d-${r.sesion}-${d.id}`} plain onPress={() => abrirPestana($, { tipo: 'decision', id: d.id, ses: r.sesion, nombre: d.texto })}>
                  {corta(d.texto, anchoLado - 14)} <Text dimColor>{fecha(d.fecha)}</Text>
                </Button>
              ))}
            </Box>
          )
        })
      : GRUPOS_TAREA.map(([est, nombre]) => {
          const ts = tareasVistas.filter(x => x.t.estado === est && (!fase || x.t.fase === fase || est === 'parati'))
          if (est === 'parati') {
            const pend = ts.filter(x => !x.t.hecha)
            if (ts.length === 0) return null
            return (
              <Box flexDirection="column" borderStyle="round" borderColor="#D9901A" paddingX={1} marginBottom={1}>
                <Text bold color="#D9901A">
                  Para ti <Text dimColor>{pend.length}</Text>
                </Text>
                {ts.slice(-12).map(({ t, r }) => filaTarea(t, r))}
              </Box>
            )
          }
          if (ts.length === 0) return null
          return (
            <Box flexDirection="column" marginBottom={1}>
              <Text bold>
                {nombre} <Text dimColor>{ts.length}</Text>
              </Text>
                            {(est === 'finalizada' ? ts.slice(-10) : ts).map(({ t, r }) => filaTarea(t, r))}
            </Box>
          )
        })
  const ladoEl = (
    <Box flexDirection="column" width={anchoLado} paddingLeft={1}>
      <Box flexDirection="row" gap={1} marginBottom={1}>
        <Button key="lado-t" variant={ladoSel !== 'decisiones' ? 'primary' : undefined} label="Tareas" onPress={() => update($, lado, () => 'tareas')} />
        <Button
          key="lado-d"
          variant={ladoSel === 'decisiones' ? 'primary' : undefined}
          label={`Decisiones${vistas.some(r => r.decisiones.some(d => d.estado === 'pendiente')) ? ' ●' : ''}`}
          onPress={() => update($, lado, () => 'decisiones')}
        />
      </Box>
      {contenidoLado.some(Boolean) ? (
        contenidoLado
      ) : (
        <Text dimColor>
          {ladoSel === 'decisiones'
            ? 'Sin decisiones todavía.'
            : 'Sin tareas declaradas todavía. Los turnos y comandos se ven en la línea de tiempo.'}
        </Text>
      )}
    </Box>
  )

  // ----- ventana con pestañas -----
  const tabs: Pestana[] = await read($, pestanas)
  const act: string = await read($, activa)
  const m: string = await read($, modo)
  let ventanaEl: RenderElement | null = null
  if (tabs.length) {
    const clave = (p: Pestana) => `${p.ses}:${p.tipo}:${p.id}`
    const cur = tabs.find(p => clave(p) === act) ?? tabs[tabs.length - 1]!
    const cabecera = (
      <Box flexDirection="row" gap={1} alignItems="center">
        {tabs.map(p => (
          <Button key={`tab-${clave(p)}`} variant={clave(p) === clave(cur) ? 'primary' : undefined} label={corta(p.nombre, 26)} onPress={() => update($, activa, () => clave(p))} />
        ))}
        <Box flexGrow={1} />
        <Button key="v-min" label="–" onPress={() => update($, modo, (x: string) => (x === 'min' ? 'normal' : 'min'))} />
        <Button key="v-max" label={m === 'max' ? '❐' : '□'} onPress={() => update($, modo, (x: string) => (x === 'max' ? 'normal' : 'max'))} />
        <Button
          key="v-cerrar"
          label="×"
          onPress={async () => {
            await update($, pestanas, () => [])
            await update($, modo, () => 'normal')
          }}
        />
      </Box>
    )
    ventanaEl =
      m === 'min' ? (
        <Box flexDirection="row" gap={1} borderStyle="round" borderColor="#5A5870" paddingX={1}>
          <Text dimColor>Detalle:</Text>
          {tabs.map(p => (
            <Button
              key={`dock-${clave(p)}`}
              plain
              onPress={async () => {
                await update($, activa, () => clave(p))
                await update($, modo, () => 'normal')
              }}
            >
              {corta(p.nombre, 24)}
            </Button>
          ))}
        </Box>
      ) : (
        <Box flexDirection="column" borderStyle="round" borderColor="#8C86E8" paddingX={1}>
          {cabecera}
          <Box flexDirection="row" gap={1}>
            <Button
              key="tab-cerrar-una"
              plain
              dimColor
              onPress={async () => {
                await update($, pestanas, (l: Pestana[]) => l.filter(p => clave(p) !== clave(cur)))
              }}
            >
              Cerrar esta pestaña
            </Button>
          </Box>
          {await contenidoPestana($, e, cur, cols)}
        </Box>
      )
  }

  const pistas = <Client key="timeline" module="./timeline.tsx" props={tl} width="100%" />
  const cuerpo =
    m === 'max' && ventanaEl ? (
      ventanaEl
    ) : (
      <Box flexDirection="column">
        <Box flexDirection="row">
          <Box flexDirection="column" flexGrow={1}>
            {pistas}
            {vistas.length === 0 && <Text dimColor>No hay sesiones con actividad.</Text>}
          </Box>
          {ladoEl}
        </Box>
        {ventanaEl}
      </Box>
    )
  return (
    <Box flexDirection="column" width={cols}>
      {barra}
      {pop}
      {cuerpo}
    </Box>
  )
}

function buscar(p: Pestana): { r?: Registro; t?: Tarea; b?: Bloque; d?: Decision } {
  const r = todas().find(q => q.sesion === p.ses)
  if (!r) return {}
  if (p.tipo === 'tarea') {
    const t = r.tareas.find(q => q.id === p.id)
    return { r, t, b: t?.bloque ? r.bloques.find(q => q.id === t.bloque) : undefined }
  }
  if (p.tipo === 'decision') return { r, d: r.decisiones.find(q => q.id === p.id) }
  return { r, b: r.bloques.find(q => q.id === p.id) }
}

async function contenidoPestana($: any, e: any, p: Pestana, cols: number): Promise<RenderElement> {
  const { Box, Text, Button, Input } = $.ui.resolve(e)
  const { r, t, b, d } = buscar(p)
  const ahora = Date.now()
  if (!r) return <Text dimColor>Esta sesión ya no está disponible.</Text>
  const esta = r.sesion === reg?.sesion
  const abiertasL: string[] = await read($, abiertas)
  const capa = (id: string, titulo: string, cuerpo: string | undefined) => {
    if (!cuerpo) return null
    const k = `${p.id}:${id}`
    const ab = abiertasL.includes(k)
    return (
      <Box flexDirection="column">
        <Button key={`capa-${k}`} plain dimColor onPress={() => update($, abiertas, (l: string[]) => (l.includes(k) ? l.filter(x => x !== k) : [...l, k]))}>
          {ab ? '▾' : '▸'} {titulo}
        </Button>
        {ab && (
          <Box paddingLeft={2}>
            <Text>{cuerpo}</Text>
          </Box>
        )}
      </Box>
    )
  }
  const campo = (et: string, v: string | undefined, color?: string) =>
    v ? (
      <Box flexDirection="row" gap={1}>
        <Box width={16}>
          <Text bold color={color}>
            {et}
          </Text>
        </Box>
        <Box flexGrow={1}>
          <Text>{v}</Text>
        </Box>
      </Box>
    ) : null

  // ----- decisión -----
  if (p.tipo === 'decision') {
    if (!d) return <Text dimColor>La decisión ya no está en el registro.</Text>
    const esc: Record<string, string> = await read($, escrito)
    const responder = async (texto: string) => {
      if (!texto.trim()) return
      if (esta) {
        d.estado = 'aprobada'
        d.respuesta = texto
        sucio = true
        await $.prompt.submit({ text: texto, asUser: true })
      } else {
        // A otra sesión no se le puede escribir como si fuera el usuario: se deja preparada allí.
        await $.fs.write(`${dir}/respuestas/${r.sesion}.json`, JSON.stringify({ texto, decision: d.id, t: Date.now() }))
        $.ui.toast('Respuesta preparada en la otra sesión: pulsa «Enviar» encima de su caja de texto.')
      }
      await update($, tick, (n: number) => n + 1)
    }
    const estadoTxt = { pendiente: 'Pendiente de tu respuesta', asumida: 'Asumida por Claude', aprobada: 'Aprobada' }[d.estado]
    return (
      <Box flexDirection="column" gap={1}>
        <Text bold size="heading">
          {d.texto}
        </Text>
        <Text dimColor>
          {estadoTxt} · {fecha(d.fecha)} · {nombreSes(r)}
        </Text>
        {campo('Por qué', d.motivo)}
        {campo('Respuesta', d.respuesta)}
        {d.estado === 'pendiente' && (
          <Box flexDirection="column" gap={1}>
            {d.opciones && d.opciones.length > 0 && (
              <Box flexDirection="row" flexWrap="wrap" gap={1}>
                {d.opciones.map((o, i) => (
                  <Button key={`op-${d.id}-${i}`} variant={i === 0 ? 'primary' : undefined} label={o} onPress={() => responder(o)} />
                ))}
              </Box>
            )}
            <Input
              key={`resp-${d.id}`}
              placeholder={esta ? 'Escribe tu respuesta y pulsa Intro: se envía al chat' : 'Escribe tu respuesta: queda preparada en esa sesión'}
              value={esc[d.id] ?? ''}
              onInput={(ev: any) => update($, escrito, (m: Record<string, string>) => ({ ...m, [d.id]: String(ev.text ?? ev.value ?? '') }))}
              onSubmit={async (ev: any) => {
                await responder(String(ev.text ?? ev.value ?? esc[d.id] ?? ''))
                await update($, escrito, (m: Record<string, string>) => ({ ...m, [d.id]: '' }))
              }}
            />
          </Box>
        )}
      </Box>
    )
  }

  // ----- bloque de terminal o validación -----
  if (p.tipo === 'bloque' && b && b.pista !== 'items') {
    const est = { ok: 'Terminó bien', fallo: 'Falló', parado: 'Se paró', marcha: 'En marcha' }[b.estado]
    const tarea = b.tarea ? r.tareas.find(q => q.id === b.tarea) : undefined
    return (
      <Box flexDirection="column" gap={1}>
        <Text bold>{b.pista === 'validacion' ? 'Validación' : 'Comando'}</Text>
        <Box borderStyle="round" borderColor="#5A5870" paddingX={1}>
          <Text>{b.cmd ?? b.nombre}</Text>
        </Box>
        {campo('Estado', est, b.estado === 'fallo' ? '#E24B4A' : undefined)}
        {campo('Duración', `${dur((b.fin ?? ahora) - b.inicio)} · ${hora(b.inicio)}–${b.fin ? hora(b.fin) : 'ahora'}`)}
        {campo('Fase', b.fase)}
        {tarea && (
          <Button key={`ir-${tarea.id}`} plain onPress={() => abrirPestana($, { tipo: 'tarea', id: tarea.id, ses: r.sesion, nombre: tarea.titulo })}>
            Dentro de la tarea: <Text underline>{tarea.titulo}</Text>
          </Button>
        )}
      </Box>
    )
  }

  // ----- tarea (o bloque de Ítems sin tarea declarada) -----
  const bl = b
  const titulo = t?.titulo ?? bl?.nombre ?? p.nombre
  const exp = t?.exp
  const tok = bl?.tok ?? tokVacio()
  const llamadas = bl?.llamadas ?? []
  const filtro: string = await read($, filtroTool)
  const porTool = new Map<string, number>()
  for (const l of llamadas) porTool.set(l.tool, (porTool.get(l.tool) ?? 0) + 1)
  const lista = llamadas.filter(l => !filtro || l.tool === filtro).slice(-60)
  const an: Record<string, Analisis> = await read($, analisis)
  const anaId = bl?.id ?? p.id
  const resultado = an[anaId]
  const ocupadoAn: string = await read($, analizando)
  const estTxt = t ? { parati: 'Para ti', planeando: 'Planeando', espera: 'En espera', ejecutando: 'Ejecutándose', validando: 'Validando', finalizada: 'Finalizada' }[t.estado] : 'Turno sin tarea declarada'

  const analizar = async () => {
    if (!bl) return
    await update($, analizando, () => anaId)
    try {
      const resumen = llamadas.map(l => `${hora(l.t)} ${l.tool} ${l.obj} ${l.ms !== undefined ? `${Math.round(l.ms / 1000)}s` : ''} ${l.ok === false ? 'ERROR' : ''}`).join('\n')
      const res = await $.model.complete({
        model: 'haiku',
        maxTokens: 700,
        system: 'Analizas cómo trabajó un agente de programación. Respondes en español, en una lista numerada de como máximo 5 ahorros concretos, cada uno en una línea: qué cambiar y cuánto se ahorraría aproximadamente. Sin códigos internos. Si no hay ahorros claros, dilo en una línea.',
        prompt: `Tarea: ${titulo}\nDuración: ${dur((bl.fin ?? Date.now()) - bl.inicio)}\nTokens: entrada ${tok.i}, salida ${tok.o}, caché leída ${tok.r}, caché escrita ${tok.w}\nCoste aprox.: ${bl.coste.toFixed(3)} $\nLlamadas a herramientas (${llamadas.length}):\n${corta(resumen, 30000)}\n\n¿Se podía haber hecho de forma más eficiente?`,
      })
      const ideas = res.isAnswered
        ? (res.text as string)
            .split('\n')
            .map((s: string) => s.replace(/^\s*\d+[.)]\s*/, '').trim())
            .filter(Boolean)
        : [`No se pudo analizar (${res.reason}).`]
      await update($, analisis, (m: Record<string, Analisis>) => ({ ...m, [anaId]: { ideas, coste: precioHaiku(res.usage), t: Date.now() } }))
    } finally {
      await update($, analizando, () => '')
    }
  }

  const chips = [...porTool.entries()].sort((a, b) => b[1] - a[1])
  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="column">
        <Text bold size="heading">
          {exp?.titular ?? titulo}
        </Text>
        <Text dimColor>
          {estTxt}
          {t?.fase ? ` · ${t.fase}` : ''}
          {exp ? ` · ${titulo}` : ''}
          {multi(r)}
        </Text>
        {t?.correccion && <Text color="#E24B4A">Corregido por el visor: {t.correccion}</Text>}
        {t?.pedido && (
          <Text>
            <Text dimColor>Lo que pediste: </Text>
            {corta(t.pedido, 400)}
          </Text>
        )}
        {exp?.auto && <Text dimColor>Resumen automático de la respuesta de Claude{t?.costeResumen !== undefined ? ` · ${t.costeResumen.toFixed(3)} $` : ''}.</Text>}
      </Box>
      {exp && (
        <Box flexDirection="column">
          {campo('Antes', exp.antes)}
          {campo('Ahora', exp.ahora)}
          {campo('Por qué importa', exp.porQue)}
          {campo('Ejemplo', exp.ejemplo)}
          {campo('Comprobado', exp.comprobado, '#1D9E75')}
          {campo('Sin comprobar', exp.sinComprobar, '#D9901A')}
          {campo('Siguiente', exp.siguiente)}
          {capa('porque', 'Por qué así', exp.porQueAsi)}
          {capa('detalle', 'Detalle', exp.detalle)}
          {capa('tecnico', 'Técnico', exp.tecnico)}
        </Box>
      )}
      {!exp && t && <Text dimColor>{t.id.startsWith('turno:') && t.estado === 'ejecutando' ? 'El resumen aparecerá cuando Claude termine el turno.' : 'Claude aún no ha explicado esta tarea.'}</Text>}
      {bl && (
        <Box flexDirection="row" flexWrap="wrap" columnGap={3}>
          <Text>
            <Text dimColor>Entrada </Text>
            {miles(tok.i)}
          </Text>
          <Text>
            <Text dimColor>Salida </Text>
            {miles(tok.o)}
          </Text>
          <Text>
            <Text dimColor>Caché leída </Text>
            {miles(tok.r)}
          </Text>
          <Text>
            <Text dimColor>Caché escrita </Text>
            {miles(tok.w)}
          </Text>
          <Text>
            <Text dimColor>Contexto </Text>
            {bl.ctx ? miles(bl.ctx) : '—'}
          </Text>
          <Text>
            <Text dimColor>Herramientas </Text>
            {bl.tools}
          </Text>
          <Text>
            <Text dimColor>Coste API ~</Text>
            {dinero(bl.coste)}
          </Text>
          <Text>
            <Text dimColor>Duración </Text>
            {dur((bl.fin ?? ahora) - bl.inicio)}
          </Text>
        </Box>
      )}
      {chips.length > 0 && (
        <Box flexDirection="column">
          <Text bold>Herramientas usadas</Text>
          <Box flexDirection="row" flexWrap="wrap" gap={1}>
            <Button key="chip-todas" variant={!filtro ? 'primary' : undefined} label={`Todas ${llamadas.length}`} onPress={() => update($, filtroTool, () => '')} />
            {chips.map(([n, c]) => (
              <Button key={`chip-${n}`} variant={filtro === n ? 'primary' : undefined} label={`${corta(n, 28)} ${c}`} onPress={() => update($, filtroTool, (f: string) => (f === n ? '' : n))} />
            ))}
          </Box>
          <Box flexDirection="column" overflowX="scroll">
            {lista.map(l => (
              <Text wrap="truncate-end">
                <Text dimColor>{hora(l.t)} </Text>
                <Text color={l.ok === false ? '#E24B4A' : '#1D9E75'}>{l.ok === undefined ? '…' : l.ok ? '✓' : '✗'}</Text> <Text bold>{corta(l.tool, 26)}</Text>{' '}
                <Text dimColor>{l.ms !== undefined ? `${(l.ms / 1000).toFixed(1)} s` : ''}</Text> {corta(l.obj, Math.max(20, cols - 50))}
              </Text>
            ))}
          </Box>
        </Box>
      )}
      {bl && (
        <Box flexDirection="column" gap={1}>
          {ocupadoAn === anaId ? (
            <Text dimColor>Analizando con un modelo pequeño…</Text>
          ) : !resultado ? (
            <Button key={`an-${anaId}`} label="Analizar si se podía hacer más eficiente · ~0,03 $" onPress={analizar} />
          ) : (
            <Box flexDirection="column" borderStyle="round" borderColor="#1D9E75" paddingX={1}>
              <Text bold>
                Ahorros posibles <Text dimColor>· análisis de {dinero(resultado.coste)} a las {hora(resultado.t)}</Text>
              </Text>
              {resultado.ideas.map((s, i) => (
                <Text>
                  {i + 1}. {s}
                </Text>
              ))}
              <Box flexDirection="row" gap={1}>
                <Button
                  key={`guardar-${anaId}`}
                  label="Guardar como consejo para próximas tareas"
                  onPress={async () => {
                    const k = `consejos/${r.carpeta}`
                    const prev = ((await $.store.get(k)) as string[] | undefined) ?? []
                    await $.store.set(k, [...prev, ...resultado.ideas.filter(s => !prev.includes(s))].slice(-20))
                    $.ui.toast('Consejos guardados para este proyecto: Claude los tendrá en cuenta.')
                  }}
                />
                <Button key={`re-${anaId}`} label="Volver a analizar" onPress={analizar} />
              </Box>
            </Box>
          )}
        </Box>
      )}
    </Box>
  )
}

const multi = (r: Registro) => (reg && r.sesion !== reg.sesion ? ` · ${nombreSes(r)}` : '')
