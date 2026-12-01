FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-openpyxl build-essential tzdata unzip \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY PERSONAL_COBANO.zip /tmp/PERSONAL_COBANO.zip
RUN unzip -q /tmp/PERSONAL_COBANO.zip -d /tmp/cobano-src \
    && cp -a /tmp/cobano-src/personal_cobano/. /app/ \
    && rm -rf /tmp/cobano-src /tmp/PERSONAL_COBANO.zip \
    && npm install --omit=dev \
    && mkdir -p /var/data/uploads /var/data/exports \
    && chown -R node:node /app /var/data
ENV TZ=America/Mexico_City \
    NODE_ENV=production \
    PORT=10000 \
    DB_PATH=/var/data/cobano.sqlite \
    UPLOAD_DIR=/var/data/uploads \
    EXPORT_DIR=/var/data/exports \
    COOKIE_SECURE=true
USER node
EXPOSE 10000
CMD ["node", "server.js"]
