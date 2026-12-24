# Server Node (Nitro node-server) untuk hosting di luar Vercel. Lihat docs/vpsnerds.md.
# Tanpa rahasia saat build: key API dkk. hanya env runtime (NUXT_*).
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --ignore-scripts --no-audit --no-fund && npm rebuild sharp
COPY . .
ARG API_BASE_URL=https://v2.himasif.id/api
ENV API_BASE_URL=$API_BASE_URL NODE_OPTIONS=--max-old-space-size=2048 NUXT_TELEMETRY_DISABLED=1
RUN npx nuxt prepare && npx nuxt build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 NUXT_MEDIA_CACHE_DIR=/cache/media MALLOC_ARENA_MAX=2
COPY --from=build /app/.output ./.output
RUN mkdir -p /cache/media && chown -R node:node /cache
USER node
VOLUME /cache
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", ".output/server/index.mjs"]
