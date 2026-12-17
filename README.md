# claude-mods

Mods propios de Claude Code.

| Mod | Qué hace |
| --- | --- |
| [tareas](tareas/) | Panel con las tareas de todos los proyectos, separadas entre las que hace Claude y las tuyas. |
| [visor](visor/) | Panel `/visor` con lo que está haciendo Claude: fases, tareas, comandos, pruebas, decisiones, tiempo y coste, de una o varias sesiones. |

## Instalación

Desde el prompt de una sesión:

```
/plugin install <mod> --marketplace NoelDNathan/claude-mods
```

Desde una shell:

```
claude plugin install <mod> --marketplace NoelDNathan/claude-mods
```

Con `<mod>` = `tareas` o `visor`. La primera vez pide añadir el marketplace (`y`) y elegir el ámbito.

## Actualizar

```
claude plugin update <mod>
```
