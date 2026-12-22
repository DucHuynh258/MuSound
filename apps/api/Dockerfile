FROM node:22-slim AS pot-builder

RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

RUN git clone --depth 1 https://github.com/Brainicism/bgutil-ytdlp-pot-provider.git /src/bgutil
WORKDIR /src/bgutil/server
RUN npm ci && npx tsc && npm prune --omit=dev

FROM node:22-slim AS base

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-pip \
    ffmpeg \
    curl \
    ca-certificates \
  && pip3 install --no-cache-dir --break-system-packages bgutil-ytdlp-pot-provider \
  && curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
  && chmod a+rx /usr/local/bin/yt-dlp \
  && rm -rf /var/lib/apt/lists/*

COPY --from=pot-builder /src/bgutil/server/build /opt/bgutil-pot-provider/build
COPY --from=pot-builder /src/bgutil/server/node_modules /opt/bgutil-pot-provider/node_modules
COPY --from=pot-builder /src/bgutil/server/package.json /opt/bgutil-pot-provider/package.json

RUN corepack enable && corepack prepare pnpm@12.26.0 --activate

WORKDIR /app

COPY pnpm-workspace.yaml package.json pnpm-lock.yaml* tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/

RUN pnpm install --filter @musound/api... --frozen-lockfile || pnpm install --filter @musound/api...

COPY packages/shared packages/shared
COPY apps/api apps/api

RUN pnpm --filter @musound/shared build && pnpm --filter @musound/api build

COPY apps/api/scripts/start-container.sh /usr/local/bin/start-container.sh
RUN sed -i 's/\r$//' /usr/local/bin/start-container.sh \
  && chmod +x /usr/local/bin/start-container.sh \
  && mkdir -p /app/.local-storage \
  && chown -R 1000:1000 /app /opt/bgutil-pot-provider

USER 1000

ENV NODE_ENV=production \
    PORT=7860 \
    ENABLE_EMBEDDED_POT_PROVIDER=true \
    HOME=/home/node

EXPOSE 7860

CMD ["/usr/local/bin/start-container.sh"]
