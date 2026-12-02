# PERSONAL CÓBANO

Aplicación web instalable para administrar personal, asistencia, proyectos y finanzas de CÓBANO.

## Versión 2.0.0 — Eliminados (papelera de siete días)

Esta versión permite enviar a **Eliminados** registros de Personal, Asistencia y Finanzas.

- **Personal:** al eliminar un trabajador, queda en papelera durante siete días. Si se restaura dentro del plazo, recupera su estado anterior y vuelve a mostrarse junto con su historial.
- **Asistencia:** se pueden enviar a papelera registros individuales o un periodo completo. Mientras están en papelera, no cuentan en las vistas ni en los reportes.
- **Finanzas:** se pueden enviar ingresos y gastos a papelera. El saldo se recalcula sin incluir los movimientos eliminados.
- **Módulo Eliminados:** filtra por Personal, Asistencia y Finanzas; muestra fecha, motivo y tiempo restante; permite restaurar o eliminar definitivamente.
- **Después de siete días:** el servidor elimina registros vencidos y sus fotos/comprobantes privados. La tarea corre al iniciar el servicio, cada hora mientras está despierto y al abrir la papelera.
- La API bloquea la restauración después de siete días y evita restaurar una asistencia duplicada para la misma persona/fecha.
- La eliminación definitiva de un trabajador también elimina su historial de asistencias, periodos de descanso/vacaciones/incapacidad y transferencias relacionadas. Antes del vencimiento esos datos permanecen y se recuperan al restaurar al trabajador.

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
