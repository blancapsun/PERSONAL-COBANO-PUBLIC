# PERSONAL CÓBANO

Aplicación web instalable para administrar personal, asistencia, proyectos y finanzas de CÓBANO.

## Versión 2.0.0 — Módulo Eliminados

Esta versión agrega una papelera común para los registros de Personal, Asistencia y Finanzas:

- Desde **Personal**, al eliminar un trabajador, este pasa a **Eliminados**. Durante el plazo de retención se puede restaurar con su historial de asistencia, periodos de ausencia y transferencias.
- Desde **Asistencia del día** o el concentrado, un registro se puede enviar a **Eliminados** sin borrarlo inmediatamente.
- Desde **Finanzas**, un ingreso o gasto se puede enviar a **Eliminados**; el saldo se recalcula excluyendo ese movimiento.
- El módulo **Eliminados** permite filtrar por tipo, ver motivo y fecha, restaurar o eliminar definitivamente.
- La retención es de siete días desde el momento de eliminación. Al vencer el plazo, el servidor borra el registro y los archivos privados asociados.
- La restauración está bloqueada después de siete días. También se evita restaurar una asistencia si ya existe otro registro activo de la misma persona en esa fecha.
- Las acciones quedan en auditoría y las operaciones relevantes generan avisos para Administrador general y Administrador de personal.

### Nota sobre el plan gratuito

Render Free suspende la instancia cuando no hay actividad. La purga se ejecuta al iniciar el servidor, cada hora mientras está despierto y al abrir el módulo Eliminados. Por eso, si el servicio estuvo suspendido al cumplirse siete días, la eliminación automática ocurrirá al despertar la aplicación, no necesariamente en el segundo exacto del vencimiento. La API no permite restaurar un elemento que ya superó los siete días.

## Actualizar la aplicación

1. Descarga el paquete `PERSONAL_COBANO_2_0.zip` de la entrega de ChatGPT.
2. En GitHub abre `blancapsun/PERSONAL-COBANO-PUBLIC`.
3. Selecciona **Add file → Upload files**.
4. Sube el ZIP y reemplaza el existente con el nombre exacto `PERSONAL_COBANO.zip` en la raíz del repositorio.
5. Confirma el commit en la rama `main`. Render detectará el cambio y desplegará automáticamente.
6. Espera a que Render indique **Live**. Recarga con `Ctrl + Shift + R`; en la app instalada, ciérrala completamente y vuelve a abrirla.

No descomprimas el ZIP. El Dockerfile del repositorio espera `PERSONAL_COBANO.zip` y extrae la carpeta `personal_cobano/`.

## Arquitectura y conservación de datos

- Render Free ejecuta el backend Node.js.
- Supabase conserva PostgreSQL y los archivos privados de fotos y comprobantes.
- La actualización usa migraciones no destructivas y **no requiere borrar ni recrear Supabase**.
- Al eliminar definitivamente a un trabajador, también se eliminan sus registros de asistencia, periodos de ausencia y transferencias relacionados. Mientras esté en la papelera, esos datos se conservan.
- Los comprobantes y las fotografías se mantienen en almacenamiento privado durante la retención y se borran al completar la eliminación definitiva.

## Seguridad

No subas bases de datos reales, fotografías, descriptores faciales, tickets, comprobantes, archivos `.env`, contraseñas, `DATABASE_URL`, `DATABASE_SSL_CA` ni `SUPABASE_SERVICE_ROLE_KEY` a este repositorio público.

Los planes gratuitos pueden dormir, pausarse por inactividad o alcanzar sus cuotas; no proporcionan disponibilidad empresarial garantizada ni respaldos automáticos completos. Mantén copias de seguridad externas y comprueba su restauración. El reconocimiento facial no incorpora prueba de vida robusta/certificada y no debe ser el único control laboral.
