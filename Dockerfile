FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json ./
# Copy every root .js file so new server modules are not omitted from the image.
COPY *.js index.html ./
COPY assets ./assets
COPY content ./content
RUN mkdir -p /app/.cache && chown -R node:node /app
# Entrypoint starts as root only long enough to prepare NEWS_DATA_DIR, then drops to node.
EXPOSE 3000
ENTRYPOINT ["node", "docker-entrypoint.js"]
CMD ["node", "server.js"]
