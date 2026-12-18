// Línea temporal del visor: se dibuja en el hilo de la interfaz, con su propio
// reloj para la animación de lo que está en marcha y con el puntero para el
// tooltip y los clics. Los clics se envían al módulo de hooks con `post`.
import type { ClientModule, ClientSurface, JsonValue } from 'claude-code'
import type { Resalte } from '../types'

export type ClipP = {
  id: string
  /** Identidad para resaltar: varios clips de la misma tarea comparten la suya. */
  yo: string
  ses: string
  p: 'usuario' | 'items' | 'pasos' | 'terminal' | 'validacion'
  n: string
  a: number
  b: number | null
  s: 'ok' | 'fallo' | 'parado' | 'marcha'
  tl: number
  c: number
  d: number
  g: number
  tok: number
  sn: string
  sc: string
  /** Color propio (mensajes del usuario, según su tipo). */
  col?: string
  /** Tipo del mensaje o categoría del paso, para el tooltip. */
  k?: string
  /** Líneas de más en el tooltip (archivos o comandos de un paso). */
  extra?: string[]
  /** Claves del clip. */
  rel?: string[]
  /** Claves que enciende al seleccionarlo: se ven los clips que tienen alguna en `rel`; el resto se apaga. */
  luz?: string[]
}
export type FaseP = { n: string; a: number; b: number | null; pr: number; act: boolean }
export type TimelineProps = {
  desde: number
  hasta: number
  vivo: boolean
  fases: FaseP[]
  clips: ClipP[]
  multi: boolean
  /** Selección compartida con el inspector. */
  res?: Resalte
}

type Mem = { tools: Record<string, number>; flash: Record<string, number>; down?: string; ult?: { id: string; t: number }; prop?: string }
type Estado = { frame: number; hover?: string; px?: number; py?: number; res?: Resalte; mem: Mem }

const LABEL = 11
const COLOR: Record<ClipP['p'], string> = { usuario: '#6C8EEF', items: '#7F77DD', pasos: '#5E6B7A', terminal: '#1D9E75', validacion: '#C2508A' }
const ESTADO: Record<Exclude<ClipP['s'], 'ok'>, string> = { fallo: '#E24B4A', parado: '#D9901A', marcha: '#378ADD' }
const FASES = ['#4E4A8C', '#2F6B5A', '#7A4A2E', '#3D5F86', '#6B3F66', '#5A6B2F']
const NOMBRE_PISTA: Record<ClipP['p'], string> = { usuario: 'Input', items: 'Tareas', pasos: 'Pasos', terminal: 'Terminal', validacion: 'Validación' }
const ALTO: Record<ClipP['p'], number> = { usuario: 1, items: 2, pasos: 1, terminal: 1, validacion: 1 }

function dur(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`
}

function hora(t: number): string {
  const d = new Date(t)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function dinero(usd: number): string {
  return usd < 0.01 ? '<0,01 $' : `${usd.toFixed(2).replace('.', ',')} $`
}

type Puesto = { c: ClipP; x: number; w: number; y: number; h: number }

const Timeline: ClientModule<TimelineProps, Estado> = (props, surface: ClientSurface<Estado>) => {
  const { Box, Text } = surface.elements
  const st: Estado = surface.state ?? { frame: 0, mem: { tools: {}, flash: {} } }
  const ahora = Date.now()
  const hayMarcha = props.clips.some(c => c.b === null && c.s === 'marcha')

  if (surface.state === undefined) {
    surface.setState(st)
    surface.every(150, () => {
      const s = surface.state
      if (!s) return
      const anima = !surface.isMotionReduced && surface.isWindowFocused
      if (anima || s.frame % 7 === 0) surface.setState({ ...s, frame: s.frame + 1 })
      else s.frame += 1
    })
  }

  const cols = surface.columns
  if (cols <= LABEL + 4) return <Box width="100%" height={6} />

  const desde = props.desde
  const hasta = props.vivo ? Math.max(props.hasta, ahora) : props.hasta
  const W = cols - LABEL - 1
  const span = Math.max(1, hasta - desde)
  const x = (t: number) => LABEL + Math.round(((Math.min(Math.max(t, desde), hasta) - desde) / span) * W)

  // Destello de contadores: cuando un bloque suma herramientas desde la última vez.
  for (const c of props.clips) {
    const antes = st.mem.tools[c.id]
    if (antes !== undefined && c.tl > antes) st.mem.flash[c.id] = ahora + 900
    st.mem.tools[c.id] = c.tl
  }

  // Reparto en líneas: dos bloques que se solapan van en líneas distintas.
  const puestos: Puesto[] = []
  const filasPista: { p: ClipP['p']; y: number; h: number }[] = []
  let y = 2
  for (const p of ['usuario', 'items', 'pasos', 'terminal', 'validacion'] as const) {
    const lista = props.clips.filter(c => c.p === p).sort((a, b) => a.a - b.a)
    if (p === 'pasos' && lista.length === 0) continue
    const finLinea: number[] = []
    const linea: number[] = []
    for (const c of lista) {
      const xa = x(c.a)
      const xb = Math.max(xa + 1, x(c.b ?? ahora))
      let l = finLinea.findIndex(f => f < xa)
      if (l < 0) {
        l = finLinea.length
        finLinea.push(xb)
      } else finLinea[l] = xb
      linea.push(l)
    }
    const lineas = Math.max(1, finLinea.length)
    const alt = ALTO[p]
    lista.forEach((c, i) => {
      const xa = x(c.a)
      const xb = Math.max(xa + 1, x(c.b ?? ahora))
      puestos.push({ c, x: xa, w: xb - xa, y: y + (linea[i] ?? 0) * alt, h: alt })
    })
    filasPista.push({ p, y, h: lineas * alt })
    y += lineas * alt + 1
  }
  const alto = y

  const enPunto = (px: number, py: number) =>
    [...puestos].reverse().find(q => px >= q.x && px < q.x + q.w && py >= q.y && py < q.y + q.h)

  surface.onPointer(ev => {
    const s = surface.state ?? st
    if (ev.type === 'leave') {
      if (s.hover !== undefined) surface.setState({ ...s, hover: undefined })
      return
    }
    if (ev.type === 'move' || ev.type === 'enter') {
      const q = enPunto(ev.x, ev.y)
      if (q?.c.id !== s.hover || (q && (s.px !== ev.x || s.py !== ev.y)))
        surface.setState({ ...s, hover: q?.c.id, px: ev.x, py: ev.y })
      return
    }
    if (ev.type === 'down') {
      s.mem.down = enPunto(ev.x, ev.y)?.c.id ?? (ev.y === 0 ? `fase:${ev.x}` : undefined)
      return
    }
    if (ev.type === 'up') {
      const q = enPunto(ev.x, ev.y)
      if (q && q.c.id === s.mem.down) {
        const t = Date.now()
        const suyo: Resalte = { ses: q.c.ses, yo: q.c.yo, luz: q.c.luz ?? [] }
        if (s.mem.ult && s.mem.ult.id === q.c.id && t - s.mem.ult.t < 450) {
          s.mem.ult = undefined
          surface.setState({ ...s, res: suyo })
          surface.post({ tipo: 'resaltar', res: suyo } as unknown as JsonValue)
          surface.post({ tipo: 'abrir', id: q.c.id, ses: q.c.ses } as JsonValue)
        } else {
          s.mem.ult = { id: q.c.id, t }
          const mismo = s.res && s.res.yo === suyo.yo && s.res.ses === suyo.ses
          surface.setState({ ...s, res: mismo ? undefined : suyo })
          surface.post({ tipo: 'resaltar', res: mismo ? null : suyo } as unknown as JsonValue)
        }
      } else if (!q && ev.y > 1 && s.mem.down === undefined && s.res !== undefined) {
        surface.setState({ ...s, res: undefined })
        surface.post({ tipo: 'resaltar', res: null } as JsonValue)
      } else if (ev.y === 0 && s.mem.down?.startsWith('fase:')) {
        const t = desde + ((ev.x - LABEL) / W) * span
        const f = props.fases.find(f => t >= f.a && t <= (f.b ?? hasta))
        if (f) surface.post({ tipo: 'fase', n: f.n } as JsonValue)
      }
      s.mem.down = undefined
    }
  })

  const anima = !surface.isMotionReduced
  const frame = st.frame

  // Banda de capítulos (fases) con su progreso.
  const banda = props.fases.map((f, i) => {
    const xa = x(f.a)
    const w = Math.max(1, x(f.b ?? hasta) - xa)
    const col = FASES[i % FASES.length]!
    const lleno = Math.round(w * Math.min(1, Math.max(0, f.pr)))
    return (
      <Box position="absolute" top={0} left={xa} width={w} height={1} backgroundColor={col}>
        <Box position="absolute" top={0} left={0} width={lleno} height={1} backgroundColor={f.act ? '#8C86E8' : '#6C68B8'} />
        <Box position="absolute" top={0} left={0} width={w} height={1}>
          <Text color="#ffffff" bold={f.act} wrap="truncate-end">
            {w >= 4 ? ` ${f.n}` : ''}
          </Text>
        </Box>
      </Box>
    )
  })

  // Regla de tiempo.
  const pasos = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440]
  const minCol = span / 60000 / W
  const paso = pasos.find(p => p / minCol >= 9) ?? 1440
  const regla: JSX.Element[] = []
  const primera = Math.ceil(desde / (paso * 60000)) * paso * 60000
  for (let t = primera; t <= hasta; t += paso * 60000) {
    const xt = x(t)
    if (xt + 6 > cols) break
    regla.push(
      <Box position="absolute" top={1} left={xt} height={1}>
        <Text dimColor>{`▏${hora(t)}`}</Text>
      </Box>,
    )
  }

  const etiquetas = filasPista.map(f => (
    <Box position="absolute" top={f.y} left={0} width={LABEL - 1} height={1}>
      <Text dimColor bold>
        {NOMBRE_PISTA[f.p]}
      </Text>
    </Box>
  ))
  const sinMensajes =
    !props.clips.some(c => c.p === 'usuario') && filasPista[0] ? (
      <Box position="absolute" top={filasPista[0].y} left={LABEL} height={1}>
        <Text dimColor>Tus inputs aparecerán aquí, con un color por tipo.</Text>
      </Box>
    ) : null
  const separadores = filasPista.slice(1).map(f => (
    <Box position="absolute" top={f.y - 1} left={LABEL} width={W} height={1}>
      <Text dimColor>{'┄'.repeat(Math.max(0, W))}</Text>
    </Box>
  ))

  // Selección: el clip elegido y lo que comparte tarea con él se ven; el resto se apaga.
  // Lo que se elige en el inspector llega por props; un clic aquí se ve al momento y se envía.
  const deProps = JSON.stringify(props.res ?? null)
  if (st.mem.prop !== deProps) {
    st.mem.prop = deProps
    st.res = props.res
  }
  const res = st.res
  const claves = new Set(res?.luz ?? [])
  const encendido = (c: ClipP) => !res || (c.ses === res.ses && (c.yo === res.yo || (c.rel ?? []).some(k => claves.has(k))))
  const apagar = (hex: string) => {
    const m = /^#([0-9a-f]{6})$/i.exec(hex)
    if (!m) return hex
    const n = parseInt(m[1]!, 16)
    const mezcla = (v: number) => Math.round(v * 0.28 + 0x1a * 0.72)
    return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => mezcla(v).toString(16).padStart(2, '0')).join('')}`
  }

  const clips = puestos.map(q => {
    const c = q.c
    const vivo = encendido(c)
    const enMarcha = c.b === null && c.s === 'marcha'
    const fondoVivo = c.col ?? (c.s === 'ok' ? COLOR[c.p] : ESTADO[c.s])
    const fondo = vivo ? fondoVivo : apagar(fondoVivo)
    const flash = (st.mem.flash[c.id] ?? 0) > ahora
    const tiempo = dur((c.b ?? ahora) - c.a)
    const meta = `${c.tl} tools · ${dinero(c.c)}${c.d ? ` · ◆${c.d}` : ''}${c.g ? ` · ✱${c.g}` : ''}`
    const partes: JSX.Element[] = []
    if (enMarcha && anima) {
      const off = frame % 4
      const rayas = '╱   '.repeat(Math.ceil(q.w / 4) + 1).slice(off, off + q.w)
      for (let r = 0; r < q.h; r++)
        partes.push(
          <Box position="absolute" top={r} left={0} width={q.w} height={1}>
            <Text color="#7DB6EE">{rayas}</Text>
          </Box>,
        )
    }
    if (q.w >= 6 && c.p === 'pasos') {
      partes.push(
        <Box position="absolute" top={0} left={0} width={q.w} height={1}>
          <Text color={vivo ? '#ffffff' : '#7C7C86'} wrap="truncate-end">{` ${c.n}`}</Text>
        </Box>,
      )
    } else if (q.w >= 6) {
      const nombre = enMarcha ? `${c.n} · ${tiempo}` : c.n
      partes.push(
        <Box position="absolute" top={0} left={props.multi ? 1 : 0} width={q.w - (props.multi ? 1 : 0)} height={1}>
          <Text color={vivo ? '#ffffff' : '#7C7C86'} bold={vivo} underline={!!res && c.yo === res.yo && c.ses === res.ses} wrap="truncate-end" backgroundColor={enMarcha ? fondo : undefined}>
            {` ${nombre}`}
          </Text>
        </Box>,
      )
      if (q.h >= 2 && q.w >= 14)
        partes.push(
          <Box position="absolute" top={1} left={props.multi ? 1 : 0} width={q.w - (props.multi ? 1 : 0)} height={1}>
            <Text color={!vivo ? '#6E6E78' : flash ? '#FFE28A' : '#E8E6FF'} bold={flash} wrap="truncate-end" backgroundColor={enMarcha ? fondo : undefined}>
              {` ${meta}`}
            </Text>
          </Box>,
        )
    } else if (c.g > 0) {
      partes.push(
        <Box position="absolute" top={0} left={0} width={1} height={1}>
          <Text color="#FF6B6B">●</Text>
        </Box>,
      )
    }
    if (props.multi)
      partes.push(<Box position="absolute" top={0} left={0} width={1} height={q.h} backgroundColor={c.sc} />)
    if (enMarcha) {
      const late = anima ? Math.floor(frame / 3) % 2 === 0 : true
      partes.push(
        <Box position="absolute" top={0} left={Math.max(0, q.w - 1)} width={1} height={q.h} backgroundColor={late ? '#BFE0FF' : '#5AA2EA'} />,
      )
    }
    return (
      <Box position="absolute" top={q.y} left={q.x} width={q.w} height={q.h} backgroundColor={fondo}>
        {partes}
      </Box>
    )
  })

  // Tooltip con todos los datos del bloque bajo el puntero.
  let tip: JSX.Element | null = null
  const sobre = puestos.find(q => q.c.id === st.hover)
  if (sobre) {
    const c = sobre.c
    const est = { ok: 'Hecho', fallo: 'Falló', parado: 'Parado', marcha: 'En marcha' }[c.s]
    const ancho = Math.max(20, cols - 8)
    const trozos = (txt: string) => {
      const out: string[] = []
      for (let i = 0; i < txt.length && out.length < 4; i += ancho) out.push(txt.slice(i, i + ancho))
      return out
    }
    const lineas = c.p === 'pasos'
      ? [c.n, `${c.k ?? 'Paso'} · ${hora(c.a)}–${c.b ? hora(c.b) : 'ahora'} · ${dur((c.b ?? ahora) - c.a)} · ${c.tl} ${c.tl === 1 ? 'llamada' : 'llamadas'}${c.g ? ` · ${c.g} con error` : ''}`, ...(c.extra ?? []), ...(props.multi ? [`Sesión: ${c.sn}`] : []), 'Clic: resaltar lo relacionado · doble clic: abrir la tarea']
      : c.p === 'usuario' ? [...trozos(c.n), `${c.k ?? 'Mensaje'} · ${hora(c.a)}`, ...(props.multi ? [`Sesión: ${c.sn}`] : []), 'Clic: resaltar sus tareas · doble clic: verlo entero'] : [
      c.n,
      `${est} · ${hora(c.a)}–${c.b ? hora(c.b) : 'ahora'} · ${dur((c.b ?? ahora) - c.a)}`,
      `${c.tl} herramientas · ${dinero(c.c)} · ${Math.round(c.tok / 1000)}k tokens`,
      ...(c.extra ?? []),
      ...(c.d || c.g ? [`${c.d} decisiones · ${c.g} bugs`] : []),
      ...(props.multi ? [`Sesión: ${c.sn}`] : []),
      'Clic: resaltar lo relacionado · doble clic: abrir',
    ]
    const ultimo = lineas.length - 1
    const tw = Math.min(cols - 2, Math.max(...lineas.map(l => l.length)) + 4)
    const px = st.px ?? sobre.x
    const py = st.py ?? sobre.y
    const left = Math.max(0, Math.min(px + 2, cols - tw))
    const top = py + lineas.length + 3 < alto ? py + 1 : Math.max(0, py - lineas.length - 2)
    tip = (
      <Box position="absolute" top={top} left={left} width={tw} flexDirection="column" borderStyle="round" borderColor="#8C86E8" backgroundColor="#1E1D2B" paddingX={1}>
        {lineas.map((l, i) => (
          <Text bold={c.p !== 'usuario' && i === 0} dimColor={i === ultimo} wrap="truncate-end" color="#ffffff">
            {l}
          </Text>
        ))}
      </Box>
    )
  }

  const vacio =
    props.clips.length === 0 ? (
      <Box position="absolute" top={3} left={LABEL} height={1}>
        <Text dimColor>Aún no hay actividad en este rango de tiempo.</Text>
      </Box>
    ) : null

  return (
    <Box width="100%" height={Math.max(alto, 8)} position="relative">
      {banda}
      {regla}
      {etiquetas}
      {sinMensajes}
      {separadores}
      {clips}
      {vacio}
      {tip}
    </Box>
  )
}

export default Timeline
