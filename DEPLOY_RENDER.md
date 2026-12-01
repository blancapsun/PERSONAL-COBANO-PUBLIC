# Publicar PERSONAL CÓBANO en Render

1. Sube el ZIP saneado a la raíz con el nombre exacto `PERSONAL_COBANO.zip`.
2. En Render conecta GitHub y autoriza este repositorio público.
3. Selecciona **New → Blueprint** y elige `blancapsun/PERSONAL-COBANO-PUBLIC`.
4. Render leerá `render.yaml`; define `ADMIN_PASSWORD` como una contraseña propia de al menos 12 caracteres.
5. Revisa el precio antes de confirmar: la plantilla requiere un servicio Starter y un disco persistente de 1 GB.
6. Cuando el servicio esté **Live**, abre el dominio HTTPS de Render.

No subas archivos `.env`, bases de datos reales, fotografías faciales, plantillas biométricas ni comprobantes.
El repositorio es público: todo archivo que agregues podrá ser descargado por cualquier persona.

La versión actual compara descriptores faciales, pero no dispone de prueba de vida robusta/certificada; no debe ser el único control laboral hasta integrar y validar esa protección.
