# visor

Panel `/visor` que muestra en qué está trabajando Claude: fases como capítulos, una línea temporal con pistas de Ítems, Terminal y Validación, tareas agrupadas por estado (con «Para ti» arriba), decisiones pendientes, asumidas y aprobadas, y una ventana con pestañas con tokens, coste aproximado a precio de API, herramientas usadas y un análisis de eficiencia bajo demanda. Puede mostrar una sesión o varias a la vez.

Claude declara fases y tareas con la herramienta `registrar_avance`; si no lo hace, el visor usa la lista de pasos de la app y los capítulos. Comandos, validaciones, tiempos y tokens se recogen solos. Cada sesión guarda su registro en la carpeta de datos del mod.

Si Claude no declara tareas, cada mensaje tuyo se convierte en una tarea: Haiku le pone un título corto al empezar y, al terminar el turno, resume lo que se hizo, qué se comprobó y qué falta. Cuesta medio céntimo por turno, aproximadamente.

## Instalación

```
/plugin install visor --marketplace NoelDNathan/claude-mods
```

Luego escribe `/visor` en cualquier sesión.

## Actualizar

```
claude plugin update visor
```
