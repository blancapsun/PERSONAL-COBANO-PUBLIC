# PERSONAL CÓBANO

Aplicación web para administrar personal, asistencia, finanzas y reportes privados por responsable.

## Versión 1.2.0 — Estado de cuenta semanal y reporte general

Esta actualización conserva los ingresos y egresos existentes y modifica la exportación de gastos para que use el formato de estado de cuenta del ejemplo compartido:

- Bloques semanales con encabezado de periodo.
- Columnas: **FECHA · CONCEPTO · DEPOSITO · CONCEPTO · IMPORTE · SALDO**.
- El saldo inicial de cada semana se arrastra desde la anterior.
- Cada ingreso se suma en DEPÓSITO; cada egreso se resta en IMPORTE.
- El saldo puede ser negativo y se resalta en rojo cuando los egresos superan los ingresos.

### Descarga del responsable
El responsable descarga un libro con su resumen, gráficas y su hoja de estado de cuenta. El servidor limita la consulta a los movimientos del usuario autenticado.

### Descarga del administrador
Al seleccionar **Todos los responsables**, el administrador descarga un libro con:
1. Resumen general de todos los responsables y gráficas comparativas.
2. Hoja de movimientos consolidados del periodo.
3. Una hoja de estado de cuenta semanal por cada responsable activo.
4. Notas sobre el cálculo del saldo y su interpretación.

El administrador también puede filtrar por un solo responsable. La autorización se valida en el servidor; un responsable no puede descargar los movimientos de otra persona.

## Actualizar el ZIP en este repositorio

1. Descarga el archivo `PERSONAL_COBANO_1_2.zip` de la entrega de ChatGPT.
2. En GitHub selecciona **Add file → Upload files**.
3. Sube el ZIP actualizado y conserva el nombre exacto `PERSONAL_COBANO.zip`, reemplazando el anterior.
4. Confirma el commit en la rama `main`.
5. Render detectará el cambio y realizará un nuevo despliegue. Espera a que el servicio indique **Live**.

No descomprimas el archivo. El Dockerfile busca `PERSONAL_COBANO.zip` en la raíz del repositorio.

## Funciones incluidas

- Usuarios por rol, creación de cuentas y permisos.
- Registro de trabajadores por responsable.
- Checador facial con nombre y hora visibles durante 6 segundos después de reconocer al trabajador.
- Asistencia con hora de entrada; sin hora de salida ni GPS.
- Simbología: ✓ Asistencia, ✕ Falta, R Retardo, P Permiso, I Incapacidad, D Descanso, V Vacaciones.
- Reportes de asistencia quincenales y mensuales en Excel.
- Ingresos, egresos y saldo acumulado; un saldo negativo identifica dinero propio utilizado o un faltante por aclarar.
- Tickets y fotografías en almacenamiento privado de Supabase.

## Despliegue gratuito

- **Render Free** ejecuta el servidor; puede dormir tras inactividad y su sistema de archivos es efímero.
- **Supabase Free** almacena PostgreSQL y archivos en un bucket privado; tiene límites de almacenamiento, pausas por inactividad y no incluye backups automáticos.
- Revisa `DEPLOY_RENDER.md` para conectar las variables y el certificado TLS.
- Mantén respaldos externos y verifica su restauración. La modalidad gratuita sirve para pruebas y equipos pequeños, no para una operación crítica con disponibilidad garantizada.

## Seguridad

No subas bases de datos, fotografías, descriptores faciales, tickets reales, archivos `.env`, contraseñas, `DATABASE_URL`, `DATABASE_SSL_CA` ni `SUPABASE_SERVICE_ROLE_KEY` al repositorio público.

El reconocimiento facial cifra las plantillas, pero esta versión no incorpora prueba de vida robusta/certificada. No debe ser el único medio de control laboral. Antes de registrar rostros, prepara aviso de privacidad, consentimiento informado y reglas de conservación/eliminación de datos.
