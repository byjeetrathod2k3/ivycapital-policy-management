FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@12.28.0 --activate
WORKDIR /app

COPY pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/worker ./apps/worker

RUN pnpm install --frozen-lockfile
RUN pnpm --filter @ivy/database prisma:generate
RUN pnpm --filter @ivy/contracts build && pnpm --filter @ivy/utilities build && pnpm --filter @ivy/permissions build && pnpm --filter @ivy/database build && pnpm --filter @ivy/worker build
RUN chown -R node:node /app

USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD pgrep -f "apps/worker/dist/index.js" || exit 1
CMD ["node", "apps/worker/dist/index.js"]
