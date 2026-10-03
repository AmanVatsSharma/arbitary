# syntax=docker/dockerfile:1
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json nx.json tsconfig.base.json ./
COPY apps/arb-monitor/package.json apps/arb-monitor/package.json
COPY apps/arb-monitor-e2e/package.json apps/arb-monitor-e2e/package.json
COPY arb-monitor-ui/package.json arb-monitor-ui/package.json
RUN npm ci

FROM node:20-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build -- --projects arb-monitor,shared-types

FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nestjs
COPY --from=build /app/dist/apps/arb-monitor ./dist/apps/arb-monitor
COPY --from=build /app/dist/shared-types ./dist/shared-types
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./
USER nestjs
EXPOSE 3000
CMD ["node", "dist/apps/arb-monitor/main.js"]
