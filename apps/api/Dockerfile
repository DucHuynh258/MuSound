FROM node:22-slim AS base

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    ffmpeg \
    curl \
    ca-certificates \
  && curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
  && chmod a+rx /usr/local/bin/yt-dlp \
  && rm -rf /var/lib/apt/lists/*

RUN corepack enable && corepack prepare pnpm@12.26.0 --activate

WORKDIR /app

COPY pnpm-workspace.yaml package.json pnpm-lock.yaml* tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/

RUN pnpm install --filter @musound/api... --frozen-lockfile || pnpm install --filter @musound/api...

COPY packages/shared packages/shared
COPY apps/api apps/api

RUN pnpm --filter @musound/shared build && pnpm --filter @musound/api build

ENV NODE_ENV=production
EXPOSE 4000

CMD ["pnpm", "--filter", "@musound/api", "start"]
