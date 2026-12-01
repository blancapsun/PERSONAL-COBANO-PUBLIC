# PERSONAL CÓBANO

Aplicación web instalable para administrar personal, asistencia, ingresos y gastos de CÓBANO.

## Versión 1.3.0 — Semana de control y app móvil

- Periodo financiero fijo de **sábado a viernes**, conforme al ejemplo solicitado: sábado 28/11/2026 a viernes 04/12/2026; sábado 05/12/2026 inicia una semana nueva.
- Finanzas muestra el periodo semanal, ingresos, gastos, saldo acumulado y saldo negativo si los gastos superan los ingresos.
- El tipo de movimiento se presenta como **Ingreso** o **Gasto**.
- En el perfil de responsable, su nombre aparece automáticamente desde la sesión; el backend asigna el movimiento al usuario autenticado. El administrador puede seleccionar responsable.
- Dos exportaciones: **semana actual** y **todas las semanas**. El Excel agrupa cada bloque sábado-viernes, conserva el saldo inicial, calcula saldo semanal y acumula saldos.
- Responsable: exporta solo su propio estado de cuenta. Administrador: descarga resumen general, movimientos de todos y una hoja semanal por responsable (o filtra a una persona).
- Se incorporó el logotipo Cóbano Forestal y Ambiental y una PWA instalable con icono y accesos directos a Finanzas y Checador.
- El resultado de reconocimiento facial permanece visible 8 segundos después del registro.

## Actualizar el ZIP de la aplicación

1. Descarga `PERSONAL_COBANO_1_3.zip` de la entrega de ChatGPT.
2. En GitHub, selecciona **Add file → Upload files**.
3. Sube el nuevo paquete y conserva el nombre exacto `PERSONAL_COBANO.zip`, reemplazando el anterior.
4. Confirma el commit en `main`. Render detectará el cambio y desplegará automáticamente.
5. Espera a que Render indique **Live** y prueba con movimientos ficticios antes de registrar datos reales.

No descomprimas el ZIP. El Dockerfile copia `PERSONAL_COBANO.zip` desde la raíz del repositorio.

## Arquitectura

- **Render Free** ejecuta el backend Node.js; puede dormirse después de inactividad y el sistema de archivos local es efímero.
- **Supabase Free** guarda PostgreSQL y comprobantes/fotografías en un bucket privado.
- Las consultas de gastos se restringen en el servidor por usuario. Un responsable no recibe movimientos de otro responsable.
- La conexión PostgreSQL valida TLS con el certificado raíz de Supabase.

## Instalar en el celular

La aplicación funciona como PWA. En Android/Chrome usa **Instalar app**; en iPhone abre el enlace con Safari, usa **Compartir → Agregar a pantalla de inicio**. El icono usa el emblema del logotipo CÓBANO. Los accesos directos de la PWA incluyen Finanzas y Checador facial.

Esto instala una aplicación web con icono y ventana independiente; no es un widget nativo de Android/iOS con datos en vivo. Para un widget nativo sería necesario desarrollar una app móvil nativa.

## Limitaciones y seguridad

Render Free puede dormir tras inactividad y Supabase Free tiene límites de base de datos/almacenamiento, puede pausar proyectos inactivos y no incluye copias de seguridad automáticas. Mantén respaldos externos y revisa su restauración. La modalidad gratuita es de prueba/equipo pequeño, no una garantía de disponibilidad empresarial.

No publiques bases de datos, fotografías, descriptores faciales, comprobantes, archivos `.env`, contraseñas, `DATABASE_URL`, `DATABASE_SSL_CA` ni `SUPABASE_SERVICE_ROLE_KEY` en este repositorio público.

El reconocimiento facial compara descriptores cifrados, pero no integra prueba de vida robusta/certificada. No debe ser el único medio de control laboral. Antes de registrar rostros, prepara aviso de privacidad, consentimiento informado y políticas de conservación/eliminación.
