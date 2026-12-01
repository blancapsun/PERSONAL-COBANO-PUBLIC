# PERSONAL CÓBANO

Repositorio público para distribuir el código fuente de PERSONAL CÓBANO.

## Archivos

- `Dockerfile`: construcción de la aplicación para producción.
- `render.yaml`: configuración de despliegue en Render con disco persistente.
- `DEPLOY_RENDER.md`: instrucciones de publicación.
- `PERSONAL_COBANO.zip`: **pendiente de carga manual** del paquete de aplicación saneado.

## Paso pendiente: cargar el paquete fuente

Descarga el archivo saneado desde la entrega de ChatGPT y súbelo a la raíz de este repositorio con el nombre exacto:

`PERSONAL_COBANO.zip`

En GitHub: **Add file → Upload files** → selecciona el ZIP → **Commit changes** en `main`.

El ZIP ya fue revisado: no contiene contraseña inicial fija ni clave JWT fija. El servidor exige definir `JWT_SECRET` y `ADMIN_PASSWORD` en el entorno.

## Publicar

1. En Render conecta GitHub y autoriza este repositorio.
2. Selecciona **New → Blueprint** y elige `blancapsun/PERSONAL-COBANO-PUBLIC`.
3. Define `ADMIN_PASSWORD` como una contraseña propia de al menos 12 caracteres.
4. Revisa el costo mostrado antes de confirmar: esta configuración requiere un servidor Starter y un disco persistente de 1 GB.
5. Abre el dominio HTTPS de Render cuando el servicio esté **Live**.

GitHub distribuye el código; no ejecuta por sí mismo el servidor ni aloja la base de datos.

## Seguridad

- Este repositorio es público. Todo archivo subido aquí puede ser descargado por cualquier persona.
- No subir bases de datos reales, fotografías faciales, plantillas biométricas, tickets, comprobantes, archivos `.env` ni secretos.
- Configurar los secretos de producción en el panel de Render, nunca en Git.
- El reconocimiento facial actual compara descriptores, pero no tiene prueba de vida robusta/certificada. No debe ser el único control laboral hasta integrar y validar una protección anti-suplantación.
- Definir aviso de privacidad, consentimiento, finalidad, retención y eliminación de datos biométricos antes de operar.
