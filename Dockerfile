FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-openpyxl tzdata unzip \
    && rm -rf /var/lib/apt/lists/*
ENV TZ=America/Mexico_City
WORKDIR /app
COPY PERSONAL_COBANO.zip /tmp/PERSONAL_COBANO.zip
COPY patches/ /tmp/cobano-patches/
RUN unzip -q /tmp/PERSONAL_COBANO.zip -d /tmp/cobano-src \
    && cp -a /tmp/cobano-src/personal_cobano/. /app/ \
    && cp -a /tmp/cobano-patches/. /app/ \
    && rm -rf /tmp/cobano-src /tmp/PERSONAL_COBANO.zip /tmp/cobano-patches \
    && npm install --omit=dev \
    && mkdir -p /tmp/cobano-exports \
    && chown -R node:node /app /tmp/cobano-exports
USER node
ENV NODE_ENV=production PORT=10000 EXPORT_DIR=/tmp/cobano-exports COOKIE_SECURE=true
EXPOSE 10000
CMD ["node", "server.js"]
