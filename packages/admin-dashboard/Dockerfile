# Build from the repository root with -f packages/admin-dashboard/Dockerfile.
FROM node:24-alpine AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/admin-dashboard/package.json packages/admin-dashboard/
RUN npm ci --workspace=admin-dashboard --ignore-scripts --no-audit --no-fund

FROM dependencies AS builder
ENV NODE_OPTIONS=--max-old-space-size=4096
WORKDIR /app/packages/admin-dashboard
COPY packages/admin-dashboard/*.ts packages/admin-dashboard/tsconfig*.json packages/admin-dashboard/index.html packages/admin-dashboard/postcss.config.js ./
COPY packages/admin-dashboard/src ./src
COPY packages/admin-dashboard/public ./public
RUN npm run build

FROM dependencies AS runtime
WORKDIR /app/packages/admin-dashboard
COPY --from=builder /app/packages/admin-dashboard/dist ./dist
COPY packages/admin-dashboard/server.ts packages/admin-dashboard/providerTelemetry.ts packages/admin-dashboard/adminSecurity.ts ./
EXPOSE 3333
CMD ["node", "--import", "tsx", "server.ts"]
