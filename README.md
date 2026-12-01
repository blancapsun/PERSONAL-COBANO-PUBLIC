# PERSONAL CÓBANO

Sistema web para administrar personal, asistencia, finanzas y reportes por responsable.

## Versión 1.4.0 — Panel de personal, incidencias y notificaciones

Esta versión añade:
- El contador **Personal activo** del panel general se abre para mostrar trabajadores que están activos trabajando y permite filtrar por proyecto.
- El administrador recibe avisos por bajas del proyecto, descansos, vacaciones, incapacidades y cambios de proyecto.
- El panel general y las notificaciones avisan cuando un responsable tiene saldo acumulado negativo y necesita recibir fondos.
- Se quitó la autorización/aprobación de movimientos del flujo de gastos. Los ingresos y gastos se registran directamente; los permisos de consulta siguen controlados por rol en el servidor.
- La asistencia diaria distingue asistencia, retardo, falta, pendiente, descanso, vacaciones, incapacidad, baja y personal asignado a otro proyecto.
- El responsable programa descanso, vacaciones e incapacidad por rango de fechas inclusivo.
- El Excel muestra los símbolos de esos periodos, cuenta como trabajados únicamente asistencia y retardo, y marca la baja solo en su fecha efectiva.
- Cambio de proyecto: selecciona responsable y proyecto de destino; el trabajador desaparece del directorio anterior y aparece en el nuevo, conservando el historial de transferencias y notificando al administrador y responsables implicados.

## Actualizar el archivo de aplicación

La nueva versión debe subirse manualmente como ZIP:
1. Descarga el paquete `PERSONAL_COBANO_1_4.zip` desde la conversación de ChatGPT.
2. En GitHub selecciona **Add file → Upload files**.
3. Sube el ZIP con el nombre exacto `PERSONAL_COBANO.zip`, reemplazando el anterior.
4. Confirma el commit en la rama `main`.
5. Render detectará el commit y desplegará automáticamente. Espera a que el servicio quede **Live**.

No descomprimas el archivo; el Dockerfile copia `PERSONAL_COBANO.zip` desde la raíz.

## Arquitectura gratuita

- **Render Free** ejecuta el backend; puede dormirse tras inactividad y el sistema de archivos local es efímero.
- **Supabase Free** conserva PostgreSQL y almacenamiento privado para fotos y comprobantes.
- Las consultas y descargas de gastos se restringen en el servidor por usuario. Un responsable no puede consultar ni descargar movimientos de otra persona.
- El esquema PostgreSQL incluye migraciones no destructivas; conserva los trabajadores, asistencias y movimientos existentes.

## Variables de entorno en Render

`ADMIN_PASSWORD`, `DATABASE_URL`, `DATABASE_SSL_CA`, `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`. Render genera `JWT_SECRET` y `BIOMETRIC_ENCRYPTION_KEY`. Nunca publiques estos valores en GitHub.

## Límites y seguridad

Render Free puede dormir tras 15 minutos sin actividad. Supabase Free tiene límites de base de datos y almacenamiento, puede pausar proyectos inactivos y no incluye respaldos automáticos. Mantén respaldos externos y comprueba su restauración. La modalidad gratuita es para pruebas y equipos pequeños, no tiene disponibilidad empresarial garantizada.

No subas bases de datos, fotografías, descriptores faciales, tickets reales, archivos `.env`, contraseñas, `DATABASE_URL`, `DATABASE_SSL_CA` ni `SUPABASE_SERVICE_ROLE_KEY` a este repositorio público.

El reconocimiento facial usa descriptores cifrados, pero no incluye prueba de vida robusta/certificada; no debe ser el único control laboral. Antes de registrar rostros, prepara aviso de privacidad, consentimiento informado y reglas de conservación/eliminación.
