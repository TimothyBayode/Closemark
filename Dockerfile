# No `# syntax=` front-matter and no `VOLUME` instruction: Railway's builder
# validates the file before the first step and rejects both, and it mounts a
# volume at the chosen path itself. Plain BuildKit instructions only.

# ---- build the Vite site -----------------------------------------------------
FROM node:24-bookworm-slim AS build
WORKDIR /app
ENV CI=true

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
# Vite bakes VITE_ variables into the bundle at build time. Render (and most
# Docker hosts) can pass them here as build args when you need a custom RPC.
ARG VITE_SOLANA_RPC_URL
ARG VITE_DEADLINE_API_URL
ARG VITE_MARKET_HISTORY_URL
ARG VITE_VERCEL_ANALYTICS
RUN npm run build

# ---- runtime: static site + APIs in one process ------------------------------
FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/dist ./dist
COPY server ./server
COPY backend ./backend
COPY scripts ./scripts
COPY lib/market-catalog.ts ./lib/market-catalog.ts

# Writable stores live here; the host's volume mounts over it.
RUN mkdir -p /var/data

EXPOSE 8080
CMD ["node", "server/production.mjs"]
