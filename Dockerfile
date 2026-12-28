# syntax=docker/dockerfile:1
# Three images from one file: `app` (web, worker, migrations and server commands), `backup`, and `build` to make them.
# They are built by GitHub (.github/workflows/ci.yml), never on the server.

FROM node:26-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json .npmrc ./
RUN npm ci # npm 11, which comes with Node 26: see docs/tech-stack.md
COPY . .
# The same key in every release, so that a form left open during an update can still be saved
RUN --mount=type=secret,id=server_actions_key,env=NEXT_SERVER_ACTIONS_ENCRYPTION_KEY \
    npm run build && npm run build:commands

FROM postgres:18.7 AS backup
RUN apt-get update && apt-get install --yes --no-install-recommends restic curl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY deploy/backup.sh deploy/restore.sh /usr/local/bin/
USER postgres
WORKDIR /tmp
ENTRYPOINT []
CMD ["backup.sh"]

FROM node:26-slim AS app
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/dist ./
COPY --from=build /app/drizzle ./drizzle
# What the server needs beside the images; setup.sh and update.sh copy it out
COPY compose.yaml Caddyfile deploy/setup.sh deploy/update.sh deploy/server.env.example ./server/
COPY db ./server/db
RUN mkdir -p .next/cache && chown node:node .next/cache
USER node
EXPOSE 3000
CMD ["node", "server.js"]
