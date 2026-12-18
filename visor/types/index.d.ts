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
  /** Mensaje del usuario que abrió este turno. */
  mensaje?: string
  /** Mensajes del usuario que han ido pidiendo esta tarea. */
  mensajes?: string[]
  /** Tarea de la que esta es subtarea (una petición del usuario). */
  padre?: string
  /** Cómo quedó la petición al acabar el turno, según el resumen. */
  resultado?: 'hecha' | 'parcial' | 'pendiente'
  /** Lo que costó el resumen automático. */
  costeResumen?: number
  /** Hora a la que se interrumpió (turno parado o sesión cerrada). */
  interrumpida?: number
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

/** Qué tipo de mensaje escribió el usuario. */
export type TipoMensaje = 'pregunta' | 'encargo' | 'mejora' | 'problema' | 'decision' | 'seguir' | 'comando'

/** Clase de trabajo de un paso del agente. */
export type Categoria = 'revisar' | 'programar' | 'probar' | 'investigar' | 'ejecutar' | 'coordinar' | 'documentar' | 'entregar'

/** Un tramo seguido de trabajo de la misma clase: «Revisar · 6 pasos», «Programar: register.tsx». */
export type Paso = {
  id: string
  cat: Categoria
  a: number
  b?: number
  /** Llamadas a herramientas que lo forman. */
  n: number
  /** Archivos o comandos que tocó (hasta 8). */
  objs: string[]
  fallos?: number
  /** Tarea de primer nivel a la que pertenece. */
  tarea?: string
  /** Subtarea (paso del plan) en curso cuando se hizo. */
  sub?: string
}

/** Un mensaje del usuario, tal como lo escribió (sin avisos del sistema). */
export type Mensaje = {
  id: string
  t: number
  texto: string
  tipo: TipoMensaje
  /** El tipo lo decidió Haiku (si no, reglas sencillas). */
  porHaiku?: boolean
  /** Título corto que puso Haiku. */
  titulo?: string
  /** Peticiones concretas que contiene, según Haiku (títulos). */
  tareas?: string[]
  /** Lo que dijo Haiku: cada entrada es una tarea nueva (titulo) o una que ya existía (id). */
  peticiones?: { id?: string; titulo: string }[]
  /** Ya se aplicaron las peticiones a las tareas. */
  aplicado?: boolean
  /** Tareas en las que se trabaja con este mensaje. */
  items?: string[]
  /** Tarea automática del turno que abrió este mensaje. */
  tarea?: string
  /** Turno que ya estaba en marcha cuando llegó el mensaje (escrito mientras Claude trabajaba). */
  durante?: string
}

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
  /** Mensajes del usuario (registros antiguos no lo tienen). */
  mensajes?: Mensaje[]
  /** Lo que ha ido haciendo el agente, por categoría (registros antiguos no lo tienen). */
  pasos?: Paso[]
}

/** Una pestaña de la ventana de detalle. */
/** Lo resaltado en la línea de tiempo y el inspector: el elemento elegido y las claves que enciende. */
export type Resalte = { ses: string; yo: string; luz: string[] }
export type Pestana = { tipo: 'bloque' | 'tarea' | 'decision' | 'mensaje'; id: string; ses: string; nombre: string }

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
      /** Selección compartida entre la línea de tiempo y el inspector; yo '' = nada. */
      resalte: Shaped<Resalte>
    }
  }
}
