# PERSONAL CÓBANO

Sistema web para administración de personal, asistencia, finanzas y proyectos por responsable.

## Versión 1.8.1 — Correcciones de operación

- Solo el administrador puede crear, editar, suspender o eliminar cuentas, incluidas las de checador. El servidor bloquea el acceso a las rutas de gestión de usuarios para responsables.
- Finanzas conserva responsable, tipo de movimiento y texto de búsqueda en la actualización automática. Se corrigió el parámetro que podía borrar el filtro seleccionado después de 30 segundos.
- Se eliminó el total de gastos generales del Panel general. Se mantienen las alertas de saldos negativos y notificaciones.
- En Asistencia se puede corregir trabajador, fecha, hora y estatus con motivo obligatorio. También se puede corregir la fecha de baja o reactivar a quien fue dado de baja por error. Estas correcciones se registran y notifican al administrador.
- Personal conserva el formulario de alta dentro de un botón (+) y ofrece directorio en listado o tarjetas.
- Checador muestra a todo el personal del proyecto, separa en verde a quienes ya pasaron lista y permite registrar manualmente al pulsar el nombre de quien no fue reconocido.
- Las entradas manuales toman la hora de Ciudad de México desde el servidor.
- Las llamadas de API tienen tiempo máximo de espera y muestran error/reintento en lugar de quedarse indefinidamente en carga.

## Actualizar la aplicación

1. Descarga el paquete `PERSONAL_COBANO_1_8_1.zip` de la entrega de ChatGPT.
2. En GitHub selecciona **Add file → Upload files**.
3. Sube el archivo y reemplaza el ZIP anterior con el nombre exacto `PERSONAL_COBANO.zip` en la raíz del repositorio.
4. Confirma el commit en `main`.
5. Render desplegará el nuevo commit. Espera a que el servicio esté **Live**.
6. Actualiza el navegador con Ctrl+Shift+R. Si la app está instalada como PWA, ciérrala y vuelve a abrirla para que el service worker 1.8.1 retire la caché anterior.

No borres el proyecto Supabase ni sus tablas. Esta entrega no requiere eliminar los datos existentes.

## Arquitectura y seguridad

- Render Free ejecuta el backend y puede dormir tras inactividad.
- Supabase mantiene PostgreSQL y los archivos privados.
- El servidor valida permisos por rol para consultas, cambios y descargas.
- No subas bases de datos, fotos, descriptores faciales, tickets reales, archivos `.env`, contraseñas, `DATABASE_URL`, `DATABASE_SSL_CA` ni `SUPABASE_SERVICE_ROLE_KEY` a este repositorio público.
- Reconocimiento facial compara descriptores cifrados, pero no incluye prueba de vida robusta/certificada. No debe ser el único medio de control laboral.
- Los planes gratuitos pueden dormir, pausar por inactividad o alcanzar cuotas; mantén respaldos externos.
