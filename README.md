# PERSONAL CÓBANO

Aplicación web instalable para administrar personal, asistencia, proyectos y finanzas de CÓBANO.

## Versión 2.3.2 — Saldo consolidado de responsable y checadores

- En **Usuarios y permisos**, el Administrador general puede activar o desactivar por checador la casilla **Autorizar que este checador registre gastos**, tanto al crear como al editar la cuenta. La casilla aparece dentro de la sección de proyectos del checador y también puede cambiarse desde la tabla de usuarios. Sin autorización, la cuenta conserva únicamente el acceso al checador de asistencia.
- El responsable puede entregar fondos desde **Finanzas → Dinero compartido con checadores** únicamente a checadores activos y autorizados, en sus proyectos asignados. Cada entrega registra importe, fecha, proyecto y concepto; queda guardada en una transacción y crea una notificación interna para el checador y un aviso administrativo.
- Al entregar fondos, el formulario procesa la acción sin recargar la página. Solo se actualiza el panel de fondos y Finanzas permanece abierta; los controles se conectan después de insertar el panel para evitar envíos normales del navegador.
- El checador autorizado puede registrar únicamente egresos de sus proyectos asignados y hasta el saldo recibido. Puede adjuntar ticket o comprobante.
- Los gastos quedan asociados al responsable, al proyecto y al usuario checador que los registró. El responsable puede consultar los movimientos y comprobantes de sus checadores, identificados por nombre.
- En Finanzas, el saldo verde del responsable muestra el total consolidado: ingresos menos todos los gastos reales del responsable y de sus checadores. La entrega de fondos es una transferencia interna y no reduce el total por sí misma.
- Dentro del mismo saldo verde aparece **Compartido con checadores**, con cada persona, lo recibido, lo gastado y el saldo restante. El formulario para compartir fondos queda al final del módulo de Finanzas.
- Las entregas reducen el disponible del responsable una sola vez. Los gastos del checador reducen su propio saldo restante y aparecen como comprobación en el estado de cuenta del responsable, sin volver a descontarse del saldo general.
- Las alertas administrativas incluyen **Marcar atendida** y guardan quién realizó la acción.
- La migración es no destructiva; no requiere borrar ni recrear la base de datos de Supabase.

Esta versión permite enviar a **Eliminados** registros de Personal, Asistencia y Finanzas.

- **Personal:** al eliminar un trabajador, queda en papelera durante siete días. Si se restaura dentro del plazo, recupera su estado anterior y vuelve a mostrarse junto con su historial.
- **Asistencia:** se pueden enviar a papelera registros individuales o un periodo completo. Mientras están en papelera, no cuentan en las vistas ni en los reportes.
- **Finanzas:** se pueden enviar ingresos y gastos a papelera. El saldo se recalcula sin incluir los movimientos eliminados.
- **Módulo Eliminados:** filtra por Personal, Asistencia y Finanzas; muestra fecha, motivo y tiempo restante; permite restaurar o eliminar definitivamente.
- **Después de siete días:** el servidor elimina registros vencidos y sus fotos/comprobantes privados. La tarea corre al iniciar el servicio, cada hora mientras está despierto y al abrir la papelera.
- La API bloquea la restauración después de siete días y evita restaurar una asistencia duplicada para la misma persona/fecha.
- La eliminación definitiva de un trabajador también elimina su historial de asistencias, periodos de descanso/vacaciones/incapacidad y transferencias relacionadas. Antes del vencimiento esos datos permanecen y se recuperan al restaurar al trabajador.


### Notificaciones push en celulares

- La aplicación envía notificaciones del sistema a los dispositivos suscritos de usuarios con rol **Administrador general** o **Administrador de personal**. Los demás roles no pueden suscribir dispositivos ni reciben push.
- Los avisos internos del panel se conservan; el push es un canal adicional y se activa por dispositivo desde **Panel general → Avisos y alertas administrativas → Activar notificaciones en este dispositivo**.
- La pareja VAPID se genera automáticamente una sola vez y se almacena cifrada en PostgreSQL usando una derivación de `JWT_SECRET`. No es necesario agregar claves VAPID en Render. No cambies `JWT_SECRET` después de iniciar el sistema.
- En Android, abre PERSONAL CÓBANO con Chrome o un navegador compatible, permite las notificaciones y activa el botón dentro de la app.
- En iPhone/iPad con iOS/iPadOS 16.4 o posterior, abre el sitio en Safari, usa **Compartir → Agregar a pantalla de inicio**, abre el icono instalado y pulsa el botón de activación dentro de la app.
- Al cerrar sesión, la suscripción push de ese dispositivo se elimina para evitar avisos administrativos en equipos compartidos.
- El servidor envía un texto genérico en la pantalla bloqueada; el detalle completo permanece dentro de PERSONAL CÓBANO.

### Nota sobre Render Free

Render Free puede suspender el servicio por inactividad. Si un elemento vence mientras el servicio duerme, la purga automática se ejecuta al despertar o al abrir la papelera; puede ocurrir un poco después de las 7 × 24 horas. La API ya no permite restaurarlo después del vencimiento.

## Actualizar la aplicación

1. Descarga `PERSONAL_COBANO_2_0.zip` desde la entrega de ChatGPT.
2. En este repositorio selecciona **Add file → Upload files**.
3. Sube el ZIP y reemplaza el archivo existente con el nombre exacto `PERSONAL_COBANO.zip` en la raíz.
4. Confirma el commit en la rama `main`.
5. Render detectará el commit y desplegará automáticamente. Espera a que el servicio quede **Live**.
6. Recarga con `Ctrl + Shift + R`; si está instalada como PWA, ciérrala completamente y vuelve a abrirla.

No descomprimas el ZIP. El Dockerfile de la raíz lo extrae desde `PERSONAL_COBANO.zip`.

## Arquitectura y seguridad

- Render Free ejecuta el backend Node.js.
- Supabase conserva PostgreSQL y el almacenamiento privado para fotos y comprobantes.
- Esta actualización aplica migraciones no destructivas; no requiere borrar ni recrear Supabase.
- No publiques bases de datos, fotografías, descriptores faciales, comprobantes, archivos `.env`, contraseñas, `DATABASE_URL`, `DATABASE_SSL_CA` ni `SUPABASE_SERVICE_ROLE_KEY` en este repositorio público.
- Los planes gratuitos pueden dormir, pausarse por inactividad o alcanzar sus cuotas. Mantén copias de seguridad externas y comprueba su restauración.
- El reconocimiento facial no integra prueba de vida robusta/certificada y no debe ser el único control laboral.
