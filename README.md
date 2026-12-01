# PERSONAL CÓBANO

Aplicación web instalable para administrar personal, asistencia y finanzas de CÓBANO.

## Versión 1.5.0 — Checadores por proyecto

Esta actualización permite que un responsable cree cuentas de checador para sus propios proyectos:

- En **Usuarios y permisos**, un responsable puede crear únicamente usuarios con rol Checador.
- El administrador también puede crear un checador, seleccionando primero al responsable propietario.
- Antes de crear la cuenta se seleccionan uno o varios proyectos que ya existan en el directorio de personal activo de ese responsable.
- Si hay un solo proyecto, queda seleccionado automáticamente. Si hay varios, el administrador/responsable elige los permitidos.
- Cada cuenta de checador queda vinculada a su responsable y a los proyectos seleccionados.
- Al iniciar sesión, el checador solo ve sus proyectos autorizados. Si tiene uno, se selecciona automáticamente; si tiene varios, elige en cuál registrará asistencia.
- El servidor verifica la asignación y limita la búsqueda facial al responsable y proyecto autorizados. Cambiar el valor desde el navegador no permite checar otro proyecto.
- La asistencia queda guardada en el expediente del trabajador con su responsable/proyecto originales. El responsable recibe una notificación y ve el registro en su módulo de asistencia/panel al actualizarse la sincronización.
- En los formularios de alta de personal y finanzas, el proyecto se elige de los proyectos que el responsable ya tiene registrados. Si existe solo uno se preselecciona; si hay varios se muestran como opciones. Se puede registrar un nuevo proyecto desde el formulario de personal.

La migración SQL agrega `users.checker_owner_id` y la tabla `user_project_assignments`; no elimina ni modifica trabajadores, asistencias ni movimientos existentes.

## Actualizar el ZIP de la aplicación

1. Descarga `PERSONAL_COBANO_1_5.zip` desde la entrega de ChatGPT.
2. En GitHub selecciona **Add file → Upload files**.
3. Sube el ZIP con el nombre exacto `PERSONAL_COBANO.zip`, reemplazando el anterior.
4. Confirma el commit en `main`.
5. Render detectará el cambio y desplegará automáticamente. Espera a que el servicio quede **Live**.

No descomprimas el archivo. El Dockerfile copia `PERSONAL_COBANO.zip` desde la raíz del repositorio.

## Uso del checador

1. El responsable registra trabajadores y asigna cada uno a un proyecto.
2. En **Usuarios y permisos**, crea una cuenta de Checador y marca uno o varios proyectos permitidos.
3. Comparte las credenciales del checador con la persona que operará ese dispositivo.
4. El checador inicia sesión, selecciona el proyecto cuando tenga más de uno y abre la cámara.
5. La asistencia aparece bajo el responsable del trabajador y se genera un aviso para el responsable.

## Arquitectura

- Render Free ejecuta el backend Node.js; puede dormirse por inactividad y su sistema de archivos es efímero.
- Supabase Free conserva PostgreSQL y almacenamiento privado para fotos y comprobantes.
- La autorización por proyecto se verifica en el servidor y no solo en la interfaz.
- Mantén respaldos externos; los planes gratuitos no ofrecen disponibilidad empresarial garantizada ni backups automáticos completos.

## Seguridad biométrica

El reconocimiento facial compara descriptores cifrados, pero no incorpora prueba de vida robusta/certificada. No debe ser el único control laboral. Antes de registrar rostros, prepara aviso de privacidad, consentimiento informado y políticas de conservación/eliminación.

No publiques bases de datos, fotos, descriptores faciales, comprobantes, archivos `.env`, contraseñas, `DATABASE_URL`, `DATABASE_SSL_CA` ni `SUPABASE_SERVICE_ROLE_KEY` en este repositorio público.
