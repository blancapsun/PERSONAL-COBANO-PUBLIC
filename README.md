# PERSONAL CÓBANO

Sistema web para administrar personal, asistencia, finanzas y proyectos por responsable.

## Versión 1.9.0 — Avisos administrativos y asistencia simplificada

- Las notificaciones y alertas de saldo negativo solo son visibles para **Administrador general** y **Administrador de personal**; los endpoints de notificaciones también están restringidos a esos roles.
- Los responsables ven información de su propio personal, asistencia e ingresos/gastos/saldo. Los checadores ven el conteo de trabajadores y asistencias de hoy únicamente en sus proyectos asignados. Los usuarios de consulta solo ven datos financieros con permiso expreso.
- Se mantiene fuera del Panel general el total de gastos generales.
- Asistencia se divide en lista diaria y concentrado por persona, con vista primera quincena, segunda quincena o mes completo.
- Descansos, vacaciones e incapacidades se programan desde el expediente de Personal y aparecen automáticamente en los días correspondientes.
- La baja se marca únicamente en su fecha efectiva.
- Se puede eliminar la asistencia del periodo mostrado con confirmación y motivo; la operación queda auditada y avisa a los administradores.
- Las correcciones de asistencia requieren motivo, se registran en auditoría y generan aviso administrativo.
- Navegación móvil: cada módulo se agrega al historial del navegador, para que Atrás del teléfono y los gestos de navegación regresen a la vista anterior.
- Service worker y recursos estáticos actualizados a versión 1.9.0.

## Actualizar la aplicación

1. Descarga el paquete `PERSONAL_COBANO_1_9.zip` de la entrega de ChatGPT.
2. En GitHub selecciona **Add file → Upload files**.
3. Sube el ZIP y reemplaza el archivo existente con el nombre exacto `PERSONAL_COBANO.zip` en la raíz.
4. Confirma el commit en la rama `main`.
5. Render desplegará el nuevo commit. Espera a que aparezca **Live**.
6. Actualiza el navegador con `Ctrl + Shift + R`. Si la app está instalada como PWA, ciérrala completamente y vuelve a abrirla.

No descomprimas el ZIP: el Dockerfile lo extrae dentro de la carpeta `personal_cobano/`.

## Datos y seguridad

- Esta actualización no elimina ni cambia el esquema de Supabase ni los registros existentes.
- Avisos antiguos dirigidos a responsables dejarán de ser visibles mediante la API; solo los leen admin y personal_admin.
- No subas bases de datos, fotos, descriptores faciales, tickets reales, archivos `.env`, contraseñas, `DATABASE_URL`, `DATABASE_SSL_CA` ni `SUPABASE_SERVICE_ROLE_KEY` al repositorio público.
- El reconocimiento facial compara descriptores cifrados, pero no incorpora prueba de vida robusta/certificada. No debe ser el único medio de control laboral.
- Render Free puede dormir tras inactividad y Supabase Free tiene límites y no incluye respaldos automáticos completos. Mantén respaldos externos y prueba su restauración.
