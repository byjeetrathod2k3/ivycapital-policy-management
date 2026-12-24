FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@12.28.0 --activate
WORKDIR /app

COPY pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/api ./apps/api

RUN pnpm install --frozen-lockfile
RUN pnpm --filter @ivy/database prisma:generate
RUN pnpm --filter @ivy/contracts build && pnpm --filter @ivy/utilities build && pnpm --filter @ivy/validation build && pnpm --filter @ivy/permissions build && pnpm --filter @ivy/database build && pnpm --filter @ivy/api build
RUN chown -R node:node /app

USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD node -e "fetch('http://127.0.0.1:4000/api/v1/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "apps/api/dist/main.js"]
