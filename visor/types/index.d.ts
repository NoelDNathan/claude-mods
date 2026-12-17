/** Las tres pistas de la línea temporal. */
export type Pista = 'items' | 'terminal' | 'validacion'

/** Estado de un bloque: solo se muestra con color. */
export type EstadoBloque = 'ok' | 'fallo' | 'parado' | 'marcha'

export type EstadoTarea = 'parati' | 'planeando' | 'espera' | 'ejecutando' | 'validando' | 'finalizada'

export type EstadoDecision = 'pendiente' | 'asumida' | 'aprobada'

/** Tokens: entrada nueva, salida, caché leída, caché escrita. */
export type Tok = { i: number; o: number; r: number; w: number }

/** Una llamada a una herramienta dentro de un bloque. */
export type Llamada = { t: number; tool: string; obj: string; ms?: number; ok?: boolean }

export type Bloque = {
  id: string
  pista: Pista
  nombre: string
  fase?: string
  tarea?: string
  inicio: number
  fin?: number
  estado: EstadoBloque
  tools: number
  coste: number
  tok: Tok
  /** Tamaño del contexto al cerrar el último paso del bloque. */
  ctx?: number
  dec: number
  /** El comando completo, cuando el nombre es su descripción corta. */
  cmd?: string
  bugs: number
  llamadas?: Llamada[]
}

/** Cómo se explica una tarea, por capas. Sin códigos que haya que recordar. */
export type Explicacion = {
  titular: string
  antes?: string
  ahora?: string
  porQue?: string
  ejemplo?: string
  comprobado?: string
  sinComprobar?: string
  siguiente?: string
  porQueAsi?: string
  detalle?: string
  tecnico?: string
  /** La escribió el visor (con Haiku) a partir de la respuesta final del turno. */
  auto?: boolean
}

export type Tarea = {
  id: string
  titulo: string
  estado: EstadoTarea
  fase?: string
  inicio: number
  fin?: number
  exp?: Explicacion
  /** Bloque de la pista Ítems que mide esta tarea. */
  bloque?: string
  /** Solo para las tareas «Para ti»: ya hecha. */
  hecha?: boolean
  /** El estado lo corrigió el visor (por ejemplo, una prueba que falla). */
  correccion?: string
  /** Tareas automáticas de turno: lo que pidió el usuario, ya limpio. */
  pedido?: string
  /** Lo que costó el resumen automático. */
  costeResumen?: number
}

export type Decision = {
  id: string
  texto: string
  estado: EstadoDecision
  fecha: number
  opciones?: string[]
  motivo?: string
  respuesta?: string
  tarea?: string
}

export type Fase = { nombre: string; inicio: number; fin?: number }

/** Lo que cada sesión escribe en su propio fichero. */
export type Registro = {
  v: 1
  sesion: string
  titulo: string
  carpeta: string
  inicio: number
  actividad: number
  /** Último mensaje del usuario. */
  usuario: number
  ocupada: boolean
  coste: number
  fases: Fase[]
  bloques: Bloque[]
  tareas: Tarea[]
  decisiones: Decision[]
}

/** Una pestaña de la ventana de detalle. */
export type Pestana = { tipo: 'bloque' | 'tarea' | 'decision'; id: string; ses: string; nombre: string }

/** Resultado del análisis de eficiencia de una tarea. */
export type Analisis = { ideas: string[]; coste: number; t: number }

declare module 'claude-code' {
  interface PluginState {
    visor: {
      /** Sube cada vez que hay datos nuevos que dibujar. */
      tick: Shaped<number>
      /** Sesiones marcadas, separadas por salto de línea; '' = las de por defecto. */
      sel: Shaped<string>
      fase: Shaped<string>
      /** Minutos de la ventana de tiempo; 0 = sin límite. */
      ventana: Shaped<number>
      /** Menú abierto en la barra: '', 'sesiones', 'fase' o 'ventana'. */
      menu: Shaped<string>
      busca: Shaped<string>
      lado: Shaped<string>
      pestanas: Shaped<Pestana[]>
      activa: Shaped<string>
      /** 'normal', 'max' o 'min'. */
      modo: Shaped<string>
      /** Capas abiertas en las pestañas, como 'idTarea:detalle'. */
      abiertas: Shaped<string[]>
      filtroTool: Shaped<string>
      analisis: Shaped<Record<string, Analisis>>
      analizando: Shaped<string>
      escrito: Shaped<Record<string, string>>
      /** Respuesta preparada desde otra sesión, para enviarla desde aquí. */
      preparada: Shaped<string>
    }
  }
}
