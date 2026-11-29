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
    APIVOLT_IN_DOCKER=1
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY demo ./demo
COPY package.json ./
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 4317
VOLUME /data
# En mode démo, le garde d'hôte (421) s'applique aussi à /api/health : la sonde envoie l'hôte public attendu.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3   CMD ["node", "-e", "const p=process.env.APIVOLT_PORT||4317;fetch('http://127.0.0.1:'+p+'/api/health',{headers:{host:process.env.APIVOLT_PUBLIC_HOST||'127.0.0.1:'+p}}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "dist/server/cli.js", "/data", "--no-open"]
