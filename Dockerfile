# syntax=docker/dockerfile:1
#
# Multi-stage image for the storefront + admin (Next.js standalone output).
#
#   deps       npm ci (all dependencies; runs `prisma generate`)
#   builder    next build with NEXT_OUTPUT=standalone
#   prisma-cli the Prisma CLI alone, for `prisma migrate deploy` in the runner
#   tools      full sources + dependencies: one-off seed / verify jobs (docker compose service "seed")
#   runner     slim production image, non-root, migrations on start (default target)
#
# The build does not need a database: DEFER_PRERENDER=1 makes the ISR pages render on their
# first request instead of at build time (src/lib/build-phase.ts). NEXT_PUBLIC_* values are
# inlined by `next build`, so they are build arguments; everything else is read at runtime.

ARG NODE_VERSION=24

# Debian (glibc) slim: Prisma's debian-openssl-3.0.x engines and sharp's prebuilt libvips work as is.
# The slim image has no libssl / CA certificates, which Prisma's engines need.
FROM node:${NODE_VERSION}-bookworm-slim AS base
# Optional Debian mirror host when deb.debian.org is slow from the build machine,
# e.g. --build-arg DEBIAN_MIRROR=cdn-aws.deb.debian.org
ARG DEBIAN_MIRROR=
RUN if [ -n "$DEBIAN_MIRROR" ]; then sed -i "s#deb.debian.org#${DEBIAN_MIRROR}#g" /etc/apt/sources.list.d/debian.sources; fi \
 && apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 \
    CHECKPOINT_DISABLE=1 \
    PRISMA_HIDE_UPDATE_MESSAGE=1

# ---------------------------------------------------------------------------
FROM base AS deps
COPY package.json package-lock.json ./
# postinstall runs `prisma generate`, which needs the schema.
COPY prisma/schema.prisma prisma/schema.prisma
RUN --mount=type=cache,target=/root/.npm \
    npm ci --no-audit --no-fund

# ---------------------------------------------------------------------------
FROM deps AS builder
ARG NEXT_PUBLIC_SITE_URL=http://localhost:3000
ARG NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=
# DATABASE_URL is unreachable on purpose: a query during the build fails fast instead of
# reading whatever database the build machine can see.
ENV NODE_ENV=production \
    NEXT_OUTPUT=standalone \
    DEFER_PRERENDER=1 \
    NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL} \
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=${NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY} \
    DATABASE_URL=mysql://build:build@127.0.0.1:9/build
COPY . .
RUN --mount=type=cache,target=/app/.next/cache \
    npm run build
# Schema + migrations for `prisma migrate deploy` (the migrations folder may not exist yet).
RUN mkdir -p /out/prisma \
 && cp prisma/schema.prisma /out/prisma/ \
 && if [ -d prisma/migrations ]; then cp -R prisma/migrations /out/prisma/; fi

# ---------------------------------------------------------------------------
FROM base AS prisma-cli
WORKDIR /opt/prisma-cli
COPY package-lock.json /tmp/package-lock.json
# Same Prisma version as the lockfile, without the rest of the dev dependencies.
RUN --mount=type=cache,target=/root/.npm \
    version="$(node -p "require('/tmp/package-lock.json').packages['node_modules/prisma'].version")" \
 && npm init -y > /dev/null \
 && npm install --no-audit --no-fund --omit=dev "prisma@${version}" \
 && rm /tmp/package-lock.json

# ---------------------------------------------------------------------------
FROM deps AS tools
COPY . .
RUN mkdir -p public/uploads && chown node:node public/uploads
ENV PATH=/app/node_modules/.bin:$PATH \
    HOME=/tmp \
    npm_config_cache=/tmp/.npm \
    npm_config_update_notifier=false
USER node
CMD ["node", "docker/seed-if-empty.mjs"]

# ---------------------------------------------------------------------------
FROM base AS runner
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    PATH=/opt/prisma-cli/node_modules/.bin:$PATH
COPY --from=prisma-cli /opt/prisma-cli /opt/prisma-cli
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /out/prisma ./prisma
COPY docker/entrypoint.sh /usr/local/bin/docker-entrypoint.sh
# Strip CR in case the script was checked out with Windows line endings.
RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh \
 && chmod 755 /usr/local/bin/docker-entrypoint.sh \
 && mkdir -p public/uploads data \
 && chown node:node public/uploads data
USER node
EXPOSE 3000
VOLUME ["/app/public/uploads", "/app/data"]
# Liveness: the Node server and Auth.js answer (no page render, so no ISR entry is created).
HEALTHCHECK --interval=30s --timeout=10s --start-period=120s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/auth/session').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "server.js"]
