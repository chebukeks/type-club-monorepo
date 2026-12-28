FROM node:22-alpine AS web
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages/editor/package.json packages/editor/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/desktop/package.json apps/desktop/package.json
RUN npm ci -w apps/web -w packages/editor --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages/editor packages/editor
COPY apps/web apps/web
RUN sed -i '/fonts.gstatic.com/d; /<link$/,/rel="stylesheet"/d' apps/web/index.html \
    && npm run build:web

FROM nginx:alpine
COPY selfhost/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=web /src/apps/web/dist /usr/share/nginx/html
