# Build from the repository root:
#   docker build -f apps/staff-web/Dockerfile \
#     --build-arg NEXT_PUBLIC_API_BASE=https://api.example.sa/api/v1 -t buraidah-staff .
FROM node:22-bookworm-slim AS build
RUN corepack enable
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/api/package.json ./apps/api/package.json
COPY apps/admin/package.json ./apps/admin/package.json
COPY apps/staff-web/package.json ./apps/staff-web/package.json
RUN pnpm install --frozen-lockfile

COPY apps/staff-web ./apps/staff-web
ARG NEXT_PUBLIC_API_BASE
ENV NEXT_PUBLIC_API_BASE=$NEXT_PUBLIC_API_BASE
ENV NEXT_OUTPUT_STANDALONE=true
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm exec turbo run build --filter=@buraidah/staff-web

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3002
WORKDIR /app

COPY --from=build --chown=node:node /app/apps/staff-web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/staff-web/.next/static ./apps/staff-web/.next/static
COPY --from=build --chown=node:node /app/apps/staff-web/public ./apps/staff-web/public

USER node
EXPOSE 3002
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3002/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/staff-web/server.js"]
