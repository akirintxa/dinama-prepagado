# Diseño del portal (maqueta v7)

Reglas de interfaz aprobadas el 2026-12-02. La maqueta de referencia es `Portal Prepago Dinama v7.html`
(carpeta `prototipo/` de los archivos del proyecto).

- **Pestañas** bajo el título de cada pantalla con varias secciones (`Tabs` + `useTab` en `apps/web/src/ui.tsx`).
  La pestaña activa vive en `?tab=` para poder recargar o compartir el enlace.
- **Barra de acciones fija** abajo a la derecha (`ActionBar`): Cancelar a la izquierda de la acción principal,
  siempre en el mismo lugar. En formularios, ambos botones solo se activan si hay cambios sin guardar.
- **Estado de una empresa** como interruptor (`Switch`) junto al nombre, con confirmación al desactivar.
  Borrar la empresa vive solo en la pestaña Avanzado.
- Fondo `#F6F8F6`, menú lateral blanco, tarjetas con sombra suave, saldo destacado en verde.
- Tipografía: IBM Plex Sans para texto e IBM Plex Mono para cifras.
- Todas las pantallas con varias secciones usan pestañas: Inicio (Resumen, Historial de recargas), Mis envíos
  (Todos, Agendados, Con errores), Usuarios (lista y Agregar usuario) y Empresas (lista y Nueva empresa).
  Los formularios de alta usan la misma barra de acciones fija.
