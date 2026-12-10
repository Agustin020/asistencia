# Imagen de producción (Coolify u otro Docker). La base va aparte: DATABASE_URL a un Postgres.
FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=3000
WORKDIR /app

# Primero las dependencias, para que la caché de Docker las reuse si sólo cambia el código.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY backend ./backend
COPY frontend ./frontend

# Sin DATABASE_URL la app usaría un Postgres embebido en ./data: se deja la carpeta lista para el usuario sin privilegios.
RUN mkdir -p /app/data && chown node:node /app/data
USER node

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null || exit 1

CMD ["node", "backend/server.js"]
