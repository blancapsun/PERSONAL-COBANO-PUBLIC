# PERSONAL CÓBANO

Aplicación web para el control de personal, asistencia y gastos por responsable.

## Despliegue gratuito

Esta versión usa Render Free para ejecutar el servidor y Supabase Free para PostgreSQL y almacenamiento privado. No guarda archivos ni base de datos en el disco efímero de Render.

**Antes de desplegar:** reemplaza `PERSONAL_COBANO.zip` en la raíz del repositorio por la nueva versión gratuita entregada en la conversación. Conserva exactamente ese nombre.

Sigue `DEPLOY_RENDER.md` para conectar Supabase y desplegar el Blueprint en Render. No confirmes ningún plan que no sea **Free** o que indique un importe distinto de $0.

## Funciones
- Usuarios y permisos por rol.
- Personal por responsable.
- Asistencia con hora de entrada, sin hora de salida ni GPS.
- Símbolos de asistencia y reportes quincenales/mensuales Excel.
- Gastos privados por responsable y permisos expresos de consulta general.
- Tickets y fotos en un bucket privado.
- Plantillas faciales cifradas en PostgreSQL.

## Límites y seguridad
Render Free duerme tras 15 minutos de inactividad y su sistema de archivos es efímero. Supabase Free ofrece 500 MB de PostgreSQL y 1 GB de almacenamiento; puede pausar proyectos inactivos durante una semana y no incluye respaldos automáticos. Programa exportaciones y respaldos externos.

No publiques credenciales, variables de entorno, bases de datos reales, imágenes, comprobantes ni plantillas biométricas. La versión actual no incluye prueba de vida robusta/certificada, así que no debe usarse como único control de asistencia.
