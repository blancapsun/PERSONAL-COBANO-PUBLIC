# Despliegue gratuito de PERSONAL CÓBANO

## Arquitectura
- Render Free ejecuta el contenedor web, sin disco persistente ni base de datos local.
- Supabase Free conserva PostgreSQL y un bucket privado de archivos.
- Las tablas tienen RLS activado sin políticas para bloquear el Data API directo. El backend accede mediante una conexión PostgreSQL secreta; no se envían credenciales de servicio al navegador.
- Los tickets y fotografías se guardan en el bucket privado `cobano-private` y solo se entregan tras autorización del servidor.

## Preparación
1. Sustituye el archivo `PERSONAL_COBANO.zip` del repositorio por la nueva entrega gratuita de la aplicación, conservando exactamente el mismo nombre.
2. Crea un proyecto **Free** en https://supabase.com/dashboard.
3. En Supabase > Connect, copia la cadena **Session pooler** (puerto 5432) y sustituye el marcador de contraseña. Si la contraseña contiene símbolos reservados (por ejemplo `@`, `#`, `?` o espacios), codifícalos en formato URL. Guarda la cadena como `DATABASE_URL`.
4. En Supabase > Project Settings > API Keys, copia la Project URL como `SUPABASE_URL` y la clave secreta `service_role` como `SUPABASE_SERVICE_ROLE_KEY`. No publiques esa clave.

## Render
1. En https://dashboard.render.com/ selecciona New > Blueprint.
2. Conecta el repo `blancapsun/PERSONAL-COBANO-PUBLIC`, rama `main`.
3. Verifica que el servicio se llame `personal-cobano`, que el plan sea **Free** y que no haya discos ni servicios de pago.
5. Cuando solicite valores, completa `ADMIN_PASSWORD`, `DATABASE_URL`, `DATABASE_SSL_CA`, `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`.
6. Render genera `JWT_SECRET` y `BIOMETRIC_ENCRYPTION_KEY` automáticamente. Guarda una copia segura de ambas. No las regeneres después de comenzar a registrar datos.
7. Confirma únicamente si Render muestra el servicio como **Free** y el importe total es $0.
8. Abre la URL HTTPS cuando el servicio esté **Live**.

## Límites del plan gratuito
Render Free se duerme tras 15 minutos sin actividad, puede tardar cerca de un minuto en despertar y su sistema de archivos es efímero. Supabase Free incluye 500 MB de base de datos y 1 GB de almacenamiento de archivos; un proyecto con poca actividad puede pausarse tras una semana. El plan gratis no incluye respaldos automáticos. Revisa las cuotas oficiales y mantén respaldos externos. Render señala que el nivel Free está pensado para pruebas y proyectos pequeños, no para aplicaciones de producción crítica.

## Seguridad
No subas `.env`, contraseñas, `DATABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, bases de datos reales, fotos faciales, plantillas ni tickets reales a GitHub. El repositorio es público. Las plantillas faciales se cifran con `BIOMETRIC_ENCRYPTION_KEY`; perder o cambiar esa clave impide descifrarlas. La versión no incluye prueba de vida robusta/certificada, por lo que el reconocimiento facial no debe ser el único medio de control de asistencia.
