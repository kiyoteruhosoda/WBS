FROM node:26-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e AS build
WORKDIR /web
COPY package.json ./
RUN npm install
COPY . .
RUN npm run build
FROM nginx:1.31-alpine@sha256:7fc0fb4af7bf006aeb31aea88069976060f8f0a0a86b667126742cc17f4e31ae
COPY --from=build /web/dist /usr/share/nginx/html
# Expanded by envsubst at startup (mechanism of the official nginx image).
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
# Defaults. Behavior is the same as before, so setting them in compose is optional.
# Where service names collide, pass a unique name in WBS_API_HOST.
ENV WBS_API_HOST=api \
    WBS_API_PORT=8000 \
    WBS_RESOLVER=127.0.0.11
