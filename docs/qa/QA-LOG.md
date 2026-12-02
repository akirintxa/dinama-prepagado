# Log de QA del portal prepago

Registro de bugs encontrados al probar cada entrega (PR mergeado a `main`) como usuario. El QA no corrige código: reporta al hilo de desarrollo y reverifica.

## Estados

| Estado | Significado |
| --- | --- |
| Abierto | Reproducido, pendiente de que desarrollo lo tome |
| En progreso | Desarrollo está trabajando en la corrección |
| Por verificar | Corregido y mergeado; el QA debe reprobar |
| Cerrado | Reverificado por el QA en una entrega posterior |
| No reproducible | No se logró reproducir; se espera más información |
| Descartado | No es bug (comportamiento esperado según la spec) |

## Severidad

- **S1 Crítica**: pérdida o inconsistencia de dinero/saldo, fuga de datos entre empresas, no se puede entrar.
- **S2 Alta**: flujo principal roto sin alternativa.
- **S3 Media**: falla con alternativa o error de validación/mensaje.
- **S4 Baja**: cosmético o mejora de usabilidad.

## Bugs

| ID | Título | Severidad | Estado | Entrega (PR) | Reporte | Verificado en |
| --- | --- | --- | --- | --- | --- | --- |
| _(sin bugs registrados)_ | | | | | | |

Formato de cada detalle (debajo de la tabla): pasos para reproducir, resultado esperado, resultado obtenido, cuenta usada, historial de estados con fecha.

## Rondas de prueba

| Fecha | Entrega | Alcance | Casos OK | Casos con falla | Bugs nuevos |
| --- | --- | --- | --- | --- | --- |
| _(pendiente: rebanada A, PRs 78-82)_ | | | | | |
