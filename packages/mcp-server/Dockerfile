FROM node:22-alpine AS build
WORKDIR /app

COPY .npmrc package.json package-lock.json ./
COPY packages/editor/package.json packages/editor/package.json
COPY packages/mcp-server/package.json packages/mcp-server/package.json
RUN npm ci

COPY tsconfig.base.json ./
COPY packages/editor packages/editor
COPY packages/mcp-server packages/mcp-server
RUN npm run build:mcp

FROM node:22-alpine
WORKDIR /app
COPY --from=build --chown=node:node /app/packages/mcp-server/dist ./dist
USER node
EXPOSE 3005
CMD ["node", "dist/index.cjs", "--transport", "http", "--host", "0.0.0.0"]
