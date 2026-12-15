# syntax=docker/dockerfile:1
#
# Manga Studio – images:
#   runtime (default): built app + Node server + optional Claude CLI
#   dev:               Vite dev server with hot reload (see compose.dev.yaml)

ARG NODE_VERSION=24

# ---------- Dependencies ----------
FROM node:${NODE_VERSION}-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# ---------- Base with Claude CLI (for runtime and dev) ----------
FROM node:${NODE_VERSION}-bookworm-slim AS base
# Claude CLI for the "Claude CLI" story AI backend (subscription login). Skip with INSTALL_CLAUDE_CLI=false.
ARG INSTALL_CLAUDE_CLI=true
ARG CLAUDE_CODE_VERSION=latest
ENV DISABLE_AUTOUPDATER=1 \
    DISABLE_TELEMETRY=1 \
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \
    CLAUDE_CONFIG_DIR=/data/claude
RUN if [ "$INSTALL_CLAUDE_CLI" = "true" ]; then \
      npm install -g --no-audit --no-fund "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" && npm cache clean --force; \
    fi \
 && mkdir -p /data/claude /data/app && chown -R node:node /data
WORKDIR /app

# ---------- Dev ----------
FROM base AS dev
ENV IN_DOCKER=1 PORT=5173 DATA_DIR=/data/app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node . .
USER node
EXPOSE 5173
CMD ["npx", "vite"]

# ---------- Build ----------
FROM deps AS build
COPY . .
RUN npm run build

# ---------- Runtime ----------
FROM base AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=5173 DATA_DIR=/data/app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
RUN mkdir -p /data/app && chown -R node:node /data
USER node
EXPOSE 5173
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:5173/').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "dist-server/index.js"]
