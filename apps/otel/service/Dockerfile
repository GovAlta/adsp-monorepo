FROM node:20-alpine AS builder

WORKDIR /app

# Copy package files for install
COPY package*.json ./
RUN npm ci --ignore-scripts

# Copy source
COPY apps/otel/service ./apps/otel/service
COPY tsconfig.base.json ./
COPY jest.preset.js ./

# Build with webpack
RUN npx nx build otel-service --configuration=production

# ── Runtime stage ─────────────────────────────────────────────────────────────
FROM node:20-alpine

WORKDIR /app

# OTel packages must be present for auto-instrumentation patching at runtime
COPY --from=builder /app/dist/apps/otel-service ./
COPY --from=builder /app/dist/apps/otel-service/package.json ./
RUN npm install --production --ignore-scripts

EXPOSE 3100

ENV NODE_ENV=production
ENV PORT=3100
ENV OTEL_SERVICE_NAME=adsp-otel-demo
ENV OTEL_SERVICE_VERSION=1.0.0

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://localhost:3100/health || exit 1

CMD ["node", "main.js"]
