FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/webflow-odoo-sync/package.json packages/webflow-odoo-sync/package.json
RUN pnpm install --filter @studely/webflow-odoo-sync --frozen-lockfile --ignore-scripts
COPY packages/webflow-odoo-sync ./packages/webflow-odoo-sync
RUN pnpm --filter @studely/webflow-odoo-sync exec esbuild src/cli.ts \
    --bundle --platform=node --target=node22 --format=esm \
    --outfile=dist/cli.js

FROM node:22-alpine
ENV NODE_ENV=production \
    LOCK_PATH=/tmp/webflow-odoo-sync.lock
WORKDIR /app
COPY --from=build /app/packages/webflow-odoo-sync/dist/cli.js ./cli.js
USER node
CMD ["node", "cli.js", "--watch"]
