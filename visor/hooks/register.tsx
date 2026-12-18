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
  Mensaje,
  TipoMensaje,
  Paso,
  Categoria,
  Pestana,
  Resalte,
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
const NADA: Resalte = { ses: '', yo: '', luz: [] }
const resalte = atom({ plugin: 'visor', key: 'resalte' } as const, NADA, { shape: 'rs1' })
/** Último clic en una fila del inspector, para reconocer el doble clic. */
let ultimoPulso: { k: string; t: number } | undefined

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
/** Color de cada estado de tarea: cabeceras del inspector y etiqueta de la pestaña. */
const COLOR_ESTADO: Record<EstadoTarea, string> = {
  parati: '#D9901A',
  planeando: '#8C86E8',
  espera: '#C9A227',
  ejecutando: '#378ADD',
  validando: '#C2508A',
  finalizada: '#1D9E75',
}
const MARCA_GRUPO: Record<EstadoTarea, string> = { parati: '☐', planeando: '◇', espera: '◷', ejecutando: '▶', validando: '◎', finalizada: '✓' }
/** Marca de estado de una subtarea. */
const MARCA: Record<EstadoTarea, { m: string; c?: string }> = {
  parati: { m: '☐' },
  planeando: { m: '·' },
  espera: { m: '·' },
  ejecutando: { m: '▶', c: '#378ADD' },
  validando: { m: '◎', c: '#C2508A' },
  finalizada: { m: '✓', c: '#1D9E75' },
}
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
/** Coste de llamadas propias a Haiku que aún no se ha descontado del coste del turno. */
let haikuPendiente = 0
/** Mensaje del usuario que aún no tiene turno. */
let msgPendiente = ''
/** Mensaje cuyas tareas hay que repartir entre sus peticiones. */
let porAsignar = ''
const enCursoDe = (paso: string) => [...enCurso.values()].some(v => v.paso === paso)
const enCurso = new Map<string, { bloque?: string; item?: string; t: number; idx: number; paso?: string }>()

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

/** Turno interrumpido o sesión cerrada: nada queda «en marcha» para siempre. */
function pararTodo(r: Registro, ahora: number) {
  for (const t of r.tareas) {
    if (t.estado !== 'ejecutando' && t.estado !== 'validando') continue
    if (t.id.startsWith('turno:')) {
      t.estado = 'finalizada'
      t.fin = ahora
      t.interrumpida = ahora
    } else t.estado = 'espera'
    cerrarBloque(r.bloques.find(b => b.id === t.bloque), 'parado', ahora)
  }
  for (const b of r.bloques) cerrarBloque(b, 'parado', ahora)
  cerrarPasos(r, ahora)
}

function cerrarPasos(r: Registro, ahora: number) {
  for (const p of r.pasos ?? []) if (p.b === undefined) p.b = ahora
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
    // Una tarea activa cierra los bloques antiguos de turno sin tarea; la petición del turno sigue.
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

/** Título de una sesión: el guardado, o si es un resumen o un aviso, su primer mensaje propio. */
const tituloSes = (r: Registro) => {
  if (r.titulo && !RESUMEN.test(r.titulo) && !/^\s*[<\[]/.test(r.titulo)) return r.titulo
  const m = (r.mensajes ?? []).find(q => q.texto && !q.texto.startsWith('/') && !RESUMEN.test(q.texto))
  return m ? corta(m.texto, 60) : ''
}
const nombreSes = (r: Registro) => `${tituloSes(r) || 'Sesión sin título'} · ${r.carpeta.split(/[\\/]/).filter(Boolean).pop() ?? ''}`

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
/** Etiquetas que la app y el motor añaden a los mensajes; el resto es texto del usuario. */
const ETIQUETAS = [
  'system-reminder',
  'task-notification',
  'local-command-stdout',
  'local-command-stderr',
  'local-command-caveat',
  'command-name',
  'command-message',
  'command-args',
  'desktop-app-activity',
  'user-prompt-submit-hook',
  'ide_selection',
  'ide_opened_file',
  'bash-input',
  'bash-stdout',
  'bash-stderr',
  'side-sessions-event',
  'ci-monitor-event',
].join('|')

/** Lo que escribió el usuario, sin avisos del sistema ni etiquetas internas. */
/** Avisos que la app escribe en nombre del usuario (tras un error): no son inputs suyos. */
const AVISO_APP = /^\s*(Something went wrong while you were working|Please continue from where you left off)/im

/** El resumen automático con el que sigue una sesión compactada: no lo escribió el usuario. */
const RESUMEN = /^\s*This session is being continued from a previous conversation/i

function legible(t: string): string {
  if (/^\s*\[SYSTEM NOTIFICATION/.test(t) || RESUMEN.test(t)) return ''
  const cmd = /<command-name>\s*([^<]+?)\s*<\/command-name>/.exec(t)?.[1]
  const limpio = una(
    t
      .replace(new RegExp(`<(${ETIQUETAS})\\b[^>]*>[\\s\\S]*?<\\/\\1>`, 'g'), ' ')
      .replace(new RegExp(`<\\/?(${ETIQUETAS})\\b[^>]*>`, 'g'), ' ')
      .replace(/\[Image[^\]]*\]/g, ' ')
      .replace(/^.*\(status, not an instruction\).*$/gm, ' ')
      .replace(/^(Claude Code sent this note|The user hasn't heard from you|This is an automated|Something went wrong while you were working)[^\n]*$/gm, ' '),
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

// ---------- mensajes del usuario ----------
/** Tipos sacados de cómo se habla en estas sesiones, con su color en la pista «Input». */
export const TIPOS: Record<TipoMensaje, { nombre: string; color: string; ayuda: string }> = {
  pregunta: { nombre: 'Pregunta', color: '#C9A227', ayuda: 'quiere saber algo: «¿estás usando Haiku?», «¿tendría sentido un repositorio?»' },
  encargo: { nombre: 'Encargo', color: '#4F7BE0', ayuda: 'pide hacer algo nuevo: «impleméntalo», «crea un mod que…»' },
  mejora: { nombre: 'Mejora', color: '#8E5BD0', ayuda: 'pide cambiar o pulir algo que ya existe: «mejora el diseño», «quita…»' },
  problema: { nombre: 'Problema', color: '#D8613C', ayuda: 'avisa de que algo falla o no sale: «por ahora no me sale», «sale como no aprobado»' },
  decision: { nombre: 'Decisión', color: '#2E9E6A', ayuda: 'aprueba o elige una opción: «sí, súbelo», «en claude-mods», «me quedo con…»' },
  seguir: { nombre: 'Seguir', color: '#7A8290', ayuda: 'solo pide continuar: «sigue», «continúa»' },
  comando: { nombre: 'Comando', color: '#56606E', ayuda: 'un comando con barra: «/visor», «/code-review»' },
}

/** Primera clasificación, al instante y sin coste; Haiku la afina después. */
function tipoRapido(txt: string): TipoMensaje {
  const t = txt.trim().toLowerCase()
  if (t.startsWith('/')) return 'comando'
  if (/^(sigue|contin[uú]a|venga|adelante con)\b/.test(t) && t.length < 40) return 'seguir'
  if (t.length < 60 && /^(s[ií]\b|ok\b|okay\b|vale\b|acepto|de acuerdo|perfecto|me quedo|me gusta|prefiero|elijo|la (primera|segunda|tercera)|en [\w-]+$|no,? (gracias|todav[ií]a))/.test(t)) return 'decision'
  if (/no (me )?(sale|funciona|va|carga|aparece|se puede|deja)|\berror\b|\bfalla|\broto\b|sale como|se ha roto/.test(t)) return 'problema'
  if (/^(podr[ií]as|puedes) (mejorar|cambiar|quitar|pulir|simplificar)|\b(mejora|mejorar|pule|pulir|simplifica|quita|rediseña)\b/.test(t)) return 'mejora'
  if (/^(podr[ií]as|puedes|haz|crea|a[nñ]ade|implementa|arregla|sube)/.test(t)) return 'encargo'
  if (t.includes('?') || /^(qu[eé]|c[oó]mo|cu[aá]nto|cu[aá]l|por qu[eé]|tiene sentido|tendr[ií]a sentido)\b/.test(t)) return 'pregunta'
  return 'encargo'
}

function nuevoMensaje(r: Registro, texto: string, t: number): Mensaje {
  const m: Mensaje = { id: `m:${nuevoId()}`, t, texto: corta(texto, 4000), tipo: tipoRapido(texto) }
  r.mensajes ??= []
  r.mensajes.push(m)
  if (r.mensajes.length > 1000) r.mensajes.splice(0, r.mensajes.length - 1000)
  return m
}

const LISTA_TIPOS = (Object.keys(TIPOS) as TipoMensaje[]).map(k => `"${k}" (${TIPOS[k].ayuda})`).join('; ')

/** Las tareas en las que se trabaja con un mensaje, en orden. */
function itemsDe(r: Registro, mid: string | undefined): Tarea[] {
  if (!mid) return []
  const m = r.mensajes?.find(q => q.id === mid)
  if (m?.items) return m.items.map(id => r.tareas.find(t => t.id === id)).filter((t): t is Tarea => !!t)
  return r.tareas.filter(t => t.id.startsWith('turno:') && t.mensaje === mid)
}

/** Mensajes que han ido pidiendo una tarea. */
const mensajesDe = (r: Registro, t: Tarea) =>
  (t.mensajes ?? (t.mensaje ? [t.mensaje] : [])).map(id => r.mensajes?.find(m => m.id === id)).filter((m): m is Mensaje => !!m)

/** Tareas recientes que un mensaje nuevo puede continuar. */
/** Última vez que se trabajó en una tarea: el fin de su último bloque (o ahora si sigue abierto). */
const ultimoUso = (r: Registro, t: Tarea) => {
  const b = t.bloque ? r.bloques.find(q => q.id === t.bloque) : undefined
  return b ? (b.fin ?? b.inicio) : (t.fin ?? t.inicio)
}
/** Tareas que se tocaron en las últimas 3 horas, las más recientes primero (como mucho 6). */
const recientes = (r: Registro, sin?: string) => {
  const ahora = Date.now()
  return r.tareas
    .filter(t => t.id.startsWith('turno:') && !t.padre && t.id !== sin && ahora - ultimoUso(r, t) < 3 * 3600_000)
    .sort((a, b) => ultimoUso(r, b) - ultimoUso(r, a))
    .slice(0, 6)
}

/** El turno sigue con una tarea que ya existía: la provisional se funde en ella. */
function fusionar(r: Registro, de: Tarea, a: Tarea): Tarea {
  a.estado = de.estado
  a.fin = de.fin
  a.interrumpida = undefined
  a.resultado = undefined
  a.pedido = de.pedido
  a.bloque = de.bloque
  // Todos sus bloques (el de la tarea y los comandos que se lanzaron antes de clasificar) pasan a la otra.
  for (const b of r.bloques) if (b.tarea === de.id) b.tarea = a.id
  for (const t of r.tareas) if (t.padre === de.id) t.padre = a.id
  for (const p of r.pasos ?? []) if (p.tarea === de.id) p.tarea = a.id
  // Al final de la lista, para que salga como reciente.
  r.tareas = [...r.tareas.filter(t => t !== de && t !== a), a]
  return a
}

/**
 * Hasta cuándo dura un input: hasta que acaba el trabajo que provocó (los turnos que van de él al siguiente),
 * no hasta el siguiente mensaje. Sigue abierto (null) si es el último y su turno está en marcha.
 */
function finInput(r: Registro, m: Mensaje, siguiente: number | undefined): number | null {
  const tope = siguiente ?? Infinity
  let fin = 0
  let abierto = false
  for (const b of r.bloques) {
    if (b.inicio >= tope || (b.fin !== undefined && b.fin <= m.t)) continue
    if (b.fin === undefined) abierto = true
    else fin = Math.max(fin, b.fin)
  }
  if (abierto) return siguiente ?? (r.ocupada ? null : Math.max(fin, m.t + 1_000))
  // Sin trabajo (p. ej. un comando local): una marca corta.
  return Math.min(fin || m.t + 30_000, tope)
}

/** Hora del último trabajo (comandos, pasos del plan, pasos del agente) entre dos momentos; sin trabajo, el inicio. */
function ultimaActividad(r: Registro, desde: number, hasta: number, sin?: Bloque): number {
  let t = desde
  for (const b of r.bloques) if (b !== sin && b.inicio >= desde && b.inicio < hasta) t = Math.max(t, Math.min(b.fin ?? b.inicio, hasta))
  for (const p of r.pasos ?? []) if (p.a >= desde && p.a < hasta) t = Math.max(t, Math.min(p.b ?? p.a, hasta))
  return t
}

/** Turnos guardados que se cerraron mucho después de su último trabajo (su fin se perdió): se recortan. */
function recortarTurnos(r: Registro) {
  for (const b of r.bloques) {
    if (b.pista !== 'items' || b.fin === undefined || b.fin - b.inicio < 30 * 60_000) continue
    const ult = ultimaActividad(r, b.inicio, b.fin, b)
    if (b.fin - ult < 30 * 60_000) continue
    const viejo = b.fin
    b.fin = ult
    // Lo que se cerró a la vez (tareas hermanas, pasos del plan) lleva la misma hora exacta.
    for (const t of r.tareas) if (t.fin === viejo) t.fin = ult
  }
}

/** Cierra el turno: sus comandos y su barra quedan bien y sus tareas, finalizadas. Devuelve lo que se cerró. */
function cerrarTurno(r: Registro, ahora: number): { activas: Tarea[]; m?: Mensaje } {
  for (const b of r.bloques) {
    if (b.fin !== undefined) continue
    if (b.pista !== 'items' || b.tarea === undefined) cerrarBloque(b, 'ok', ahora)
  }
  const activas = r.tareas.filter(q => q.id.startsWith('turno:') && q.estado === 'ejecutando')
  for (const t of activas) {
    t.estado = 'finalizada'
    t.fin = ahora
    cerrarBloque(r.bloques.find(b => b.id === t.bloque), 'ok', ahora)
  }
  // Los pasos del plan que quedaban abiertos también acaban con el turno.
  for (const t of r.tareas) if (t.id.startsWith('plan:') && (t.estado === 'ejecutando' || t.estado === 'validando')) ponerEstado(r, t, 'finalizada', ahora)
  cerrarPasos(r, ahora)
  const m = [...(r.mensajes ?? [])].reverse().find(q => q.tarea && activas.some(a => a.id === q.tarea || q.items?.includes(a.id)))
  return { activas, m }
}

/** Un mensaje que se tomó por escrito a mitad de turno era en realidad el que abrió el siguiente. */
function deshacerDurante(r: Registro, m: Mensaje) {
  const prefijo = `${m.durante}~${m.id.slice(2)}`
  r.tareas = r.tareas.filter(t => !(t.id.startsWith(prefijo) && !r.bloques.some(b => b.tarea === t.id)))
  for (const t of r.tareas) if (t.mensajes?.includes(m.id)) t.mensajes = t.mensajes.filter(x => x !== m.id)
  m.durante = undefined
  m.aplicado = undefined
  m.items = undefined
  m.tareas = undefined
}

/** La tarea automática del turno que está en marcha. */
function turnoEnMarcha(r: Registro): Tarea | undefined {
  return [...r.tareas].reverse().find(t => t.id.startsWith('turno:') && !t.id.includes('~') && t.estado === 'ejecutando')
}

/** Mensaje escrito a mitad de turno: sus peticiones se suman al turno sin renombrar la tarea que ya corre. */
function crearDurante(r: Registro, m: Mensaje) {
  const base = r.tareas.find(q => q.id === m.durante)
  if (!base || !m.peticiones) return
  m.aplicado = true
  const ids: string[] = []
  m.peticiones.forEach((p, k) => {
    let t = p.id ? r.tareas.find(q => q.id === p.id) : undefined
    if (t && t !== base && base.estado === 'ejecutando' && t.estado !== 'ejecutando') {
      t.estado = 'ejecutando'
      t.fin = undefined
      t.resultado = undefined
      t.interrumpida = undefined
    }
    if (!t) {
      t = { id: `${base.id}~${m.id.slice(2)}${k}`, titulo: p.titulo, estado: base.estado, fase: base.fase, inicio: m.t, fin: base.fin, pedido: m.texto, mensaje: m.id }
      r.tareas.push(t)
    }
    t.mensajes = [...new Set([...(t.mensajes ?? (t.mensaje ? [t.mensaje] : [])), m.id])]
    if (!ids.includes(t.id)) ids.push(t.id)
  })
  m.items = ids
  m.tareas = ids.map(id => r.tareas.find(t => t.id === id)!.titulo)
}

/** Aplica lo que dijo Haiku: tareas nuevas, tareas que continúan, o ninguna (solo una respuesta). */
function crearItems(r: Registro, m: Mensaje) {
  if (m.durante && !m.tarea) {
    if (!m.aplicado) crearDurante(r, m)
    return
  }
  if (!m.tarea || !m.peticiones || m.aplicado) return
  const base = r.tareas.find(q => q.id === m.tarea)
  if (!base) return
  m.aplicado = true
  const b = base.bloque ? r.bloques.find(q => q.id === base.bloque) : undefined
  const vistos = new Set<string>()
  const pet = m.peticiones.filter(p => {
    if (p.id && (p.id === base.id || !r.tareas.some(q => q.id === p.id))) p.id = undefined
    const k = p.id ?? p.titulo.toLowerCase()
    if (vistos.has(k)) return false
    vistos.add(k)
    return true
  })
  // «Sigue», «vuelve a probar»…: sin petición nueva, el turno continúa la tarea anterior.
  const previa = pet.length === 0 && m.tipo === 'seguir' ? tareaAnterior(r, m.t) : undefined
  if (previa && previa !== base) pet.push({ id: previa.id, titulo: previa.titulo })
  if (pet.length === 0) {
    // Solo una pregunta o un comentario: el turno queda en la línea de tiempo, sin tarea.
    r.tareas = r.tareas.filter(t => t !== base)
    for (const t of r.tareas) if (t.padre === base.id) t.padre = undefined
    for (const p of r.pasos ?? []) if (p.tarea === base.id) p.tarea = undefined
    if (b) {
      b.tarea = undefined
      b.nombre = corta(m.titulo ?? m.texto, 120)
    }
    m.tarea = undefined
    m.items = []
    return
  }
  const ids: string[] = []
  const vincular = (t: Tarea) => {
    t.mensajes = [...new Set([...(t.mensajes ?? (t.mensaje ? [t.mensaje] : [])), m.id])]
    ids.push(t.id)
  }
  let principal = base
  pet.forEach((p, k) => {
    const previa = p.id ? r.tareas.find(q => q.id === p.id) : undefined
    if (k === 0) {
      if (previa) principal = fusionar(r, base, previa)
      else base.titulo = p.titulo
      vincular(principal)
      return
    }
    if (previa) {
      if (principal.estado === 'ejecutando') {
        previa.estado = 'ejecutando'
        previa.fin = undefined
        previa.resultado = undefined
        previa.interrumpida = undefined
      }
      vincular(previa)
      return
    }
    const t: Tarea = { id: `${base.id}~${k}`, titulo: p.titulo, estado: principal.estado, fase: principal.fase, inicio: principal.inicio, fin: principal.fin, pedido: principal.pedido, mensaje: m.id }
    r.tareas.push(t)
    vincular(t)
  })
  m.tarea = principal.id
  m.items = ids
  m.tareas = ids.map(id => r.tareas.find(t => t.id === id)!.titulo)
  if (b) b.nombre = corta(m.tareas.join(' · '), 120)
}

/** Una sola llamada a Haiku por mensaje: su tipo y en qué tareas se trabaja con él. */
async function clasificar($: any, id: string) {
  await seguro(async () => {
    const m0 = reg?.mensajes?.find(q => q.id === id)
    if (!reg || !m0) return
    // Un comando solo («/visor») no pide nada: el turno queda sin tarea.
    if (/^\s*\/[\w:-]+\s*$/.test(m0.texto)) {
      m0.tipo = 'comando'
      m0.peticiones = []
      crearItems(reg, m0)
      sucio = true
      return
    }
    const previas = recientes(reg, m0.tarea)
    // Lo último que respondió el asistente: sin ello, «Arréglalos» o «sí, hazlo» no se entienden.
    const ms = (await $.session.messages().catch(() => [])) as { role: string; text: string }[]
    const iu = ms.map(q => q.role).lastIndexOf('user')
    const antes = (iu >= 0 && legible(ms[iu]!.text) === m0.texto ? ms.slice(0, iu) : ms).filter(q => q.role === 'assistant' && q.text.trim())
    const contexto = antes.length ? corta(antes[antes.length - 1]!.text, 1500) : ''
    const pedir = () => $.model.complete({
      model: 'haiku',
      maxTokens: 420,
      system: `Lees un mensaje que un usuario escribe a un asistente de programación. Responde solo con un objeto JSON con dos claves. "tipo": el propósito principal del mensaje, uno de: ${LISTA_TIPOS}. "peticiones": una entrada por cada cosa distinta que el mensaje pide construir o cambiar, de 0 a 6, en el orden en que aparecen. Cada petición que cambia una parte distinta (otra pantalla, otro comportamiento, otro dato) es una entrada aparte, aunque vengan en la misma frase o unidas por "y", "además" o "también". Cada entrada es un objeto {"pide": el trozo literal del mensaje, como mucho 12 palabras, "tarea": ...}. En "tarea" pon el número de una tarea reciente solo si esa petición es claramente la misma funcionalidad (la corrige, la amplía o la continúa); nunca enlaces una tarea reciente que el mensaje no menciona. Si es una funcionalidad nueva, pon un título de 3 a 7 palabras en español que empiece por un verbo en infinitivo y diga el resultado que se quiere (por ejemplo "Añadir sección «Ahora» al inspector", "Permitir cerrar cada pestaña"), sin comillas ni punto final. Ante la duda, título nuevo. Si el mensaje es corto y se refiere a lo que acaba de decir el asistente («arréglalos», «sí, hazlo»), la petición es lo que el asistente propuso: dale un título que lo diga. Si el mensaje solo pregunta o comenta algo y no pide construir ni cambiar nada, deja la lista vacía. ${SIN_CODIGOS}`,
      prompt: `${previas.length ? `Tareas recientes:\n${previas.map((t, i) => `${i + 1}. ${t.titulo}`).join('\n')}\n\n` : ''}${contexto ? `Lo último que respondió el asistente:\n${contexto}\n\n` : ''}Mensaje:\n${corta(m0.texto, 3000)}`,
    })
    // Un fallo pasajero (la API ocupada, un error de red) se reintenta una vez.
    let res: any
    for (let intento = 0; intento < 2 && !res?.isAnswered; intento++) {
      try {
        res = await pedir()
        if (res?.usage) haikuPendiente += precioHaiku(res.usage)
      } catch {}
    }
    if (!res?.isAnswered) return
    let tipo: TipoMensaje | undefined
    let peticiones: { id?: string; titulo: string }[] | undefined
    try {
      const j = JSON.parse(/\{[\s\S]*\}/.exec(String(res.text))?.[0] ?? '') as { tipo?: unknown; tareas?: unknown; titulo?: unknown; peticiones?: unknown }
      if (typeof j.tipo === 'string' && j.tipo in TIPOS) tipo = j.tipo as TipoMensaje
      // Varias entradas con el mismo trozo literal son una sola petición: «Arréglalo» no pide cinco cosas.
      const trozos = new Set<string>()
      const unicas = Array.isArray(j.peticiones)
        ? j.peticiones.filter(x => {
            const pide = x && typeof x === 'object' && typeof (x as { pide?: unknown }).pide === 'string' ? una((x as { pide: string }).pide).toLowerCase() : ''
            if (!pide) return true
            if (trozos.has(pide)) return false
            trozos.add(pide)
            return true
          })
        : undefined
      const crudas: unknown[] = unicas
        ? unicas.map(x => (x && typeof x === 'object' ? (x as { tarea?: unknown }).tarea : x))
        : Array.isArray(j.tareas)
          ? j.tareas
          : typeof j.titulo === 'string'
            ? [j.titulo]
            : []
      const lista: { id?: string; titulo: string }[] = []
      for (const x of crudas.slice(0, 6)) {
        const n = typeof x === 'number' ? x : typeof x === 'string' && /^\d+$/.test(x.trim()) ? Number(x) : NaN
        const previa = previas[n - 1]
        if (previa) {
          if (!lista.some(q => q.id === previa.id)) lista.push({ id: previa.id, titulo: previa.titulo })
        }
        else if (typeof x === 'string') {
          const titulo = corta(una(x).replace(/^["'«]|["'»]$/g, '').replace(/\.$/, ''), 70)
          if (titulo && !sinCodigos([titulo])) lista.push({ titulo })
        }
      }
      // Lista vacía a propósito = solo respuesta; vacía porque todo se descartó = no se sabe.
      peticiones = lista.length || crudas.length === 0 ? lista : undefined
    } catch {}
    // Tras una recarga del mod los objetos son otros: se buscan de nuevo por id.
    const m = reg?.mensajes?.find(q => q.id === id)
    if (!reg || !m) return
    if (tipo) {
      m.tipo = tipo
      m.porHaiku = true
    }
    if (peticiones) {
      m.peticiones = peticiones
      if (peticiones[0]) m.titulo = peticiones[0].titulo
      crearItems(reg, m)
      void asignar($, m.id)
    }
    sucio = true
  })
}

// ---------- pasos del agente, por categoría ----------
export const CATEGORIAS: Record<Categoria, { nombre: string; color: string }> = {
  revisar: { nombre: 'Revisar', color: '#3D8FB8' },
  programar: { nombre: 'Programar', color: '#9A62D8' },
  probar: { nombre: 'Probar', color: '#C2508A' },
  investigar: { nombre: 'Investigar', color: '#C08A2A' },
  ejecutar: { nombre: 'Ejecutar', color: '#1D9E75' },
  coordinar: { nombre: 'Coordinar', color: '#6C7A89' },
  documentar: { nombre: 'Documentar', color: '#5C8FA8' },
  entregar: { nombre: 'Entregar', color: '#2E9E6A' },
}
const SOLO_LEER = /^(cat|sed -n|grep|rg|head|tail|ls|dir|find|wc|type|git (status|diff|log|show|branch))\b/

/** Qué clase de trabajo es una llamada a herramienta; las de control (plan, visor…) no cuentan. */
function categoria(tool: string, x: Record<string, unknown>, obj: string): Categoria | undefined {
  if (/^(Read|Grep|Glob|LS|NotebookRead)$/.test(tool)) return 'revisar'
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(tool)) return /\.(md|txt|rst)$/i.test(obj) ? 'documentar' : 'programar'
  if (/^(WebSearch|WebFetch)$/.test(tool) || /^mcp__(sap-docs|Claude_Browser|claude-in-chrome)/.test(tool)) return 'investigar'
  if (/^(Agent|Task|SendMessage)$/.test(tool) || /^mcp__ccd_session__(start|hand_off)/.test(tool)) return 'coordinar'
  if (esComando(tool)) {
    const cmd = typeof x.command === 'string' ? x.command : obj
    if (VALIDACION.test(cmd)) return 'probar'
    if (/\bgit (commit|push|tag)\b/.test(cmd)) return 'entregar'
    const partes = cmd
      .split(/&&|\|\||;|\n/)
      .map(s => s.trim().split('|')[0]!.trim())
      .filter(s => s && !/^(cd|export|set|echo|source|C=|V=|R=)\b/.test(s) && !/^\w+=/.test(s))
    if (partes.length && partes.every(s => SOLO_LEER.test(s))) return 'revisar'
    if (/<<\s*'?\w+'?|sed -i|cat\s*>|>\s*[\w./-]+\.(tsx?|jsx?|py|json|ya?ml|css|html)\b/.test(cmd)) return 'programar'
    if (/\bcp\b/.test(cmd)) return 'entregar'
    return 'ejecutar'
  }
  if (/^mcp__(ccd_|visor__|tareas__)|^(AskUserQuestion|ToolSearch|Skill|TodoWrite)$/.test(tool)) return undefined
  if (tool.startsWith('mcp__')) return 'ejecutar'
  return undefined
}

const baseNombre = (s: string) => {
  const limpio = s.replace(/["']/g, '')
  return /[\\/]/.test(limpio) && !/\s/.test(limpio) ? limpio.split(/[\\/]/).pop()! : limpio
}

export function nombrePaso(p: Paso): string {
  const c = CATEGORIAS[p.cat]
  const u = [...new Set(p.objs.filter(Boolean))]
  if (u.length === 1) return `${c.nombre}: ${corta(baseNombre(u[0]!), 50)}`
  if (p.cat === 'revisar' && u.length > 1) return `${c.nombre} · ${u.length} archivos`
  return `${c.nombre} · ${p.n} ${p.n === 1 ? 'paso' : 'pasos'}`
}

/** Tarea de un paso: la de su subtarea tal como está ahora (Haiku puede haberla movido), o la que tenía al hacerse. */
function tareaDePaso(r: Registro, pa: Paso): string | undefined {
  const sub = pa.sub ? r.tareas.find(t => t.id === pa.sub) : undefined
  return sub?.padre ?? pa.tarea
}

/** El input en curso en un momento: el último mensaje enviado antes. */
function inputEn(r: Registro, t: number): Mensaje | undefined {
  let m: Mensaje | undefined
  for (const x of r.mensajes ?? []) if (x.t <= t) m = x
  return m
}

// ---------- qué se enciende al seleccionar ----------
// yo = identidad; rel = claves que tiene; luz = claves que enciende al elegirlo.
// Tarea: sus subtareas, sus pasos y sus inputs. Subtarea: su tarea y sus pasos.
// Input: sus tareas y los pasos hechos con él. Paso o comando: su tarea, su subtarea y su input.
type Claves = { yo: string; rel: string[]; luz: string[] }
function clavesTarea(t: Tarea): Claves {
  if (t.padre) return { yo: `S:${t.id}`, rel: [`P:${t.padre}`, `S:${t.id}`], luz: [`T:${t.padre}`, `PS:${t.id}`, `S:${t.id}`] }
  return { yo: `T:${t.id}`, rel: [`T:${t.id}`], luz: [`T:${t.id}`, `P:${t.id}`, `I:${t.id}`] }
}
function clavesTrabajo(yo: string, top: string | undefined, m: Mensaje | undefined, sub?: string): Claves {
  return {
    yo,
    rel: [...(top ? [`P:${top}`] : []), ...(m ? [`M:${m.id}`] : []), ...(sub ? [`PS:${sub}`] : [])],
    luz: [...(top ? [`T:${top}`] : []), ...(m ? [`U:${m.id}`] : []), ...(sub ? [`S:${sub}`] : [])],
  }
}
function clavesPaso(r: Registro, pa: Paso): Claves {
  return clavesTrabajo(`paso:${pa.id}`, tareaDePaso(r, pa), inputEn(r, pa.a), pa.sub)
}
function clavesInput(r: Registro, m: Mensaje): Claves {
  const ts = itemsDe(r, m.id)
  return { yo: `U:${m.id}`, rel: [`U:${m.id}`, ...ts.map(t => `I:${t.id}`)], luz: [`M:${m.id}`, ...ts.map(t => `T:${t.id}`)] }
}
function luce(res: Resalte, ses: string, c: Claves): boolean {
  return !res.yo || (res.ses === ses && (res.yo === c.yo || c.rel.some(k => res.luz.includes(k))))
}

/** La categoría de una subtarea: la de la mayoría de sus pasos, o la que sugiere su título. */
function catDeTarea(r: Registro, t: Tarea): Categoria {
  const cuenta = new Map<Categoria, number>()
  for (const p of r.pasos ?? []) if (p.sub === t.id) cuenta.set(p.cat, (cuenta.get(p.cat) ?? 0) + p.n)
  const mayor = [...cuenta.entries()].sort((a, b) => b[1] - a[1])[0]
  if (mayor) return mayor[0]
  const k = t.titulo.toLowerCase()
  if (/\b(test|valid|verif|check|prob|comprob)/.test(k)) return 'probar'
  if (/\b(look|read|review|revis|find|explor|inspect|mira|lee|busca|entend|understand|locate)/.test(k)) return 'revisar'
  if (/\b(doc|readme|explica|write up)/.test(k)) return 'documentar'
  if (/\b(commit|push|copy|copia|sub[ei]|deploy|publica|release)/.test(k)) return 'entregar'
  if (/\b(research|search|investig)/.test(k)) return 'investigar'
  return 'programar'
}

/** Con varias peticiones en un mensaje, Haiku dice de cuál cuelga cada tarea que declaró Claude. */
const asignando = new Set<string>()
const asignarOtraVez = new Set<string>()
async function asignar($: any, mid: string) {
  if (asignando.has(mid)) {
    asignarOtraVez.add(mid)
    return
  }
  asignando.add(mid)
  try {
    await seguro(async () => {
      if (!reg) return
      const items = itemsDe(reg, mid)
      if (items.length < 2) return
      const subs = reg.tareas.filter(t => t.padre && items.some(i => i.id === t.padre))
      if (subs.length === 0) return
      const res = await $.model.complete({
        model: 'haiku',
        maxTokens: 160,
        system: 'Relacionas los pasos de trabajo de un asistente con las peticiones de un usuario. Cada paso va a la petición cuyo resultado ayuda a conseguir, aunque esté en otro idioma. Responde solo con un objeto JSON cuyas claves son los números de paso y cuyo valor es el número de la petición a la que pertenece cada paso.',
        prompt: `Mensaje del usuario: «${corta(reg.mensajes?.find(m => m.id === mid)?.texto ?? '', 600)}»\n\nPeticiones:\n${items.map((t, i) => `${i + 1}. ${t.titulo}`).join('\n')}\n\nPasos:\n${subs.map((t, i) => `${i + 1}. ${t.titulo}`).join('\n')}`,
      })
      if (res.usage) haikuPendiente += precioHaiku(res.usage)
      if (!res.isAnswered || !reg) return
      const j = JSON.parse(/\{[\s\S]*\}/.exec(String(res.text))?.[0] ?? '{}') as Record<string, unknown>
      const ids = subs.map(t => t.id)
      const its = items.map(t => t.id)
      for (const [k, v] of Object.entries(j)) {
        const sub = reg.tareas.find(t => t.id === ids[Number(k) - 1])
        const padre = its[Number(v) - 1]
        if (sub && padre) sub.padre = padre
      }
      sucio = true
    })
  } finally {
    asignando.delete(mid)
    if (asignarOtraVez.delete(mid)) void asignar($, mid)
  }
}

/** La primera tarea del último mensaje anterior que tuvo tareas. */
function tareaAnterior(r: Registro, antesDe: number): Tarea | undefined {
  const ms = (r.mensajes ?? []).filter(q => q.t < antesDe && !q.durante)
  for (let i = ms.length - 1; i >= 0; i--) {
    const t = itemsDe(r, ms[i]!.id)[0]
    if (t) return t
  }
  return undefined
}

/** El turno sigue con una tarea anterior: vuelve a estar en marcha, con la barra de este turno. */
function continuarTarea(r: Registro, t: Tarea, b: Bloque, m?: Mensaje) {
  t.estado = 'ejecutando'
  t.fin = undefined
  t.resultado = undefined
  t.interrumpida = undefined
  t.bloque = b.id
  b.tarea = t.id
  b.nombre = t.titulo
  if (m) {
    t.mensajes = [...new Set([...(t.mensajes ?? (t.mensaje ? [t.mensaje] : [])), m.id])]
    m.tarea = t.id
    m.items = [t.id]
  }
}

/** Turno que pasó a ser tarea con un título provisional: Haiku le pondrá uno de verdad. */
let porTitular = ''

/**
 * Un turno sin tarea (una pregunta, un comando) en el que Claude planifica trabajo.
 * Si el mensaje solo seguía o decidía algo, el turno continúa la tarea anterior; si no, pasa a ser una tarea nueva.
 */
function tareaDeTurno(r: Registro, m: Mensaje): Tarea[] {
  const b = itemAbierto(r)
  if (!b || b.tarea !== undefined || b.inicio < m.t - 5_000) return []
  const previa = m.tipo === 'seguir' || m.tipo === 'decision' ? tareaAnterior(r, m.t) : undefined
  if (previa) {
    continuarTarea(r, previa, b, m)
    return [previa]
  }
  const cmd = /(?:^|\s)\/([\w:-]+)/.exec(m.texto)
  const titulo = m.titulo ?? (cmd ? `Ejecutar /${cmd[1]}` : corta(m.texto, 70))
  const t: Tarea = { id: `turno:${nuevoId()}`, titulo, estado: 'ejecutando', fase: faseActual(r), inicio: b.inicio, bloque: b.id, pedido: m.texto, mensaje: m.id, mensajes: [m.id] }
  r.tareas.push(t)
  b.tarea = t.id
  b.nombre = titulo
  m.tarea = t.id
  m.items = [t.id]
  if (!m.titulo) porTitular = t.id
  return [t]
}

/** Título de 3 a 7 palabras para un turno que se convirtió en tarea, a partir del mensaje y de los pasos del plan. */
async function titularTurno($: any, id: string) {
  await seguro(async () => {
    const t0 = reg?.tareas.find(q => q.id === id)
    if (!reg || !t0) return
    const provisional = t0.titulo
    const pasos = reg.tareas.filter(q => q.padre === id).map(q => `- ${q.titulo}`).join('\n')
    const res = await $.model.complete({
      model: 'haiku',
      maxTokens: 80,
      system: `Pones título a una tarea de un asistente de programación. Responde solo con un objeto JSON {"titulo": ...}: de 3 a 7 palabras en español, empezando por un verbo en infinitivo, que diga el resultado que se busca (por ejemplo "Revisar cómo se ve el visor"), sin comillas ni punto final. ${SIN_CODIGOS}`,
      prompt: `Mensaje del usuario:\n${corta(t0.pedido ?? t0.titulo, 1500)}\n\nPasos que planificó el asistente:\n${pasos || '(ninguno)'}`,
    })
    if (res.usage) haikuPendiente += precioHaiku(res.usage)
    if (!res.isAnswered) return
    const j = JSON.parse(/\{[\s\S]*\}/.exec(String(res.text))?.[0] ?? '{}') as { titulo?: unknown }
    const titulo = typeof j.titulo === 'string' ? corta(una(j.titulo).replace(/^["'«]|["'»]$/g, '').replace(/\.$/, ''), 70) : ''
    const t = reg?.tareas.find(q => q.id === id)
    // Solo si nadie lo ha cambiado entretanto.
    if (!t || !titulo || sinCodigos([titulo]) || t.titulo !== provisional) return
    t.titulo = titulo
    const b = t.bloque ? reg!.bloques.find(q => q.id === t.bloque) : undefined
    if (b) b.nombre = titulo
    const m = t.mensaje ? reg!.mensajes?.find(q => q.id === t.mensaje) : undefined
    if (m && !m.titulo) m.titulo = titulo
    sucio = true
  })
}

/** Una tarea nueva que declara Claude cuelga de la petición en curso. */
function colgar(r: Registro, t: Tarea): string | undefined {
  if (t.id.startsWith('turno:') || t.estado === 'parati' || t.padre) return undefined
  // El mensaje que abrió el turno en curso; nunca uno de un turno anterior.
  const m = [...(r.mensajes ?? [])].reverse().find(q => !q.durante)
  if (!m) return undefined
  let items = itemsDe(r, m.id)
  if (!items.length) items = tareaDeTurno(r, m)
  if (!items.length) return undefined
  t.padre = items[0]!.id
  // El mensaje en curso, no el que creó la tarea: si continúa una anterior, son distintos.
  return items.length > 1 ? m.id : undefined
}

const SIN_CODIGOS = 'Nada de códigos internos que haya que recordar (como T48, D2, P1 o §8), ni rutas ni nombres de archivos: nombra las cosas por lo que hacen.'

const deTurno = (id: string) => {
  const t = reg?.tareas.find(q => q.id === id)
  return { t, b: t?.bloque ? reg?.bloques.find(q => q.id === t.bloque) : undefined }
}

async function resumir($: any, id: string, answer: string, mid?: string) {
  await seguro(async () => {
    const t0 = deTurno(id).t
    if (!reg || !t0) return
    let respuesta = answer
    if (!respuesta.trim()) {
      const ms = (await $.session.messages()) as { role: string; text: string }[]
      let i = ms.length - 1
      while (i >= 0 && !(ms[i]!.role === 'user' && legible(ms[i]!.text))) i--
      respuesta = ms.slice(i + 1).filter(m => m.role === 'assistant' && m.text.trim()).map(m => m.text).join('\n\n')
    }
    if (!respuesta.trim()) return
    const b = reg.bloques.find(x => x.id === t0.bloque)
    const cmds = reg.bloques
      .filter(x => x.pista !== 'items' && b && x.inicio >= b.inicio && x.inicio <= (b.fin ?? Date.now()))
      .map(x => `- ${x.nombre}: ${x.estado === 'ok' ? 'bien' : x.estado === 'fallo' ? 'falló' : x.estado}`)
      .slice(-40)
      .join('\n')
    const items = mid ? itemsDe(reg, mid) : [t0]
    const enviados = items.map(q => q.id)
    const lista = items.map((q, i) => `${i + 1}. ${q.titulo}`).join('\n')
    const res = await $.model.complete({
      model: 'haiku',
      maxTokens: 560,
      system: `Explicas a una persona no técnica qué ha hecho un asistente de programación en un turno. Responde solo con un objeto JSON con estas claves, todas texto breve en español (una o dos frases; cadena vacía si no aplica): "titular" (el resultado en una frase llana), "ahora" (qué cambió o qué se sabe ahora), "comprobado" (qué se probó y salió bien), "sin_comprobar" (qué falta por probar o falló), "siguiente" (qué queda pendiente o qué tiene que decidir la persona). Además "peticiones": una lista con una entrada por cada petición numerada, en el mismo orden, que valga "hecha", "parcial" o "pendiente" según la respuesta. ${SIN_CODIGOS}`,
      prompt: `Lo que pidió la persona:\n${corta(t0.pedido ?? t0.titulo, 2000)}\n\nPeticiones:\n${lista}\n\nComandos que se ejecutaron:\n${cmds || '(ninguno)'}\n\nRespuesta final del asistente:\n${corta(respuesta, 6000)}`,
    })
    if (res.usage) haikuPendiente += precioHaiku(res.usage)
    if (!res.isAnswered) return
    const m = /\{[\s\S]*\}/.exec(String(res.text))
    if (!m) return
    const j = JSON.parse(m[0]) as Record<string, any>
    // Un campo con códigos que habría que recordar se descarta.
    const v = (k: string) => (typeof j[k] === 'string' && j[k]!.trim() && !sinCodigos([j[k]]) ? j[k]!.trim() : undefined)
    if (!v('titular')) return
    // Si mientras tanto la clasificación fundió la tarea del turno en otra, se sigue a la que quedó.
    const tarea = (tid: string) => reg?.tareas.find(q => q.id === tid)
    const destino = (tid: string) => tarea(tid) ?? (tid === id && mid ? tarea(reg?.mensajes?.find(x => x.id === mid)?.tarea ?? '') : undefined)
    const t = destino(id)
    if (!t) return
    const exp = { titular: v('titular')!, ahora: v('ahora'), comprobado: v('comprobado'), sinComprobar: v('sin_comprobar'), siguiente: v('siguiente'), auto: true }
    t.exp = exp
    t.costeResumen = precioHaiku(res.usage)
    const pet: unknown[] = Array.isArray(j.peticiones) ? j.peticiones : []
    const ahora2 = Date.now()
    // Las tareas que salieron de la clasificación después también llevan el resumen.
    for (const q of mid ? itemsDe(reg, mid) : []) q.exp = exp
    // Cada estado corresponde a la petición con el mismo número en lo que se le envió a Haiku.
    enviados.forEach((tid, i) => {
      const q = destino(tid)
      if (!q) return
      q.exp = exp
      const r0 = pet[i]
      if (r0 !== 'hecha' && r0 !== 'parcial' && r0 !== 'pendiente') return
      q.resultado = r0
      // Lo que quedó a medias o sin hacer sigue abierto, en espera.
      if (r0 !== 'hecha' && q.estado === 'finalizada' && !q.interrumpida) {
        q.estado = 'espera'
        q.fin = undefined
      } else if (r0 === 'hecha' && q.estado === 'espera') {
        q.estado = 'finalizada'
        q.fin = ahora2
      }
    })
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
      recortarTurnos(reg)
      if (reg.mensajes?.some(m => AVISO_APP.test(m.texto))) reg.mensajes = reg.mensajes.filter(m => !AVISO_APP.test(m.texto))
      for (const b of reg.bloques) {
        if (b.pista === 'items' && /^Turno/.test(b.nombre)) b.nombre = corta(legible(b.nombre.replace(/^Turno:?\s*/, '')) || 'Seguir tras un aviso', 70)
        if (b.pista !== 'items' && !b.cmd && !b.nombre.startsWith('Subagente') && /[\/=$"]/.test(b.nombre)) {
          b.cmd = b.nombre
          b.nombre = nombreComando(b.nombre)
        }
      }
      sucio = true
    })
    await seguro(async () => {
      if (!reg) return
      // Registros anteriores a la pista «Tú»: sus mensajes salen de lo que pidió cada turno.
      if (!reg.mensajes?.length) {
        const turnos = reg.tareas.filter(t => t.id.startsWith('turno:') && !t.id.includes('~') && t.pedido).sort((a, b) => a.inicio - b.inicio)
        for (const t of turnos) {
          const m = nuevoMensaje(reg, t.pedido!, t.inicio)
          m.tarea = t.id
          t.mensaje = m.id
        }
      }
      // Títulos guardados con un aviso del sistema delante se rehacen.
      // …y los que se tomaron del resumen de una sesión compactada.
      reg.titulo = tituloSes(reg)
      if (reg.titulo) return
      const ms = (await $.session.messages()) as { role: string; text: string }[]
      const primero = ms.map(m => (m.role === 'user' ? legible(m.text) : '')).find(t => t && !t.startsWith('/'))
      if (primero) reg.titulo = corta(primero, 60)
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
        'Cada tarea que declares aparece como subtarea de la petición del usuario en curso.',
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
      pararTodo(reg, ahora)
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
      if (txt) {
        const m = nuevoMensaje(reg, txt, ahora)
        // Escrito mientras Claude trabaja: entra en el turno en curso, no espera al siguiente.
        const enMarcha = reg.ocupada && ahora - reg.actividad < 30 * 60_000 ? turnoEnMarcha(reg) : undefined
        if (enMarcha) m.durante = enMarcha.id
        else msgPendiente = m.id
        void clasificar($, m.id)
      }
      sucio = true
    })
    return next(e)
  }).catch(($, e, next) => next(e))

  // Un turno sin tarea declarada aparece igualmente en la pista Ítems.
  on('turn.start', async ($, e, next) => {
    await seguro(async () => {
      if (!reg || e.agentId) return
      const ahora0 = Date.now()
      // Un turno nuevo prueba que el anterior acabó, aunque su aviso de fin se perdiera (p. ej. al recargar el mod).
      const previo = turnoEnMarcha(reg)
      if (previo) {
        const ult = reg.mensajes?.[reg.mensajes.length - 1]
        // Un mensaje de justo antes de este turno lo pidió este turno, no el anterior.
        if (ult?.durante && ahora0 - ult.t < 20_000) {
          deshacerDurante(reg, ult)
          msgPendiente = ult.id
        }
        // Se cierra a la hora de su último trabajo, no ahora: entre medias pudo pasar una noche.
        const ib = reg.bloques.find(b => b.id === previo.bloque)
        cerrarTurno(reg, Math.min(ahora0, ultimaActividad(reg, ib?.inicio ?? previo.inicio, ahora0, ib)))
      }
      reg.ocupada = true
      reg.actividad = ahora0
      if (msgPendiente || !itemAbierto(reg)) {
        const ultimo = (await $.session.messages().catch(() => [])) as { role: string; text: string }[]
        const u = [...ultimo].reverse().find(m => m.role === 'user' && m.text.trim())
        const ahora = Date.now()
        let m = msgPendiente ? reg.mensajes?.find(q => q.id === msgPendiente && !q.tarea) : undefined
        let pedido = m?.texto ?? (u ? legible(u.text) : '')
        // El último mensaje ya se sumó al turno anterior (se escribió mientras Claude trabajaba): este turno no lo pidió.
        const yaDicho = reg.mensajes?.[reg.mensajes.length - 1]
        if (!m && yaDicho?.durante && yaDicho.texto === corta(pedido, 4000)) pedido = ''
        // Un turno que abre un aviso (una tarea de fondo que acaba): el último texto del usuario ya tiene su input.
        const repetido = !m && !!pedido && (reg.mensajes ?? []).slice(-5).some(q => q.texto === corta(pedido, 4000) && (q.tarea || q.items))
        if (repetido) pedido = ''
        if (!m && pedido) {
          // prompt.submit no lo vio (p. ej. tras recargar el mod): se registra aquí.
          const ult = reg.mensajes?.[reg.mensajes.length - 1]
          if (ult && ult.texto === corta(pedido, 4000) && !ult.tarea) m = ult
          else {
            m = nuevoMensaje(reg, pedido, ahora)
            void clasificar($, m.id)
          }
        }
        msgPendiente = ''
        // «Something went wrong… continue»: la app reanuda el turno anterior; sigue su tarea, sin input nuevo.
        const previa = !m && !pedido && u && (repetido || AVISO_APP.test(u.text)) ? tareaAnterior(reg, ahora + 1) : undefined
        if (previa) {
          continuarTarea(reg, previa, abrirBloque(reg, 'items', previa.titulo, ahora, previa.id))
          sucio = true
          return
        }
        const provisional = m?.titulo ?? (pedido ? corta(pedido, 70) : 'Seguir tras un aviso')
        const tid = `turno:${nuevoId()}`
        const b = abrirBloque(reg, 'items', provisional, ahora, tid)
        const t: Tarea = { id: tid, titulo: provisional, estado: 'ejecutando', fase: faseActual(reg), inicio: ahora, bloque: b.id, pedido: corta(pedido, 4000), mensaje: m?.id }
        reg.tareas.push(t)
        if (m) {
          m.tarea = t.id
          crearItems(reg, m)
        }
      }
      else msgPendiente = ''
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
        const bruto = Math.max(0, total - costeVisto)
        const propio = Math.min(bruto, haikuPendiente)
        haikuPendiente -= propio
        const delta = bruto - propio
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
      if (e.isAborted) pararTodo(reg, ahora)
      else {
        const { activas, m } = cerrarTurno(reg, ahora)
        const answer = typeof e.answer === 'string' ? e.answer : ''
        const base = m ? itemsDe(reg, m.id)[0] : activas[0]
        if (base) void resumir($, base.id, answer, m?.id)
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
      const mid = colgar(reg, t)
      if (mid) void asignar($, mid)
      if (porTitular) void titularTurno($, porTitular)
      porTitular = ''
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
      // Paso del agente: llamadas seguidas de la misma clase, en la misma tarea, forman un tramo.
      let paso: string | undefined
      const cat = categoria(tool, x, obj)
      if (cat) {
        const sub = item?.tarea ? reg.tareas.find(t => t.id === item.tarea) : undefined
        const tarea = sub?.padre ?? sub?.id
        const subId = sub?.padre ? sub.id : undefined
        reg.pasos ??= []
        const ult = reg.pasos[reg.pasos.length - 1]
        let p: Paso
        if (ult && ult.cat === cat && ult.tarea === tarea && ult.sub === subId && ahora - (ult.b ?? ahora) < 120_000) {
          p = ult
          p.n += 1
          p.b = undefined
        } else {
          p = { id: `p:${nuevoId()}`, cat, a: ahora, n: 1, objs: [], tarea, sub: subId }
          reg.pasos.push(p)
          if (reg.pasos.length > 4000) reg.pasos.splice(0, reg.pasos.length - 4000)
        }
        const o = typeof x.description === 'string' && esComando(tool) ? una(x.description) : obj
        if (o && !p.objs.includes(o) && p.objs.length < 8) p.objs.push(corta(o, 160))
        paso = p.id
      }
      enCurso.set(String(e.tool_use_id), { bloque, item: item?.id, t: ahora, idx, paso })
      // El plan de la app (lista de pasos) sirve de respaldo cuando no hay declaraciones.
      if (tool === 'mcp__ccd_turn__update_plan') {
        plan(reg, x, ahora)
        if (porAsignar) void asignar($, porAsignar)
        porAsignar = ''
        if (porTitular) void titularTurno($, porTitular)
        porTitular = ''
      }
      // Al cerrar, la app marca hecha toda la lista: los pasos pendientes también, para que no desaparezcan.
      if (tool === 'mcp__ccd_turn__wrap_up') {
        const lista = new Set(((reg as any)._plan as string[] | undefined) ?? [])
        for (const t of reg.tareas)
          if (t.id.startsWith('plan:') && t.estado !== 'finalizada' && t.estado !== 'parati' && (t.estado !== 'espera' || lista.has(t.titulo.toLowerCase())))
            ponerEstado(reg, t, 'finalizada', ahora)
      }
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
      const pa = c.paso ? reg.pasos?.find(q => q.id === c.paso) : undefined
      if (pa) {
        if (!enCursoDe(pa.id)) pa.b = fin
        if (!ok) pa.fallos = (pa.fallos ?? 0) + 1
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
    if (d.tipo === 'resaltar') {
      const x = (d as { res?: Resalte | null }).res
      await update($, resalte, () => (x && typeof x.yo === 'string' ? { ses: String(x.ses), yo: x.yo, luz: Array.isArray(x.luz) ? x.luz.map(String) : [] } : NADA))
      return {}
    }
    if (d.tipo === 'abrir' && typeof d.id === 'string' && typeof d.ses === 'string') {
      const r = todas().find(q => q.sesion === d.ses)
      const pa = r?.pasos?.find(q => q.id === d.id)
      if (pa) {
        const t = r!.tareas.find(q => q.id === (pa.sub ?? pa.tarea))
        if (t) await abrirPestana($, { tipo: 'tarea', id: t.id, ses: d.ses, nombre: t.titulo })
        return {}
      }
      const msg = r?.mensajes?.find(q => q.id === d.id)
      if (msg) {
        await abrirPestana($, { tipo: 'mensaje', id: msg.id, ses: d.ses, nombre: msg.titulo ?? msg.texto })
        return {}
      }
      const [bid, otra] = d.id.split('|')
      const tOtra = otra ? r?.tareas.find(q => q.id === otra) : undefined
      if (tOtra) {
        await abrirPestana($, { tipo: 'tarea', id: tOtra.id, ses: d.ses, nombre: tOtra.titulo })
        return {}
      }
      const b = r?.bloques.find(q => q.id === bid)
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
        const mid = colgar(r, t)
        if (mid) porAsignar = mid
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
  // Tarea de primer nivel de un bloque: lo que une input, tarea, pasos y comandos al resaltar.
  const raiz = (r: Registro, id: string | undefined) => {
    const t = id ? r.tareas.find(q => q.id === id) : undefined
    return t?.padre ?? t?.id
  }
  // Los pasos del plan no van en una pista propia (los pasos ya salen en «Pasos»): suman a su tarea.
  const esSub = (r: Registro, b: Bloque) => b.pista === 'items' && r.tareas.some(t => t.id === b.tarea && t.padre)
  const clips: ClipP[] = visibles
    .filter(({ b, r }) => !esSub(r, b))
    .map(({ b, r }) => {
      // Solo los pasos de este turno: la misma tarea puede tener barras en varios turnos.
      const hijos = b.pista === 'items' && b.tarea ? r.bloques.filter(x => esSub(r, x) && raiz(r, x.tarea) === b.tarea && x.inicio >= b.inicio && (b.fin === undefined || x.inicio < b.fin)) : []
      const top = raiz(r, b.tarea)
      return {
        id: b.id,
        ses: r.sesion,
        p: b.pista,
        n: b.nombre,
        a: b.inicio,
        b: b.fin ?? null,
        s: b.fin === undefined && !ocupada(r) && r.sesion !== reg?.sesion ? 'parado' : b.estado,
        tl: b.tools + hijos.reduce((n, x) => n + x.tools, 0),
        c: b.coste + hijos.reduce((n, x) => n + x.coste, 0),
        d: b.dec + hijos.reduce((n, x) => n + x.dec, 0),
        g: b.bugs + hijos.reduce((n, x) => n + x.bugs, 0),
        tok: [b, ...hijos].reduce((n, x) => n + x.tok.i + x.tok.o + x.tok.r + x.tok.w, 0),
        sn: nombreSes(r),
        sc: colorSes(r.sesion),
        // Una tarea enciende sus pasos y los inputs que la pidieron; un comando cuenta como trabajo de su tarea.
        ...(b.pista === 'items' && top
          ? clavesTarea(r.tareas.find(t => t.id === top)!)
          : b.pista === 'items'
            ? { yo: `b:${b.id}`, rel: [], luz: [] }
            : clavesTrabajo(`b:${b.id}`, top, inputEn(r, b.inicio))),
      } as ClipP
    })
  // Un input que abre varias tareas: cada una lleva su propia barra durante ese turno.
  for (const c of [...clips]) {
    if (c.p !== 'items' || !c.yo.startsWith('T:')) continue
    const r = vistas.find(q => q.sesion === c.ses)
    const top = c.yo.slice(2)
    const m = r ? inputEn(r, c.a) : undefined
    if (!r || !m || !itemsDe(r, m.id).some(t => t.id === top)) continue
    const otras = itemsDe(r, m.id).filter(t => t.id !== top && !t.padre)
    if (otras.length === 0) continue
    c.n = r.tareas.find(t => t.id === top)?.titulo ?? c.n
    // Las cifras son del turno entero, que comparten: se dice en cada barra para no sumarlas.
    c.extra = [`Turno compartido por ${otras.length + 1} tareas: las cifras son del turno entero`]
    for (const t of otras) clips.push({ ...c, id: `${c.id}|${t.id}`, n: t.titulo, ...clavesTarea(t) })
  }
  for (const r of vistas) {
    const ms = r.mensajes ?? []
    ms.forEach((m, i) => {
      const fin = finInput(r, m, ms[i + 1]?.t)
      if ((fin ?? ahora) < desde || m.t > hasta) return
      clips.push({
        id: m.id,
        ses: r.sesion,
        p: 'usuario',
        // Un input enciende sus tareas y los pasos que se hicieron con él.
        ...clavesInput(r, m),
        n: m.texto,
        a: m.t,
        b: fin,
        s: 'ok',
        tl: 0,
        c: 0,
        d: 0,
        g: 0,
        tok: 0,
        sn: nombreSes(r),
        sc: colorSes(r.sesion),
        col: (TIPOS[m.tipo] ?? TIPOS.encargo).color,
        k: (TIPOS[m.tipo] ?? TIPOS.encargo).nombre,
      })
    })
  }
  for (const r of vistas)
    for (const pa of r.pasos ?? []) {
      if ((pa.b ?? ahora) < desde || pa.a > hasta) continue
      const c = CATEGORIAS[pa.cat]
      clips.push({
        id: pa.id,
        ses: r.sesion,
        p: 'pasos',
        // Un paso enciende su tarea, su subtarea y el input con el que se hizo.
        ...clavesPaso(r, pa),
        n: nombrePaso(pa),
        a: pa.a,
        b: pa.b ?? null,
        s: pa.b === undefined && r.sesion === reg?.sesion && r.ocupada ? 'marcha' : 'ok',
        tl: pa.n,
        c: 0,
        d: 0,
        g: pa.fallos ?? 0,
        tok: 0,
        sn: nombreSes(r),
        sc: colorSes(r.sesion),
        col: c.color,
        k: c.nombre,
        extra: [...new Set(pa.objs)].slice(0, 6).map(o => corta(o, 90)),
      })
    }
  const enMarcha = clips.filter(c => c.b === null && c.s === 'marcha' && c.p !== 'pasos').length
  const tareasVistas = vistas.flatMap(r => r.tareas.map(t => ({ t, r })))
  const fasesP: FaseP[] = nombresFase.map(n => {
    const fs = fasesTodas.filter(f => f.nombre === n)
    const ts = tareasVistas.filter(x => x.t.fase === n && x.t.estado !== 'parati')
    const abierta = fs.some(f => f.fin === undefined)
    const pr = ts.length ? ts.filter(x => x.t.estado === 'finalizada').length / ts.length : abierta ? 0.5 : 1
    return { n, a: Math.min(...fs.map(f => f.inicio)), b: abierta ? null : Math.max(...fs.map(f => f.fin!)), pr, act: n === fase }
  })
  const res: Resalte = await read($, resalte)
  // El Client admite como mucho 100 000 caracteres de props: se acortan los textos y, si aún no cabe,
  // se quitan primero los pasos más antiguos y después los clips más antiguos que ya terminaron.
  for (const c of clips) {
    c.n = corta(c.n, c.p === 'usuario' ? 400 : 100)
    if (c.extra) c.extra = c.extra.slice(0, 4).map(o => corta(o, 70))
  }
  const LIMITE = 85_000
  let tamano = JSON.stringify(clips).length
  if (tamano > LIMITE) {
    const orden = [
      ...clips.filter(c => c.p === 'pasos' && c.b !== null).sort((x, y) => x.a - y.a),
      ...clips.filter(c => c.p !== 'pasos' && c.b !== null && c.yo !== res.yo).sort((x, y) => x.a - y.a),
    ]
    const fuera = new Set<ClipP>()
    for (const c of orden) {
      if (tamano <= LIMITE) break
      fuera.add(c)
      tamano -= JSON.stringify(c).length + 1
    }
    const quedan = clips.filter(c => !fuera.has(c))
    clips.length = 0
    clips.push(...quedan)
  }
  const tl: TimelineProps = { desde, hasta, vivo, fases: fasesP, clips, multi, ...(res.yo ? { res } : {}) }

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
  // Un clic en una fila la resalta (y lo relacionado, también en la línea de tiempo); dos seguidos la abren.
  const pulsar = async (ses: string, c: Claves, abrir: () => Promise<unknown>) => {
    const k = `${ses}|${c.yo}`
    const t = Date.now()
    if (ultimoPulso && ultimoPulso.k === k && t - ultimoPulso.t < 600) {
      ultimoPulso = undefined
      await update($, resalte, () => ({ ses, yo: c.yo, luz: c.luz }))
      await abrir()
      return
    }
    ultimoPulso = { k, t }
    await update($, resalte, (a: Resalte) => (a.yo === c.yo && a.ses === ses ? NADA : { ses, yo: c.yo, luz: c.luz }))
  }
  const elegida = (ses: string, c: Claves) => res.yo === c.yo && res.ses === ses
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
    const hijos = r.tareas.filter(q => q.padre === t.id)
    const pasosT = hijos.length ? [] : (r.pasos ?? []).filter(pa => tareaDePaso(r, pa) === t.id)
    // Una tarea terminada se pliega, salvo que quede alguna subtarea por hacer.
    const plegada = t.estado === 'finalizada' && hijos.every(hj => hj.estado === 'finalizada')
    const ct = clavesTarea(t)
    const fila = (
      <Button key={`t-${r.sesion}-${t.id}`} plain dimColor={!luce(res, r.sesion, ct)} onPress={() => pulsar(r.sesion, ct, () => abrirPestana($, { tipo: 'tarea', id: t.id, ses: r.sesion, nombre: t.titulo }))}>
        {multi ? <Text color={colorSes(r.sesion)}>▍</Text> : ''}
        <Text bold={elegida(r.sesion, ct)} underline={elegida(r.sesion, ct)} dimColor={!luce(res, r.sesion, ct)}>
          {corta(t.titulo, anchoLado - (t.interrumpida || t.resultado === 'parcial' ? 18 : 8))}
        </Text>
        {t.interrumpida ? <Text color="#D9901A"> · parada</Text> : t.resultado === 'parcial' ? <Text color="#D9901A"> · a medias</Text> : ''}
        {t.correccion ? <Text color="#E24B4A"> ●</Text> : ''}
        {plegada && (hijos.length || pasosT.length) ? <Text dimColor> · {hijos.length || pasosT.length} {hijos.length ? 'subtareas' : 'pasos'}</Text> : ''}
      </Button>
    )
    if (plegada || (hijos.length === 0 && pasosT.length === 0)) return fila
    return (
      <Box flexDirection="column">
        {fila}
        {hijos.slice(-8).map(hj => {
          const ch = clavesTarea(hj)
          const vivo = luce(res, r.sesion, ch)
          return (
            <Button key={`ts-${r.sesion}-${hj.id}`} plain dimColor={!vivo} onPress={() => pulsar(r.sesion, ch, () => abrirPestana($, { tipo: 'tarea', id: hj.id, ses: r.sesion, nombre: hj.titulo }))}>
              {'  '}
              <Text color={vivo ? CATEGORIAS[catDeTarea(r, hj)].color : '#55555E'}>{MARCA[hj.estado].m === '·' ? '■' : MARCA[hj.estado].m} </Text>
              <Text dimColor={hj.estado === 'finalizada' || !vivo} bold={elegida(r.sesion, ch)} underline={elegida(r.sesion, ch)}>
                {corta(hj.titulo, anchoLado - 10)}
              </Text>
            </Button>
          )
        })}
        {hijos.length > 8 && <Text dimColor>{'    '}y {hijos.length - 8} más</Text>}
        {pasosT.slice(-5).map(pa => {
          const cp = clavesPaso(r, pa)
          const vivo = luce(res, r.sesion, cp)
          const dest = r.tareas.find(q => q.id === (pa.sub ?? tareaDePaso(r, pa)))
          return (
            <Button
              key={`pp-${r.sesion}-${pa.id}`}
              plain
              dimColor={!vivo}
              onPress={() => pulsar(r.sesion, cp, async () => (dest ? abrirPestana($, { tipo: 'tarea', id: dest.id, ses: r.sesion, nombre: dest.titulo }) : undefined))}
            >
              {'  '}
              <Text color={vivo ? CATEGORIAS[pa.cat].color : '#55555E'}>{pa.b === undefined ? '▶' : '■'} </Text>
              <Text dimColor={pa.b !== undefined || !vivo} bold={elegida(r.sesion, cp)} underline={elegida(r.sesion, cp)}>
                {corta(nombrePaso(pa), anchoLado - 10)}
              </Text>
            </Button>
          )
        })}
      </Box>
    )
  }
  // Solo las tareas de primer nivel van por grupos; las subtareas van debajo de su petición.
  const primerNivel = tareasVistas.filter(x => !x.t.padre || !x.r.tareas.some(q => q.id === x.t.padre))
  // «Ahora»: lo que se está haciendo en este momento, sesión a sesión.
  const ahoraEl = vistas.map(r => {
    const item = [...r.bloques].reverse().find(b => b.pista === 'items' && b.fin === undefined)
    const trabajando = item !== undefined && (r.sesion === reg?.sesion ? r.ocupada : ocupada(r))
    const tarea = item ? r.tareas.find(t => t.id === item.tarea || t.bloque === item.id) : undefined
    const cmds = r.bloques.filter(b => b.pista !== 'items' && b.fin === undefined)
    const msg = r.mensajes?.[r.mensajes.length - 1]
    const ultimaHecha = [...r.tareas].reverse().find(t => t.estado === 'finalizada')
    const llamadas = (item?.llamadas ?? []).slice(-6).reverse()
    const ancho = anchoLado - 4
    return (
      <Box flexDirection="column" marginBottom={1}>
        {multi && (
          <Text bold>
            <Text color={colorSes(r.sesion)}>■ </Text>
            {corta(nombreSes(r), ancho - 2)}
          </Text>
        )}
        {trabajando && item ? (
          <Box flexDirection="column">
            <Text color="#378ADD" bold>
              ● Trabajando desde hace {dur(ahora - item.inicio)}
            </Text>
            <Button
              key={`ahora-t-${r.sesion}`}
              plain
              onPress={() =>
                abrirPestana($, tarea ? { tipo: 'tarea', id: tarea.id, ses: r.sesion, nombre: tarea.titulo } : { tipo: 'bloque', id: item.id, ses: r.sesion, nombre: item.nombre })
              }
            >
              {corta(tarea?.titulo ?? item.nombre, ancho)} ›
            </Button>
            {(() => {
              const pa = (r.pasos ?? [])[(r.pasos ?? []).length - 1]
              return pa && pa.b === undefined ? (
                <Text>
                  <Text color={CATEGORIAS[pa.cat].color}>▶ </Text>
                  {corta(nombrePaso(pa), ancho - 4)}
                </Text>
              ) : null
            })()}
            {tarea?.padre && r.tareas.some(q => q.id === tarea.padre) && (
              <Text dimColor>Parte de: {corta(r.tareas.find(q => q.id === tarea.padre)!.titulo, ancho - 10)}</Text>
            )}
            <Text dimColor>
              {item.tools} herramientas · {dinero(item.coste)} · {miles(item.tok.i + item.tok.o + item.tok.r + item.tok.w)} tokens
            </Text>
          </Box>
        ) : (
          <Text dimColor>
            Esperando tu mensaje desde las {hora(r.actividad)}
            {ultimaHecha ? `. Lo último: ${corta(ultimaHecha.titulo, ancho)}` : ''}
          </Text>
        )}
        {cmds.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Text bold>Ejecutándose ahora</Text>
            {cmds.map(c => (
              <Box flexDirection="column">
                <Text>
                  <Text color={c.pista === 'validacion' ? '#C2508A' : '#1D9E75'}>▶ </Text>
                  {corta(c.nombre, ancho - 12)} <Text dimColor>· {dur(ahora - c.inicio)}</Text>
                </Text>
                {c.cmd && c.cmd !== c.nombre && <Text dimColor>{corta(una(c.cmd), ancho * 2)}</Text>}
              </Box>
            ))}
          </Box>
        )}
        {trabajando && llamadas.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Text bold>Últimos pasos</Text>
            {llamadas.map(l => (
              <Text>
                <Text dimColor>{hora(l.t)} </Text>
                <Text color={l.ok === undefined ? '#378ADD' : l.ok ? '#1D9E75' : '#E24B4A'}>{l.ok === undefined ? '…' : l.ok ? '✓' : '✗'} </Text>
                {corta(`${l.tool}${l.obj ? ` · ${l.obj}` : ''}`, ancho - 10)}
              </Text>
            ))}
          </Box>
        )}
        {msg && (
          <Box flexDirection="column" marginTop={1}>
            <Text bold>Tu último input</Text>
            <Button key={`ahora-m-${r.sesion}`} plain onPress={() => abrirPestana($, { tipo: 'mensaje', id: msg.id, ses: r.sesion, nombre: msg.titulo ?? msg.texto })}>
              <Text color={TIPOS[msg.tipo].color}>■ {TIPOS[msg.tipo].nombre} </Text>
              <Text dimColor>{hora(msg.t)} </Text>
              {corta(msg.texto, ancho * 2)}
            </Button>
          </Box>
        )}
      </Box>
    )
  })
  const contenidoLado =
    ladoSel === 'ahora'
      ? ahoraEl
      : ladoSel === 'decisiones'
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
          const ts = primerNivel.filter(x => x.t.estado === est && (!fase || x.t.fase === fase || est === 'parati'))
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
          const col = COLOR_ESTADO[est]
          return (
            <Box flexDirection="column" marginBottom={1}>
              <Text>
                <Text backgroundColor={col} color="#ffffff" bold>
                  {` ${MARCA_GRUPO[est]} ${nombre} `}
                </Text>
                <Text color={col} bold>
                  {` ${ts.length}`}
                </Text>
              </Text>
                            {(est === 'finalizada' ? ts.slice(-10) : ts).map(({ t, r }) => filaTarea(t, r))}
            </Box>
          )
        })
  const ladoEl = (
    <Box flexDirection="column" width={anchoLado} paddingLeft={1}>
      <Box flexDirection="row" gap={1} marginBottom={1}>
        <Button key="lado-t" variant={ladoSel !== 'decisiones' && ladoSel !== 'ahora' ? 'primary' : undefined} label="Tareas" onPress={() => update($, lado, () => 'tareas')} />
        <Button
          key="lado-d"
          variant={ladoSel === 'decisiones' ? 'primary' : undefined}
          label={`Decisiones${vistas.some(r => r.decisiones.some(d => d.estado === 'pendiente')) ? ' ●' : ''}`}
          onPress={() => update($, lado, () => 'decisiones')}
        />
        <Button key="lado-a" variant={ladoSel === 'ahora' ? 'primary' : undefined} label={`Ahora${enMarcha ? ' ●' : ''}`} onPress={() => update($, lado, () => 'ahora')} />
      </Box>
      {contenidoLado.some(Boolean) ? (
        contenidoLado
      ) : (
        <Text dimColor>
          {ladoSel === 'decisiones'
            ? 'Sin decisiones todavía.'
            : fase
            ? `Ninguna tarea en el capítulo «${fase}». Pulsa el capítulo otra vez en la línea de tiempo para verlas todas.`
            : 'Aún no hay tareas: cada mensaje tuyo se convierte en una en cuanto lo envías.'}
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
          <Box flexDirection="row" gap={0}>
            <Button key={`tab-${clave(p)}`} variant={clave(p) === clave(cur) ? 'primary' : undefined} label={corta(p.nombre, 24)} onPress={() => update($, activa, () => clave(p))} />
            <Button
              key={`tabx-${clave(p)}`}
              plain
              dimColor={clave(p) !== clave(cur)}
              label=" ×"
              onPress={async () => {
                await update($, pestanas, (l: Pestana[]) => l.filter(q => clave(q) !== clave(p)))
                if (clave(p) === clave(cur)) await update($, activa, () => '')
              }}
            />
          </Box>
        ))}
        <Box flexGrow={1} />
        <Button key="v-min" label="–" onPress={() => update($, modo, (x: string) => (x === 'min' ? 'normal' : 'min'))} />
        <Button key="v-max" label={m === 'max' ? '❐' : '□'} onPress={() => update($, modo, (x: string) => (x === 'max' ? 'normal' : 'max'))} />
        <Button
          key="v-cerrar"
          label="Cerrar todo"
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
  if (p.tipo === 'mensaje') return { r }
  return { r, b: r.bloques.find(q => q.id === p.id) }
}

async function contenidoPestana($: any, e: any, p: Pestana, cols: number): Promise<RenderElement> {
  const { Box, Text, Button, Input } = $.ui.resolve(e)
  const { r, t, b, d } = buscar(p)
  const ahora = Date.now()
  if (!r) return <Text dimColor>Esta sesión ya no está disponible.</Text>
  if (p.tipo === 'mensaje') {
    const msg = r.mensajes?.find(q => q.id === p.id)
    if (!msg) return <Text dimColor>Este mensaje ya no está en el registro.</Text>
    const tipo = TIPOS[msg.tipo]
    const tarea = msg.tarea ? r.tareas.find(q => q.id === msg.tarea) : undefined
    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" gap={1}>
          <Text backgroundColor={tipo.color} color="#ffffff" bold>
            {` ${tipo.nombre} `}
          </Text>
          <Text dimColor>
            {fecha(msg.t)}
            {todas().length > 1 ? ` · ${nombreSes(r)}` : ''}
          </Text>
        </Box>
        <Text>{msg.texto}</Text>
        {itemsDe(r, msg.id).length === 0 && msg.items && <Text dimColor>Solo una pregunta o comentario: no abrió ninguna tarea.</Text>}
        {itemsDe(r, msg.id).length > 0 && (
          <Box flexDirection="column">
            <Text bold>Tareas en las que se trabaja con este input</Text>
            {itemsDe(r, msg.id).map(q => (
              <Button key={`msg-pet-${q.id}`} plain onPress={() => abrirPestana($, { tipo: 'tarea', id: q.id, ses: r.sesion, nombre: q.titulo })}>
                <Text color={MARCA[q.estado].c}>{MARCA[q.estado].m} </Text>
                {q.titulo}
              </Button>
            ))}
          </Box>
        )}
        {tarea && itemsDe(r, msg.id).length === 0 && !msg.items && (
          <Button key={`msg-tarea-${msg.id}`} plain onPress={() => abrirPestana($, { tipo: 'tarea', id: tarea.id, ses: r.sesion, nombre: tarea.titulo })}>
            <Text dimColor>Tarea: </Text>
            {tarea.titulo} ›
          </Button>
        )}
      </Box>
    )
  }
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
      if (res.usage) haikuPendiente += precioHaiku(res.usage)
      await update($, analisis, (m: Record<string, Analisis>) => ({ ...m, [anaId]: { ideas, coste: precioHaiku(res.usage), t: Date.now() } }))
    } finally {
      await update($, analizando, () => '')
    }
  }

  const chips = [...porTool.entries()].sort((a, b) => b[1] - a[1])
  const padreT = t?.padre ? r.tareas.find(q => q.id === t.padre) : undefined
  const hijas = t ? r.tareas.filter(q => q.padre === t.id) : []
  const ultimoInput = t ? mensajesDe(r, t).pop() : undefined
  const hermanas = t && ultimoInput && t.id.startsWith('turno:') ? itemsDe(r, ultimoInput.id).filter(q => q.id !== t.id) : []
  const inputs = t && !t.padre ? mensajesDe(r, t) : []
  // Lo que hizo el agente en esta tarea (o subtarea), por categoría.
  const pasosTab = t ? (r.pasos ?? []).filter(pa => (t.padre ? pa.sub === t.id : tareaDePaso(r, pa) === t.id)) : []
  const porCat = new Map<Categoria, number>()
  for (const pa of pasosTab) porCat.set(pa.cat, (porCat.get(pa.cat) ?? 0) + Math.max(1000, (pa.b ?? ahora) - pa.a))
  const totalCat = [...porCat.values()].reduce((a, b) => a + b, 0)
  const anchoBarra = Math.max(20, Math.min(60, cols - 20))
  const pasosEl = pasosTab.length ? (
    <Box flexDirection="column" borderStyle="round" borderColor="#3A3950" paddingX={1}>
      <Text bold color="#B8B4F0">Qué ha hecho el agente</Text>
      <Box flexDirection="row" height={1}>
        {[...porCat.entries()].map(([k, v]) => (
          <Box width={Math.max(1, Math.round((v / totalCat) * anchoBarra))} height={1} backgroundColor={CATEGORIAS[k].color} />
        ))}
      </Box>
      <Text>
        {[...porCat.entries()].map(([k, v], i) => (
          <Text>
            {i ? '  ' : ''}
            <Text color={CATEGORIAS[k].color}>■ </Text>
            {CATEGORIAS[k].nombre} <Text dimColor>{dur(v)}</Text>
          </Text>
        ))}
      </Text>
      {pasosTab.slice(-12).map(pa => (
        <Text>
          <Text dimColor>{hora(pa.a)} </Text>
          <Text color={CATEGORIAS[pa.cat].color}>{pa.b === undefined ? '▶' : '■'} </Text>
          {corta(nombrePaso(pa), cols - 24)}
          <Text dimColor> · {dur((pa.b ?? ahora) - pa.a)}</Text>
          {pa.fallos ? <Text color="#E24B4A"> · {pa.fallos} con error</Text> : ''}
        </Text>
      ))}
    </Box>
  ) : null
  const inputsEl =
    inputs.length > 1 ? (
      <Box flexDirection="column" borderStyle="round" borderColor="#3A3950" paddingX={1}>
        <Text bold color="#B8B4F0">Inputs que la han ido pidiendo</Text>
        {inputs.slice(-8).map(mi => (
          <Button key={`in-${t!.id}-${mi.id}`} plain onPress={() => abrirPestana($, { tipo: 'mensaje', id: mi.id, ses: r.sesion, nombre: mi.titulo ?? mi.texto })}>
            <Text color={(TIPOS[mi.tipo] ?? TIPOS.encargo).color}>■ </Text>
            <Text dimColor>{hora(mi.t)} </Text>
            {corta(mi.texto, cols - 20)}
          </Button>
        ))}
      </Box>
    ) : null
  const bloquesHijas = r.bloques.filter(x => x.pista === 'items' && x.tarea !== undefined && hijas.some(hj => hj.id === x.tarea))
  const subtareasEl =
    hijas.length || hermanas.length ? (
      <Box flexDirection="column" borderStyle="round" borderColor="#3A3950" paddingX={1}>
        {hijas.length > 0 && (
          <Text bold color="#B8B4F0">
            Subtareas <Text dimColor>{hijas.filter(hj => hj.estado === 'finalizada').length}/{hijas.length} hechas · con ellas {bloquesHijas.reduce((n, x) => n + x.tools, bl?.tools ?? 0)} herramientas · {dinero(bloquesHijas.reduce((n, x) => n + x.coste, bl?.coste ?? 0))}</Text>
          </Text>
        )}
        {hijas.map(hj => {
          const c = CATEGORIAS[catDeTarea(r, hj)]
          return (
            <Button key={`sub-${hj.id}`} plain onPress={() => abrirPestana($, { tipo: 'tarea', id: hj.id, ses: r.sesion, nombre: hj.titulo })}>
              <Text color={c.color}>{MARCA[hj.estado].m === '·' ? '■' : MARCA[hj.estado].m} </Text>
              <Text dimColor={hj.estado === 'finalizada'}>{hj.titulo}</Text>
              <Text color={c.color}> · {c.nombre}</Text>
            </Button>
          )
        })}
        {hermanas.length > 0 && <Text bold color="#B8B4F0">Del mismo input</Text>}
        {hermanas.map(hj => (
          <Button key={`her-${hj.id}`} plain onPress={() => abrirPestana($, { tipo: 'tarea', id: hj.id, ses: r.sesion, nombre: hj.titulo })}>
            <Text color={MARCA[hj.estado].c}>{MARCA[hj.estado].m} </Text>
            {hj.titulo}
          </Button>
        ))}
      </Box>
    ) : null
  const colEst = t?.interrumpida || (t?.resultado === 'parcial' && t.estado !== 'finalizada') ? '#D9901A' : t ? COLOR_ESTADO[t.estado] : '#7A8290'
  const estEtq = t?.interrumpida ? `Parada a las ${hora(t.interrumpida)}` : t?.resultado === 'parcial' && t.estado !== 'finalizada' ? 'A medias' : estTxt
  const todos = [...(bl ? [bl] : []), ...bloquesHijas]
  const sumaTok = todos.reduce((n, x) => n + x.tok.i + x.tok.o + x.tok.r + x.tok.w, 0)
  const dato = (et: string, v: string, color?: string) => (
    <Box flexDirection="column" borderStyle="round" borderColor="#3A3950" paddingX={1}>
      <Text dimColor>{et}</Text>
      <Text bold color={color}>
        {v}
      </Text>
    </Box>
  )
  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="column" borderStyle="round" borderColor={colEst} paddingX={1}>
        <Text>
          <Text backgroundColor={colEst} color="#ffffff" bold>
            {` ${t ? MARCA_GRUPO[t.estado] : '·'} ${estEtq} `}
          </Text>
          <Text dimColor>
            {t?.fase ? `  ${t.fase}` : ''}
            {bl ? `  ${hora(bl.inicio)}–${bl.fin ? hora(bl.fin) : 'ahora'}` : ''}
            {multi(r)}
          </Text>
        </Text>
        <Text bold size="heading">
          {exp?.titular ?? titulo}
        </Text>
        {exp && exp.titular !== titulo && <Text dimColor>{titulo}</Text>}
        {t?.correccion && <Text color="#E24B4A">Corregido por el visor: {t.correccion}</Text>}
        {padreT && (
          <Button key={`padre-${t!.id}`} plain onPress={() => abrirPestana($, { tipo: 'tarea', id: padreT.id, ses: r.sesion, nombre: padreT.titulo })}>
            <Text dimColor>Parte de la petición: </Text>
            <Text underline>{padreT.titulo}</Text> ›
          </Button>
        )}
        {t?.pedido && (
          <Box flexDirection="row" marginTop={1}>
            <Text color={ultimoInput ? (TIPOS[ultimoInput.tipo] ?? TIPOS.encargo).color : '#6C8EEF'}>▌ </Text>
            <Box flexDirection="column" flexGrow={1}>
              <Text dimColor>{inputs.length > 1 ? 'Lo último que pediste' : 'Lo que pediste'}</Text>
              <Text italic>{corta(t.pedido, 400)}</Text>
            </Box>
          </Box>
        )}
      </Box>
      {bl && (
        <Box flexDirection="row" flexWrap="wrap" gap={1}>
          {dato('Duración', dur((bl.fin ?? ahora) - bl.inicio))}
          {dato('Coste API', dinero(todos.reduce((n, x) => n + x.coste, 0)))}
          {dato('Herramientas', String(todos.reduce((n, x) => n + x.tools, 0)))}
          {dato('Pasos', String(pasosTab.length))}
          {dato('Tokens', `${Math.round(sumaTok / 1000)}k`)}
          {hijas.length > 0 && dato('Subtareas', `${hijas.filter(hj => hj.estado === 'finalizada').length}/${hijas.length}`, '#1D9E75')}
        </Box>
      )}
      {exp && (
        <Box flexDirection="column" borderStyle="round" borderColor={colEst} paddingX={1}>
          <Text bold color={colEst}>
            Resultado
          </Text>
          {campo('Antes', exp.antes)}
          {campo('Ahora', exp.ahora)}
          {campo('Por qué importa', exp.porQue)}
          {campo('Ejemplo', exp.ejemplo)}
          {campo('Comprobado', exp.comprobado, '#1D9E75')}
          {campo('Sin comprobar', exp.sinComprobar, '#D9901A')}
          {campo('Siguiente', exp.siguiente, '#6C8EEF')}
          {capa('porque', 'Por qué así', exp.porQueAsi)}
          {capa('detalle', 'Detalle', exp.detalle)}
          {capa('tecnico', 'Técnico', exp.tecnico)}
          {exp.auto && <Text dimColor>Resumen automático de la respuesta de Claude{t?.costeResumen !== undefined ? ` · ${t.costeResumen.toFixed(3)} $` : ''}.</Text>}
        </Box>
      )}
      {!exp && t && <Text dimColor>{t.id.startsWith('turno:') && t.estado === 'ejecutando' ? 'El resumen aparecerá cuando Claude termine el turno.' : 'Claude aún no ha explicado esta tarea.'}</Text>}
      {pasosEl}
      {subtareasEl}
      {inputsEl}
      {bl && (
        <Box flexDirection="column" borderStyle="round" borderColor="#3A3950" paddingX={1}>
          <Text bold color="#B8B4F0">
            Consumo de esta tarea
          </Text>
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
          </Box>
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
