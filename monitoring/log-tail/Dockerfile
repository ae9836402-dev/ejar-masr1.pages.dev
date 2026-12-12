# Debian-based on purpose: wrangler pulls native helpers that are built for glibc, which the Alpine image does not have.
FROM node:22-bookworm-slim

ARG WRANGLER_VERSION=4.20.0
ENV NODE_ENV=production \
    WRANGLER_SEND_METRICS=false

# /logs is created here and handed to the unprivileged `node` user, so the named volume mounted on it is writable without running as root.
RUN npm install --global --no-fund --no-audit "wrangler@${WRANGLER_VERSION}" \
 && npm cache clean --force \
 && mkdir -p /logs /app \
 && chown node:node /logs

COPY normalize.mjs tail.sh /app/
RUN chmod 0555 /app/tail.sh && chmod 0444 /app/normalize.mjs

USER node
WORKDIR /app
ENTRYPOINT ["/app/tail.sh"]
