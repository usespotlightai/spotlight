ARG NODE_VERSION=24-alpine
ARG NPM_VERSION=11.19.1

FROM node:${NODE_VERSION} AS deps
ARG NPM_VERSION
RUN npm install -g npm@${NPM_VERSION}
WORKDIR /app
COPY control-plane/package.json control-plane/package-lock.json ./
RUN npm ci && sha256sum package-lock.json | cut -d' ' -f1 > node_modules/.spotlight-lockfile.sha256

FROM node:${NODE_VERSION} AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY control-plane/ ./
RUN npm run build

FROM node:${NODE_VERSION} AS development
ENV NODE_ENV=development
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY control-plane/ ./
COPY data-plane/install.sh /opt/spotlight/installer/install.sh
EXPOSE 3000 9229
COPY .docker/node-dev/sync-node-modules.sh /usr/local/bin/sync-node-modules
ENTRYPOINT ["sync-node-modules"]
CMD ["npm", "run", "start:dev"]

FROM node:${NODE_VERSION} AS migrate
ENV NODE_ENV=development
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY control-plane/ ./
CMD ["npm", "run", "db:migrate"]

# ENTRYPOINT clears the CMD inherited from migrate, so the CMD is set again.
FROM migrate AS migrate-development
COPY .docker/node-dev/sync-node-modules.sh /usr/local/bin/sync-node-modules
ENTRYPOINT ["sync-node-modules"]
CMD ["npm", "run", "db:migrate"]

FROM node:${NODE_VERSION} AS prod-deps
ARG NPM_VERSION
RUN npm install -g npm@${NPM_VERSION}
WORKDIR /app
COPY control-plane/package.json control-plane/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

FROM node:${NODE_VERSION} AS runtime
ARG SPOTLIGHT_VERSION
ENV NODE_ENV=production \
    SPOTLIGHT_RELEASE=${SPOTLIGHT_VERSION}
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY control-plane/package.json ./
COPY data-plane/install.sh /opt/spotlight/installer/install.sh
USER node
EXPOSE 3000
# On Node 24, V8 can end the whole process when a thread that ran WebAssembly ends, so it keeps that code instead
# (https://github.com/nodejs/node/issues/66366). Remove the flag here, in package.json and in vitest.config.ts once
# NODE_VERSION has the fix: Node 26, or a Node 24 release that names the issue.
CMD ["node", "--no-wasm-code-gc", "dist/main"]
