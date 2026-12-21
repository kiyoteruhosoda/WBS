FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
WORKDIR /web
COPY package.json ./
RUN npm install
COPY . .
RUN npm run build
FROM nginx:1.31-alpine@sha256:25a0ee122bb000ec1286aa01f6dd34c8e01fb1a2c730e723398c513093cdc2c8
COPY --from=build /web/dist /usr/share/nginx/html
# Expanded by envsubst at startup (mechanism of the official nginx image).
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
# Defaults. Behavior is the same as before, so setting them in compose is optional.
# Where service names collide, pass a unique name in WBS_API_HOST.
ENV WBS_API_HOST=api \
    WBS_API_PORT=8000 \
    WBS_RESOLVER=127.0.0.11
