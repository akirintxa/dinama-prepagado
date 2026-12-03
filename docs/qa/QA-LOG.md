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

| ID     | Título                                                                                                                                                             | Severidad | Estado  | Entrega (PR)                                                               | Reporte    | Verificado en      |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- | ------- | -------------------------------------------------------------------------- | ---------- | ------------------ |
| QA-001 | Las fechas de creación (`created_at`/`updated_at`) salen 4 horas antes de la hora real                                                                             | S3 Media  | Cerrado | Desde la rebanada A (visible en B4, columna "Cargado"); corregido en PR 95 | 2026-12-02 | 2026-12-02 (PR 95) |
| QA-002 | Con un error HTTP de Dinama de cuerpo largo el envío queda "En proceso" para siempre, sin devolver el costo ni avisar a soporte                                    | S2 Alta   | Cerrado | PR 97; corregido en PR 99                                                  | 2026-12-02 | 2026-12-02 (PR 99) |
| QA-003 | En Nuevo envío, al marcar "Incluir también los duplicados" el costo y el saldo después no cambian, aunque el cobro real sí los incluye                             | S3 Media  | Cerrado | PR 101                                                                     | 2026-12-02 |                    |
| QA-004 | El formulario de la empresa muestra el nombre interno del campo en el error ("overdraftLimitBs: Monto inválido")                                                   | S4 Baja   | Cerrado | PR 101                                                                     | 2026-12-02 |                    |
| QA-005 | Dos recargas simultáneas con la misma referencia se acreditan las dos (no hay índice único; la revisión es "buscar y luego insertar")                              | S2 Alta   | Cerrado | PR 103                                                                     | 2026-12-02 |                    |
| QA-006 | Tras guardar la clave API, el campo sigue lleno y la barra sigue diciendo "Tienes cambios sin guardar"                                                             | S4 Baja   | Cerrado | PR 101 (visto en PR 103)                                                   | 2026-12-02 |                    |
| QA-007 | En Lista negra > Agregar se apilan dos barras fijas (Agregar número y Cargar lista) y la carga masiva usa la empresa elegida en la otra tarjeta                    | S3 Media  | Cerrado | PR 104                                                                     | 2026-12-02 |                    |
| QA-008 | En Lista negra el buscador no encuentra números escritos en formato local (0414…) y un texto sin dígitos lista todo                                                | S3 Media  | Cerrado | PR 104                                                                     | 2026-12-02 |                    |
| QA-009 | La migración 0006 (índice único de referencia de recarga) falla sin explicación si ya hay referencias repetidas; quedó la base sin migrar                          | S3 Media  | Cerrado | PR 109                                                                     | 2026-12-03 |                    |
| QA-010 | Con la advertencia de Dinama real, "Confirmar y enviar" queda apagado hasta marcar "Entiendo que se enviará a números reales", pero la barra no dice que falta eso | S3 Media  | Cerrado | PR 116 (con PR 115)                                                        | 2026-12-03 |                    |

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
3. ~~`consumedBs` incluye lo reservado~~ Resuelto por B3: ahora reservado y consumido van separados (se vio en la ronda de B3/B4).
4. Un envío inmediato queda `scheduled` con la hora actual y todavía se puede cancelar; volver a probar cuando exista el envío real.

### Detalle QA-001: fechas de creación 4 horas antes de la hora real

- **Dónde**: columna "Cargado" de Mis envíos, y cualquier dato que use `created_at`/`updated_at` (recargas, lotes, usuarios, bitácora). Existe desde la rebanada A; se notó al comparar con la columna "Sale" en B4.
- **Pasos**: con el compose de desarrollo (MySQL con `TZ=America/Caracas`), subir un envío a las 11:34 a. m. hora de Venezuela y abrir Mis envíos con el navegador en hora de Venezuela.
- **Esperado**: "Cargado 2/12/26, 11:34 a. m.".
- **Obtenido**: "Cargado 2/12/26, 7:34 a. m.", mientras "Sale" del mismo envío sí sale bien (2:34 p. m. para una agenda a +3 h).
- **Causa probable**: las columnas con `defaultNow()` las llena MySQL con su hora local (Caracas), pero Drizzle/mysql2 leen ese texto como UTC; los valores que escribe la aplicación (`scheduled_at`, etc.) van en UTC y quedan bien. Los dos criterios se mezclan.
- **Sugerencia**: una sola convención: MySQL en UTC (`TZ=UTC` o `--default-time-zone=+00:00`) y mostrar en hora de Venezuela solo en la pantalla; o escribir siempre las fechas desde la aplicación.
- **Impacto**: horas engañosas para el usuario; cualquier lógica que compare `created_at` con la hora actual puede fallar en los bordes del día.

## Ronda 2026-12-02 (PRs 89, 91 y 92: avisos, despacho a Dinama y pantallas de envíos)

Probado de punta a punta en el navegador (cliente usuario) con el simulador de Dinama. Un bug nuevo (QA-001) y varias observaciones.

- OK: Nuevo envío rechaza un archivo que no es Excel con mensaje claro; la validación muestra válidos, inválidos, duplicados, lista negra, costo, saldo después y vista previa; exige aceptar segmentos cuando hay mensajes largos (el botón se habilita solo tras aceptar).
- OK: archivo con frase prohibida se muestra rechazado, con la fila y la frase, "No se cobró nada" y aviso a soporte.
- OK: enviar ahora despacha y Mis envíos pasa a Despachado con entregados, enviados y con error; con simulador con 40 % de error el conteo cuadra (12 entregados, 8 con error).
- OK: agendar y cancelar desde Mis envíos con confirmación; devuelve el saldo y queda Suspendido.
- OK (PR 89): el aviso de éxito se cierra con × y solo a los 5 segundos.
- OK: Dinama caído: 3 intentos, luego estado "Con error", devolución del costo, mensaje claro y correo a soporte.
- OK: webhook responde 404 con token desconocido y 400 sin cuerpo válido.

### Observaciones y preguntas de negocio

1. Los mensajes que Dinama acepta pero luego reporta con error de entrega se siguen cobrando (20 enviados, 8 con error: todos consumidos). Solo se devuelve el costo cuando falla el despacho. ¿Es lo correcto o deben devolverse?
2. Un envío cancelado se muestra como "Suspendido". ¿Prefieres "Cancelado"?
3. Tras "Enviar ahora" la pantalla dice "Quedó agendado" y el envío sale hasta 30 s después (intervalo del planificador). Sugerencia de texto: "Se enviará en unos segundos".
4. Concordancia: "Incluir también los 1 duplicados (1 segmentos más...)".

## Ronda 2026-12-02 (PR 93: contrato real de Dinama en cliente, webhook y simulador)

Regresión del flujo de envíos con el simulador actualizado. **Sin bugs nuevos.**

- OK: envío inmediato de 20 mensajes despacha y los avisos de entrega llegan (18 entregados, 2 con error con el simulador con fallas); el saldo pasa de reservado a consumido.
- OK: Dinama caído: 3 intentos, estado "Con error", devolución del costo y mensaje claro.
- OK: webhook 400 sin cuerpo válido y 404 con token desconocido.
- OK: en el navegador, Nuevo envío con archivo mixto (validación, aceptar segmentos, confirmar) sigue igual.
- Sigue abierto QA-001 (fechas 4 h antes), sin cambios en este PR.

## Ronda 2026-12-02 (PR 95: corrección de QA-001, textos y URL real de Dinama)

Verificado con el volumen de MySQL recreado y los navegadores en tres husos horarios (Venezuela, Madrid y UTC). **QA-001 cerrado.**

- OK: la base queda en UTC (`created_at` coincide con la hora real en UTC) y la pantalla muestra siempre hora de Venezuela: "Cargado 12:35 p. m." con hora real de Venezuela 12:35, igual en los tres husos.
- OK: una agenda escrita a las 3:35 p. m. (hora de Venezuela) queda guardada y se muestra a esa misma hora en los tres navegadores.
- OK: "Incluir también el 1 duplicado (1 segmento más; se cobran)" con singular correcto.
- OK: tras "Enviar ahora" dice "Saldrá en unos segundos" y un envío agendado dice "Quedó agendado para el 2/12/26, 3:35 p. m. (hora de Venezuela)".
- OK: con la URL real de Dinama (`countryCod=ve&messageFormat=json`) el envío inmediato sigue despachando y recibiendo los avisos de entrega (5 de 5 entregados).

### Detalle QA-002: error HTTP de Dinama con cuerpo largo deja el envío colgado

- **Dónde**: despacho a Dinama (`dispatch` y `dinamaClient`), introducido por el PR 97 (extracto de la respuesta en el detalle del error).
- **Pasos**: apuntar `DINAMA_API_URL` a un servidor que responda 500 con un cuerpo HTML largo (por ejemplo, 40 veces `<p>Error interno del servidor </p>`), subir un archivo de 2 mensajes y confirmar con "Enviar ahora".
- **Esperado**: el envío falla, se devuelve el costo y se avisa a soporte (como con Dinama caído).
- **Obtenido**: el envío queda "En proceso" sin cambiar; el saldo disponible no se recupera; no llega el correo a soporte. En el log de la API: `Data too long for column 'detail'`. La columna `messages.detail` es `varchar(200)` y el texto "Dinama respondió 500: " más un extracto de 200 caracteres la supera. Pasa también con un JSON de error de más de unos 180 caracteres.
- **Con cuerpo corto** (403 "IP no permitida...") funciona bien: falla, devuelve el costo y avisa.
- **Impacto**: dinero retenido y envío colgado sin aviso cuando Dinama responde con una página de error (caso realista ante una caída parcial o un bloqueo del proveedor).
- **Sugerencia**: recortar el detalle a 200 caracteres incluyendo el prefijo (o ampliar la columna) y agregar una prueba con cuerpo largo.
- **Observación relacionada (S3)**: el extracto de la respuesta de Dinama se muestra al cliente en Mis envíos (por ejemplo, la IP del servidor). Conviene dejarlo solo en el correo y el log de soporte, y mostrar al cliente un mensaje genérico.

## Ronda 2026-12-02 (PR 97: extracto de la respuesta en errores HTTP de Dinama)

Probado con un servidor falso en el lugar de Dinama. **Bug nuevo: QA-002.**

- OK con cuerpo corto: 403 con texto, 401 sin cuerpo y 401 con JSON corto fallan al instante, devuelven el costo y muestran el motivo con el texto de Dinama.
- FALLA con cuerpo largo (500 con HTML, 401 con JSON largo): ver QA-002.

## Ronda 2026-12-02 (PR 99: corrección de QA-002 y aviso de segmentos)

Verificado con un servidor falso en lugar de Dinama. **QA-002 cerrado.**

- OK: con 403 de texto, 500 con HTML largo, 401 vacío y 401 con JSON largo, el envío falla enseguida, devuelve el costo (el saldo vuelve al valor de antes) y avisa a soporte. Ya no queda en "En proceso".
- OK: el cliente ve solo un motivo corto ("Dinama respondió 500"); el extracto de la respuesta de Dinama (hasta 200 caracteres) va únicamente al correo de soporte y al log de la API.
- OK: el aviso de segmentos ahora dice "algunos mensajes superan un segmento o llevan tildes o caracteres especiales (se envían en Unicode, 70 caracteres por segmento)"; un mensaje con tildes de 78 caracteres cuenta 2 segmentos y "Hola ñandú" cuenta 1.
- Nota menor (S4): si Dinama devolviera eco de la petición, el extracto del log y del correo podría traer teléfonos o texto de mensajes. Es solo para soporte y se limita a 200 caracteres.
- Nota de proceso: el PR 99 se mergeó sin que corriera CI en GitHub; los 181 tests pasan en local según el equipo de desarrollo.
- Dato: la usuaria hizo un envío real a Dinama y el SMS llegó, con el teléfono en formato 58414… sin "+".

## Ronda 2026-12-02 (PR 100: revisión de lista negra al despachar)

Probado con datos reales: números agregados a la lista negra después de confirmar el envío.

- OK: al despachar, esos números no se envían, quedan con el error "En lista negra al despachar" y su costo se devuelve (reembolso de Bs 3,60 por 2 números en el ledger).
- OK: el envío muestra "2 mensajes no salieron porque el número pidió no recibir mensajes (lista negra); su costo fue devuelto."

## Ronda 2026-12-02 (PR 101: rediseño v7 del portal)

Probado en el navegador con un archivo realista de 73 filas (administrador, cliente administrador y cliente usuario). **Bugs nuevos: QA-003 y QA-004.**

- OK: ficha de empresa con pestañas, interruptor de estado y borrado en Avanzado; barra fija Guardar/Cancelar que solo se activa con cambios.
- OK: Recargas (Nueva recarga: calcular y confirmar; Historial), pestañas de Tasa BCV, tarifas y productos, y Mi contraseña.
- OK: Nuevo envío por pasos: 60 válidos, 3 inválidos con motivo, 2 duplicados, 1 en lista negra; "Confirmar y enviar" se activa solo al aceptar el aviso de segmentos; un identificador repetido se rechaza con mensaje claro; agendar aparece en Mis envíos con opción Cancelar.
- QA-003: al marcar "Incluir también los 2 duplicados" el costo sigue en Bs 108,00 y el saldo después no cambia; el cobro real sí los suma.
- QA-004: el error del formulario muestra el nombre técnico del campo.
- Observación (S4): tras guardar la clave API, el formulario puede seguir mostrando "Tienes cambios sin guardar".
- Preguntas de negocio abiertas: ¿recarga con la misma referencia debe bloquearse? ¿cambiar la clave por la misma actual se acepta?

## Decisiones de negocio confirmadas (2026-12-02, segunda tanda)

- La referencia de una recarga es única: repetirla debe mostrar un error claro ("esa referencia ya existe").
- Cambiar la contraseña por la misma actual: se acepta.
- Mensajes con error de entrega: por ahora se cobran, porque el usuario escribe el número.
- El estado "Suspendido" pasa a llamarse "Cancelado".

Criterios de QA a verificar en el próximo PR: referencia duplicada rechazada con mensaje claro (y que no se acredite saldo dos veces, también con envíos simultáneos); "Cancelado" en todas las pantallas, filtros y correos; y revisar con desarrollo si el reembolso actual de errores de entrega contradice la decisión de cobrarlos.

## Ronda 2026-12-02 (PRs 102 y 103: referencias únicas, "Cancelado", bajas con Dinama)

Probado con la API y el navegador. **Cerrados QA-003 y QA-004. Bugs nuevos: QA-005 y QA-006.**

- OK (QA-003): al marcar "Incluir duplicados" el costo pasa de Bs 108,00 a Bs 111,60 y el saldo después se ajusta.
- OK (QA-004): el error dice "Límite de sobregiro (Bs): Monto inválido".
- OK: una referencia repetida da 409 "Ya existe una recarga con la referencia X", también en minúsculas; la referencia vacía da 400 "La referencia del pago es obligatoria". Para otra empresa con la misma referencia también se rechaza.
- OK: "Cancelado" aparece en Mis envíos del cliente; ya no queda "Suspendido" en el código.
- OK (PR 102): la sincronización de bajas trae las bajas, ignora el número de España, junta el número repetido, es idempotente (2.ª llamada: 0 nuevos) y el cliente no puede usarla (403). Un número sincronizado queda excluido en un envío nuevo. Con Dinama sin respuesta devuelve 400 "Tiempo de espera agotado".
- QA-005: con 5 u 8 peticiones al mismo tiempo con la misma referencia se crearon 2 y hasta 8 recargas (saldo acreditado varias veces). Un doble clic o un reintento puede duplicar dinero. Sugerencia: índice único en `lots.payment_ref` (por empresa o global, según la decisión) y manejar el error de duplicado.
- QA-006: el guardado funciona (Dinama recibe la clave nueva), pero el formulario no se limpia.
- Observaciones (S4): la vista previa de una recarga con referencia repetida responde 200 y el error llega solo al confirmar; la referencia ahora es obligatoria (decisión nueva: confirmar con el usuario); las fechas de getOptOut usan hora de Venezuela por suposición y falta la prueba con Dinama real.

- Decisión confirmada (2026-12-02): la referencia de la recarga es obligatoria. Se deja de tratar como observación.

## Ronda 2026-12-02 (PR 105: estilo unificado con pestañas)

Probado en el navegador con cliente administrador, cliente usuario y administrador Dinama. **Sin bugs nuevos.** Siguen abiertos QA-005 y QA-006.

- OK: Inicio con pestañas Resumen e Historial de recargas (con conteo); la pestaña queda en la dirección (`?tab=recargas`) y se mantiene al recargar.
- OK: Mis envíos con Todos, Agendados y Con errores y sus conteos; el filtro cambia las filas y la vista vacía dice "No hay envíos en esta vista".
- OK: Usuarios con lista y Agregar usuario; la barra Cancelar/Crear usuario está apagada sin cambios y se activa al escribir; correo repetido y límite de 3 usuarios dan mensajes claros; Cancelar limpia el formulario. La ficha de empresa muestra la misma lista en su pestaña Usuarios.
- OK: Empresas con lista y Nueva empresa; "Crear empresa" se activa al llenar los datos, lleva a la ficha nueva y un RIF repetido da "Ya existe una empresa con ese RIF".
- Observaciones (S4): el cliente usuario que entra por dirección a /usuarios ve las pestañas "Usuarios 0 / Agregar usuario" junto al mensaje de falta de permiso (el menú sí oculta la opción); con 3 de 3 usuarios el mensaje dice "Solo el admin Dinama puede aumentarlo (hasta 3)", que confunde porque ya está en el tope; tras crear un usuario la pantalla se queda en "Agregar usuario" en vez de volver a la lista.

## Ronda 2026-12-02 (PR 107: pulido de Usuarios)

Probado en el navegador. **Sin bugs nuevos; las tres observaciones del PR 105 quedan resueltas.**

- OK: el cliente usuario sin permiso ve solo el aviso, sin pestañas.
- OK: con 3 de 3 usuarios el texto dice "Es el máximo que admite el portal".
- OK: al crear un usuario se vuelve a la lista y sale "Usuario creado e invitación enviada" (se cierra solo a los pocos segundos).
- Observaciones (S4): al intentar crear un 4.º usuario el error sigue diciendo "Solo el admin Dinama puede aumentarlo (hasta 3)", que contradice el texto nuevo; y el contador de la pestaña "Usuarios" cuenta también a los desactivados (4 en la lista con 3 activos), lo que puede confundir.

## Ronda 2026-12-02 (PR 104: pantalla admin de Lista negra)

Probado con la API y el navegador (administrador Dinama). **Bugs nuevos: QA-007 y QA-008.**

- OK: listar con filtro por empresa y "Mostrar también los que ya se quitaron"; agregar un número (acepta 0414…, +58 y 58414…, los tres dan el mismo número y el repetido da "Ese número ya está en la lista negra"); fijo y teléfono corto dan error claro; quitar con confirmación en la fila ("Sí, quitar / No"), queda con fecha de retiro y se puede volver a agregar; el cliente recibe 403 en todas las rutas.
- OK: carga inicial: uno por línea, coma o punto y coma, con espacios y guiones; junta repetidos y muestra "Agregados / Reactivados / Ya estaban / Inválidos" y cuáles no se pudieron leer.
- OK: pestaña Sincronizar con Dinama: "Dinama informó 5 bajas. Nuevas: 0 · Reactivadas: 0 · Se ignoraron: 1."
- OK: un número agregado a mano queda fuera del cobro y del envío al revisar un archivo (aparece como lista negra).
- QA-007: la pestaña Agregar muestra dos barras fijas una sobre otra, cada una con su Cancelar. La carga masiva no tiene selector de empresa propio: usa el de la tarjeta de arriba ("Agregar un número"), y no se entiende a qué empresa se aplica.
- QA-008: buscar `0414123` da 0 resultados y `4141230010` da 1; solo funciona con el número tal como se guarda (58414…). Buscar `abc` devuelve toda la lista.
- Observación (S4): al elegir empresa en Agregar el botón "Agregar número" se activa aunque el teléfono esté vacío (el error lo da el servidor).

## Ronda 2026-12-03 (PRs 109 y 110: reverificación de QA-005 a QA-008 y pulido de Usuarios)

Probado con la API y el navegador. **Cerrados QA-005, QA-006, QA-007 y QA-008. Bug nuevo: QA-009.**

- OK (QA-005): 10 peticiones a la vez con la misma referencia, tres rondas: siempre queda 1 recarga y las demás dan 409 "Ya existe una recarga con la referencia X"; no hay errores 500.
- OK (QA-006): al guardar la clave API el campo se vacía, la barra queda apagada, sale "Cambios guardados." y ya no aparece "Tienes cambios sin guardar".
- OK (QA-007): Lista negra tiene pestañas Bloqueados, Agregar, Carga inicial y Sincronizar; cada una con una sola barra y su propio selector de empresa; "Cargar lista" solo se activa con texto y empresa.
- OK (QA-008): buscar `0414123`, `+58414123` y `58414123` da los mismos resultados; la API responde 400 "Escribe al menos un dígito para buscar" con solo letras.
- OK (PR 110): con 3 de 3 el error al crear un 4.º usuario dice "Es el máximo que admite el portal"; el contador de la pestaña cuenta solo a los activos (3).
- QA-009: la migración que crea el índice único (`lots_payment_ref_uq`) falló en mi base porque había referencias repetidas (las creadas por QA-005) y el comando solo mostró "Error aplicando migraciones". Para la producción: revisar antes si hay referencias repetidas (`SELECT payment_ref, COUNT(*) FROM lots GROUP BY payment_ref HAVING COUNT(*) > 1`) y decidir cómo resolverlas. La migración debería avisar con un mensaje claro o revisar esto antes.
- Observación (S4): en la pantalla, buscar solo letras no muestra el error; la lista vuelve a mostrar todo (la API sí responde 400).

## Ronda 2026-12-03 (PR 111: Contenido prohibido, aviso de migración y búsqueda sin dígitos)

Probado con la API y el navegador (administrador Dinama). **QA-009 cerrado. Sin bugs nuevos.**

- OK (QA-009): con dos referencias repetidas la migración se detiene y dice: `referencia "QA-DUP-X": 2 recargas (ids de lote: 901,900)` y cómo corregirlas con `UPDATE lots SET payment_ref = ...`; tras corregir, la migración se aplica.
- OK: en Lista negra, buscar solo letras muestra "Escribe al menos un dígito para buscar por número".
- OK: Contenido prohibido: lista con contador de frases activas, buscador, agregar frase (barra apagada hasta escribir; el campo se limpia y sale "Frase agregada."), una repetida en mayúsculas da "Esa frase ya está en la lista", desactivar y activar una frase.
- OK: un archivo de envío que contiene una frase activa se rechaza completo aunque cambien mayúsculas o tildes ("PROMOCION AEI" y "promoción áéí" contra "Promoción ÁÉÍ"); con la frase desactivada el mismo archivo pasa a "listo".
- Observaciones (S4): el buscador de frases no ignora tildes (buscar `promocion` no encuentra "Promoción"), aunque la regla de rechazo sí las ignora; una frase con espacios repetidos en medio se guarda tal cual ("Promoción ÁÉÍ"); desactivar no pide confirmación (se puede revertir).

## Ronda 2026-12-03 (PRs 115 y 113: aviso de segmentos, qué falta para confirmar, Archivos rechazados y ajustes de Tasa)

Probado en el navegador y con la API. **Sin bugs nuevos.**

### PR 115: Nuevo envío

- OK: con un archivo que requiere aceptar el cobro por segmentos, la caja se ve destacada con "Requerido: acepta el cobro por segmentos" y al marcarla cambia a "Cobro por segmentos aceptado"; al desmarcar vuelve a pedirla.
- OK: la barra fija dice qué falta, en este orden: aceptar el cobro por segmentos, elegir fecha y hora (al agendar), saldo insuficiente; sin mensaje cuando todo está listo y el botón se activa. Un archivo simple no muestra la caja.
- OK: un archivo con frase prohibida muestra el rechazo y no cobra nada.
- Observación (S4): en una empresa que nunca ha recargado el mensaje de saldo insuficiente dice "faltan —" porque aún no hay precio de bolsa.

### PR 113: Archivos rechazados y ajustes de Tasa

- OK: la pantalla Archivos rechazados (menú de admin) lista cada rechazo con fecha, empresa y usuario, archivo, filas con las frases y estado; el filtro por defecto es "Pendiente" y trae Todos, Cliente contactado, Falso positivo y Confirmado.
- OK: cambiar el estado guarda (PATCH 200); estado inválido da 400, id inexistente 404, y el cliente recibe 403.
- OK: Tarifas se carga bien y los avisos de confirmación ya usan un diálogo propio (Borrar empresa: diálogo con Cancelar, se cierra con Esc, no sale ningún `window.confirm`).
- No probado: el aviso de éxito de "Consultar tasa de hoy", porque el entorno de pruebas no tiene salida a internet y la consulta falla con "No se pudo obtener la tasa" (el mensaje de error sí es claro).
- Observaciones (S4): al cambiar el estado de un archivo rechazado no sale ningún aviso y, con el filtro "Pendiente", la fila desaparece de la lista sin explicación.

## Ronda 2026-12-03 (PR 116: ajustes para la entrega, y revisión del paquete demo del PR 118)

Probado con la API y el navegador. **Bug nuevo: QA-010.**

### PR 116

- OK: correo de aviso al cambiar la contraseña desde Mi cuenta y al recuperarla; no se envía con la primera clave de una invitación; el texto no trae la clave y dice cuándo y desde dónde se cambió. Clave actual incorrecta da 401.
- OK: Descartar envío: un envío listo se descarta con confirmación ("Desaparece de la lista. No se había cobrado nada."), uno ya confirmado o ya descartado da 409, uno de otra empresa da 404; los descartados salen de la lista y no se pueden confirmar.
- OK: la lista de Mis envíos trae el costo y lo devuelto por envío (por ejemplo, un envío cancelado con Bs 1,80 devueltos); la tabla quedó más compacta.
- OK: con una Dinama que no es el simulador aparece la banda "Estás conectado a Dinama REAL…" y una casilla de aceptación en Nuevo envío; con el simulador no aparece nada.
- OK: `seed:dev` ya no pisa la API key ni el serviceSID de la empresa; con `SEED_RESET_COMPANY=1` sí los restablece.
- No probado: la expiración automática a 24 horas de los envíos sin confirmar (requiere esperar o mover fechas en la base).
- QA-010: con Dinama real, el botón Confirmar queda apagado hasta marcar "Entiendo que se enviará a números reales", pero la barra de acciones (que desde el PR 115 dice qué falta) no muestra ningún mensaje en ese caso.
- Observación (S4): desactivar un usuario desde la ficha de empresa no pide confirmación (se puede revertir).

### PR 118: paquete demo (revisión posible sin Docker ni internet)

- OK: `seed:demo-data` sobre una base nueva deja la tasa de ejemplo y 1 saldo inicial (Bolsa 15.000 SMS, referencia DEMO-0001); una segunda corrida no duplica nada.
- OK: el compose usa nombres y comandos que existen (`@dinama/sim`, `pnpm seed:demo-data`, `/health`); el README cubre pasos, cuentas, puertos, Dinama real y comandos; `demo/.env.example` existe.
- No probado: arrancar el compose completo y descargar la imagen, porque el entorno de pruebas no puede llegar a ghcr.io. El workflow "Publicar imagen" todavía no tiene ninguna ejecución: hasta que se corra y el paquete se deje público, `docker compose up` no va a encontrar la imagen.

## Ronda 2026-12-03 (PR 120: aviso de números reales, confirmación al desactivar usuario y configuración de producción)

Probado en el navegador y revisando los archivos de producción (sin Docker de verdad). **QA-010 cerrado. Sin bugs nuevos.**

- OK (QA-010): con Dinama real, la barra dice "Marca la casilla de que se enviará a números reales." y el botón se activa al marcarla.
- OK: desactivar un usuario abre un diálogo ("¿Desactivar a …? No podrá entrar al portal hasta que lo actives de nuevo; su historial se conserva."); Cancelar lo deja activo y no sale ningún cuadro nativo del navegador.
- OK (producción, revisión de archivos): el compose de producción es válido (`docker compose config` con un `.env.prod` de prueba), exige las variables obligatorias (dominio, claves, SMTP, correo de soporte, URL de Dinama), usa `APP_ENV=production` y `TRUST_PROXY`, y la cookie de sesión sale `Secure` cuando la URL es https; la web se compila bien (`pnpm --filter @dinama/web build`); la guía `docs/deploy/produccion.md` cubre dominio, servidor, instalación, primer administrador, webhook, respaldos y actualización; `.env.prod.example` existe y el comando `admin:create` existe y funciona.
- OK: `admin:create` pide al menos 10 caracteres de contraseña y avisa si el correo ya existe.
- No probado: levantar el compose de producción, el certificado de Caddy, el respaldo y la restauración, y el correo por SMTP con autenticación, porque el entorno de pruebas no tiene Docker de verdad ni internet.
- Observación (S4): `admin:create` acepta un correo inválido (por ejemplo `no-es-correo`) y crea el administrador, que luego no podría recibir correos de recuperación.

## Ronda 2026-12-03 (PR 122: cifras de las tarjetas en una sola línea)

Probado en el navegador con saldos de seis cifras (Bs 814.278,00) en Inicio, ficha de empresa y Nuevo envío (paso 2), con anchos de 1360, 1024, 768 y 390 píxeles. **Sin bugs nuevos.**

- OK: en los cuatro anchos y en las tres pantallas ninguna cifra se parte en dos líneas ni se sale de su tarjeta, y no aparece barra de desplazamiento horizontal; en los anchos medios la letra se reduce un poco (de 22 a 20 puntos) y en el celular las tarjetas se apilan con la cifra grande.
