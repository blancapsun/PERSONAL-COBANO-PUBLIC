# PERSONAL CÓBANO

## Versión 1.7.0 — Edición y eliminación de usuarios

- El administrador puede editar nombre, correo, contraseña, permisos financieros y proyectos asignados de responsables y checadores.
- Un responsable puede editar las cuentas de checador de su equipo, incluyendo sus datos, contraseña y proyectos permitidos.
- Se agregó la opción **Eliminar**. Bloquea el acceso y retira la cuenta del listado activo, pero conserva su registro en la base de datos para no perder trabajadores, asistencias, gastos y auditoría relacionados.
- No se permite eliminar cuentas de administrador principal ni la propia cuenta activa. Al archivar un responsable, se desactivan sus proyectos y se bloquean sus cuentas de checador.
- El rol permanece fijo durante la edición para proteger el historial; para otro rol se crea una nueva cuenta.

Aplicación web instalable para administrar personal, asistencia, finanzas y proyectos por responsable.

## Versión 1.6.0 — Proyectos asignados desde Usuarios y permisos

- Al crear una cuenta de **Responsable**, el administrador puede agregar varios proyectos en el mismo formulario.
- Al crear una cuenta de **Checador**, se selecciona al responsable propietario y se marcan los proyectos permitidos. Un responsable solo puede asignar sus propios proyectos.
- Se pueden agregar proyectos a responsables ya existentes desde la acción **+ Proyecto** del listado de usuarios.
- Los proyectos se guardan en `responsible_projects`; los proyectos autorizados de cada checador se conservan en `user_project_assignments`.
- Los formularios de **Personal** y **Finanzas** ya no permiten crear proyectos. Solo muestran los proyectos asignados al responsable. Si hay uno, se selecciona automáticamente; si hay varios, se elige en la lista.
- El servidor valida la relación entre responsable y proyecto para altas de personal, movimientos financieros y transferencias.
- La migración llena la tabla de proyectos a partir de los trabajadores y las asignaciones de checadores que ya existen, sin borrar datos anteriores.

## Actualizar el ZIP de la aplicación

1. Descarga `PERSONAL_COBANO_1_7.zip` de la entrega de ChatGPT.
2. En GitHub selecciona **Add file → Upload files**.
3. Sube el ZIP con el nombre exacto `PERSONAL_COBANO.zip`, reemplazando el anterior.
4. Confirma el commit en la rama `main`.
5. Render detectará el cambio y desplegará automáticamente. Espera a que el servicio quede **Live**.

No descomprimas el archivo. El Dockerfile copia `PERSONAL_COBANO.zip` desde la raíz del repositorio.

## Flujo recomendado

1. El administrador crea la cuenta de Responsable y agrega sus proyectos (uno o varios).
2. El responsable registra trabajadores y movimientos financieros. Solo puede seleccionar proyectos asignados a su cuenta.
3. El responsable crea una cuenta de Checador y asigna uno o varios de sus proyectos.
4. Al entrar, el checador solo puede revisar los proyectos autorizados. Si tiene uno, se selecciona automáticamente; si tiene varios, debe elegir.
5. La asistencia facial se guarda bajo el trabajador, responsable y proyecto correspondiente.

## Arquitectura gratuita

- Render Free ejecuta el backend Node.js; puede dormirse tras inactividad y su sistema de archivos es efímero.
- Supabase Free conserva PostgreSQL y almacenamiento privado para fotografías y comprobantes.
- Las consultas y descargas se autorizan en el servidor; un responsable no puede consultar gastos de otro responsable.
- La migración del proyecto no elimina registros existentes.

## Límites y seguridad

Los planes gratuitos pueden dormir, pausarse por inactividad o alcanzar sus cuotas, y no garantizan disponibilidad empresarial ni respaldos automáticos completos. Mantén copias de seguridad externas y comprueba que se puedan restaurar.

No subas bases de datos, fotos, descriptores faciales, tickets reales, archivos `.env`, contraseñas, `DATABASE_URL`, `DATABASE_SSL_CA` ni `SUPABASE_SERVICE_ROLE_KEY` al repositorio público.

El reconocimiento facial compara descriptores cifrados, pero no incorpora prueba de vida robusta/certificada. No debe ser el único control laboral. Antes de registrar rostros, prepara aviso de privacidad, consentimiento informado y reglas de conservación/eliminación.
