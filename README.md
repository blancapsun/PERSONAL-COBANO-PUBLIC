# PERSONAL CÓBANO

Sistema web para administración de personal, asistencia, reportes y gastos privados por responsable.

## Versión gratuita preparada

La aplicación fue adaptada para:
- **Render Free**: ejecución del backend Node.js, con suspensión por inactividad.
- **Supabase Free**: PostgreSQL y Storage privado.
- Descriptores faciales cifrados con AES-256-GCM antes de guardarse en PostgreSQL.
- Fotos y tickets dentro de un bucket privado, descargables solo después de validación de permisos del servidor.
- Tablas con RLS habilitado; el navegador no contiene claves de servicio.

## Paso manual obligatorio: reemplazar el ZIP

Descarga la versión actualizada de la aplicación desde la conversación de ChatGPT y reemplaza el archivo existente `PERSONAL_COBANO.zip` en este repositorio:
1. **Add file → Upload files**.
2. Arrastra el nuevo `PERSONAL_COBANO.zip` (no lo descomprimas).
3. Confirma el commit en `main` y elige reemplazar el archivo existente.

La versión nueva cambia SQLite local por PostgreSQL de Supabase y el almacenamiento local por el bucket privado. **No despliegues la versión anterior del ZIP** con el nuevo Dockerfile.

## Publicar sin tarjeta

1. Crea un proyecto **Free** en Supabase: https://supabase.com/dashboard.
2. Copia en Supabase > Connect la cadena **Session pooler** (puerto 5432) y reemplaza el marcador de contraseña. Esta será `DATABASE_URL`.
3. Descarga el certificado raíz en Supabase > Database > Settings > SSL Configuration. Pega el contenido PEM completo en Render como `DATABASE_SSL_CA`; la aplicación valida el certificado TLS del servidor PostgreSQL.
4. En Supabase > Project Settings > API Keys, copia Project URL como `SUPABASE_URL` y la clave secreta heredada `service_role` como `SUPABASE_SERVICE_ROLE_KEY`. Guárdala solo en Render; nunca en GitHub ni en el navegador.
5. En Render selecciona **New → Blueprint** y conecta este repositorio, rama `main`.
6. Verifica que el plan sea **Free**, que no haya discos y que el importe mostrado sea $0.
7. Configura `ADMIN_PASSWORD`; Render generará `JWT_SECRET` y `BIOMETRIC_ENCRYPTION_KEY`. Guarda esas claves en un administrador de contraseñas.
8. Abre el dominio HTTPS cuando Render muestre el servicio como **Live**.

Consulta `DEPLOY_RENDER.md` para el procedimiento completo. Render documenta despliegues gratuitos sin pago, aunque sus servicios Free se duermen tras 15 minutos y pierden los archivos locales al reiniciarse; por ello no se utiliza SQLite ni archivos locales como almacenamiento persistente. Supabase Free ofrece 500 MB de base de datos y 1 GB de almacenamiento y puede pausar proyectos tras una semana de poca actividad. No incluye respaldos automáticos. Revisa límites vigentes y realiza respaldos externos.

## Funciones

- Usuarios por rol y permisos.
- Registro de trabajadores por responsable.
- Asistencia: hora de entrada; sin hora de salida ni GPS.
- Simbología: ✓ Asistencia, ✕ Falta, R Retardo, P Permiso, I Incapacidad, D Descanso, V Vacaciones.
- Reportes quincenales y mensuales en Excel con gráficas.
- Gastos privados por responsable y acceso general solo para usuarios autorizados.
- Tickets y fotos en almacenamiento privado.

## Advertencias

Esta configuración gratuita es para pruebas y proyectos pequeños, no para operación empresarial crítica: puede dormir, pausarse por inactividad o alcanzar cuotas, y Supabase Free no incluye backups automáticos. Haz respaldos externos y comprueba su restauración antes de registrar información real.

El reconocimiento facial actual compara descriptores, pero no incluye prueba de vida robusta/certificada; no debe ser el único medio de asistencia laboral. Antes de usar biometría se requieren aviso de privacidad, consentimiento y políticas de retención/eliminación.

No publiques bases de datos reales, fotos, descriptores faciales, tickets, comprobantes, `.env`, contraseñas, `DATABASE_URL` ni `SUPABASE_SERVICE_ROLE_KEY`.
