# syntax=docker/dockerfile:1
FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY . .
RUN npm run build

FROM node:22-slim AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

FROM node:22-slim
ENV NODE_ENV=production \
    APIVOLT_IN_DOCKER=1 \
    APIVOLT_PROJECTS_DIR=/data
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY demo ./demo
COPY package.json ./
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 4317
VOLUME /data
# En mode démo, le garde d'hôte (421) s'applique aussi à /api/health : la sonde (src/server/healthcheck.ts) envoie l'hôte public attendu.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "dist/server/healthcheck.js"]
# Pas de dossier en argument : le mode démo le refuse. Le mode local lit APIVOLT_PROJECTS_DIR (/data).
CMD ["node", "dist/server/cli.js", "--no-open"]
