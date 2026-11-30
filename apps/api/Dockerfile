# STEWRA API image. Build from the REPO ROOT:
#   docker build -f apps/api/Dockerfile -t stewra-api .
# Only the files the API needs are copied (no host node_modules).
FROM node:20-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@10.12.1 --activate
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json packages/shared/
COPY packages/shared/src packages/shared/src
COPY apps/web/package.json apps/web/
COPY apps/api/package.json apps/api/tsconfig.json apps/api/tsup.config.ts apps/api/vitest.config.ts apps/api/
COPY apps/api/prisma apps/api/prisma
COPY apps/api/src apps/api/src

RUN pnpm install --frozen-lockfile --filter "@stewra/api..." && pnpm --filter @stewra/api build

ENV NODE_ENV=production
ENV PORT=4000
EXPOSE 4000
CMD ["sh", "-c", "pnpm --filter @stewra/api db:migrate && pnpm --filter @stewra/api start"]
