# Log de QA del portal prepago

Registro de bugs encontrados al probar cada entrega (PR mergeado a `main`) como usuario. El QA no corrige código: reporta al hilo de desarrollo y reverifica.

## Estados

| Estado          | Significado                                       |
| --------------- | ------------------------------------------------- |
| Abierto         | Reproducido, pendiente de que desarrollo lo tome  |
| En progreso     | Desarrollo está trabajando en la corrección       |
| Por verificar   | Corregido y mergeado; el QA debe reprobar         |
| Cerrado         | Reverificado por el QA en una entrega posterior   |
| No reproducible | No se logró reproducir; se espera más información |
| Descartado      | No es bug (comportamiento esperado según la spec) |

## Severidad

- **S1 Crítica**: pérdida o inconsistencia de dinero/saldo, fuga de datos entre empresas, no se puede entrar.
- **S2 Alta**: flujo principal roto sin alternativa.
- **S3 Media**: falla con alternativa o error de validación/mensaje.
- **S4 Baja**: cosmético o mejora de usabilidad.

## Bugs

| ID                       | Título | Severidad | Estado | Entrega (PR) | Reporte | Verificado en |
| ------------------------ | ------ | --------- | ------ | ------------ | ------- | ------------- |
| _(sin bugs registrados)_ |        |           |        |              |         |               |

Formato de cada detalle (debajo de la tabla): pasos para reproducir, resultado esperado, resultado obtenido, cuenta usada, historial de estados con fecha.

## Rondas de prueba

| Fecha      | Entrega                | Alcance                                                                             | Casos OK | Casos con falla | Bugs nuevos |
| ---------- | ---------------------- | ----------------------------------------------------------------------------------- | -------- | --------------- | ----------- |
| 2026-12-02 | Rebanada A (PRs 78-82) | Recarga con fecha pasada y sin tasa, API key de empresa, humo de UI con los 3 roles | 10       | 0               | 0           |

### Detalle ronda 2026-12-02 (rebanada A)

Entorno: API y web con pnpm, MySQL/Redis/Mailpit en Docker (el build de imágenes falla en el entorno cloud por el certificado del proxy; no es bug del producto). Sin acceso a DolarApi desde ese entorno, así que la sincronización BCV automática no se pudo probar.

- OK: recarga sin tasa del día bloquea (`bcv_rate_missing`), tanto hoy como con fecha pasada.
- OK: con tasa manual del 20-nov (50) y recarga con esa fecha, usa la tasa de ese día (458 USD x 50 = 22.900 Bs).
- OK: fecha futura se rechaza.
- OK: la API key no aparece en ninguna respuesta (crear, editar, consultar, listar), ni en logs ni en la auditoría; en BD está cifrada; un administrador de empresa recibe 403 en rutas de admin.
- OK: navegación de los 3 roles sin errores de consola (el 401 de `/api/auth/me` antes de iniciar sesión es esperado).

### Preguntas de negocio abiertas (no son bugs)

- Una fecha sin tasa propia (p. ej. fin de semana o feriado) bloquea la recarga aunque exista tasa de un día anterior. Es coherente con "una tasa por día", pero hay que confirmar si se quiere arrastrar la última tasa publicada.
- Borrado de empresa sin actividad: pedido por el usuario, aún no existe endpoint (es funcionalidad pendiente).

## Ronda 2026-12-02 (PR 83: borrar empresas sin actividad)

- OK (API): empresa sin actividad se borra (204) con sus usuarios y la bitácora conserva el rastro (`company.delete`); con recargas responde 409 `company_has_activity`; inexistente 404; rol cliente 403; sin sesión 401.

## Decisiones de negocio confirmadas

- 2026-12-02: sin tasa del día se usa la última tasa disponible (antes se bloqueaba). Pendiente de verificar cuando se mergee (caso: recarga con fecha sin tasa propia, p. ej. fin de semana).

## Ronda 2026-12-02 (PR 85: última tasa BCV disponible)

- OK (API): fecha sin tasa propia usa la última tasa anterior (25-nov usa la del 20-nov a 50; `bcvFallbackFrom` indica la fecha pedida); fecha con tasa propia no marca arrastre; fecha anterior a toda tasa sigue bloqueando; fecha futura se rechaza; el lote registrado conserva la tasa usada aunque se cargue luego una tasa intermedia.
- Decisión del 2026-12-02 verificada: **cerrada**.

## Ronda 2026-12-02 (PRs 86 y 88: rebanada B1 y B2, envíos)

Probado solo por API (aún no hay pantalla de envíos) con Excel generados con las plantillas simple y con #dato#. **Sin bugs.**

- OK: carga responde 202 y valida en segundo plano; filas por estado (válidas, inválidas, duplicadas, en lista de exclusión); plantilla con #dato1-3# y dato ausente queda vacío.
- OK: rechazos de archivo (no .xlsx, vacío, .xlsx corrupto, sin archivo, identificador repetido 409); frase prohibida (sin importar mayúsculas ni acentos) rechaza el archivo completo, no cobra y envía correo a soporte; el cliente no puede administrar frases (403).
- OK: confirmar reserva el saldo por lote (FIFO), no permite confirmar dos veces (409) y dos confirmaciones simultáneas cobran una sola vez.
- OK: agenda con fecha futura; pasada, inválida y a más de 30 días se rechazan; cancelar devuelve el saldo con un asiento `refund` (el ledger solo inserta, nunca actualiza); no se puede cancelar dos veces.
- OK: duplicados excluidos por defecto y cobrados solo con `includeDuplicates`; mensajes de más de un segmento exigen `acceptSegments` (200 caracteres = 2 segmentos).
- OK: saldo insuficiente responde 409 con faltante (41.000 mensajes contra 39.992 segmentos disponibles) sin tocar el saldo.
- OK: aislamiento entre empresas (404 al ver, confirmar o cancelar envíos de otra) y el administrador Dinama recibe 403 en las rutas de envíos de cliente.

### Observaciones para el equipo (no son bugs, a confirmar o cuidar en la pantalla)

1. Las filas inválidas devuelven `reason` como código (p. ej. `bad_length`); la pantalla debe traducirlo a un mensaje claro en español.
2. Un envío cancelado queda en estado `suspended`. Confirmar si ese es el nombre deseado para el usuario (¿"Cancelado"?).
3. En el saldo, `consumedBs` incluye lo reservado (tras confirmar, consumido = reservado). La pantalla no debe sumarlos.
4. Un envío inmediato queda `scheduled` con la hora actual y todavía se puede cancelar; volver a probar cuando exista el envío real.
