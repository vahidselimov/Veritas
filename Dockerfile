# VERITAS // CORPUS: both engines in one image (.NET 9 API on 127.0.0.1:5000 and Next.js 15 on :3000).
# docker-compose.prod.yml runs it together with PostgreSQL.

# --- Stage 1: .NET 9 API ---
FROM mcr.microsoft.com/dotnet/sdk:9.0 AS backend-builder
WORKDIR /src
COPY backend/src/Veritas.Core.Domain/*.csproj backend/src/Veritas.Core.Domain/
COPY backend/src/Veritas.Core.Infrastructure/*.csproj backend/src/Veritas.Core.Infrastructure/
COPY backend/src/Veritas.Core.Api/*.csproj backend/src/Veritas.Core.Api/
RUN dotnet restore backend/src/Veritas.Core.Api/Veritas.Core.Api.csproj
COPY backend/src/ backend/src/
RUN dotnet publish backend/src/Veritas.Core.Api/Veritas.Core.Api.csproj -c Release -o /app/backend-publish --no-restore

# --- Stage 2: Next.js 15 ---
FROM node:24-bookworm-slim AS frontend-builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
RUN npm run build && npm prune --omit=dev --no-audit --no-fund && rm -rf .next/cache

# --- Stage 3: Runtime ---
FROM mcr.microsoft.com/dotnet/aspnet:9.0-bookworm-slim AS runner
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends supervisor curl \
        poppler-utils tesseract-ocr tesseract-ocr-eng tesseract-ocr-aze tesseract-ocr-rus \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 veritas

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV CORE_API_URL=http://127.0.0.1:5000
ENV Logging__LogLevel__Default=Warning
ENV VERITAS_DATA_DIR=/app/accounts

COPY --from=frontend-builder /usr/local/bin/node /usr/local/bin/node
COPY --from=frontend-builder /app/package.json /app/next.config.mjs ./
COPY --from=frontend-builder /app/node_modules ./node_modules
COPY --from=frontend-builder --chown=veritas /app/.next ./.next
COPY --from=frontend-builder /app/public ./public
COPY --from=frontend-builder /app/drizzle ./drizzle
COPY --from=frontend-builder /app/docker ./docker
COPY --from=backend-builder /app/backend-publish ./backend
# A new volume takes its owner from this directory.
RUN mkdir -p backend/uploads accounts && chown veritas backend/uploads accounts

USER veritas
EXPOSE 3000
CMD ["sh", "-c", "node docker/migrate.mjs && exec supervisord -c docker/supervisord.conf"]
