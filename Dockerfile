# The sink's image. better-sqlite3 is a native module, so it is built here, inside the image, for
# the image's own Node and CPU; node_modules is never copied in from a Mac (BRIEF.md §7a).

FROM node:24-bookworm-slim AS build
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:24-bookworm-slim
# sqlite3 is for looking at the database by hand: SQL is a perfectly good query surface.
RUN apt-get update \
 && apt-get install -y --no-install-recommends sqlite3 \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
# The landscape page (web/landscape/): its model is shared with src/landscape.js, so the receiver needs it.
COPY web ./web
COPY vendor ./vendor
COPY test ./test
# The custody test's pinned allocation list (custody.js checks its sha256 before reading a slot). A
# public copy of the sink has none and runs with custody off, so the name is a pattern, which may
# match nothing. bin/deploy puts it there, and stops if it should and can't.
COPY privat[e]/custody-allocation.json ./private/
ENV NODE_ENV=production SINK_DATA=/data SINK_TZ=Australia/Brisbane
ENTRYPOINT ["node", "/app/src/cli.js"]
CMD ["import-inbox"]
