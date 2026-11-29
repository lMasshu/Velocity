# Nginx = point d'entrée unique : sert le front web (build Vite) et fait reverse proxy vers l'API / le WebSocket.
# Construit depuis la racine du repo (voir compose.yml).
FROM node:22-bookworm-slim AS front
WORKDIR /app
# Cypress n'est utile qu'aux tests e2e : inutile de télécharger son binaire (~500 Mo).
ENV CYPRESS_INSTALL_BINARY=0
COPY mobile-ionic/package*.json mobile-ionic/.npmrc ./
RUN npm ci
COPY mobile-ionic/ ./
# Variables lues par Vite au build (elles finissent dans le JS public : aucun secret ici).
ARG VITE_API_BASE_URL
ARG VITE_MAPBOX_TOKEN
ARG VITE_AUTH0_DOMAIN
ARG VITE_AUTH0_CLIENT_ID
ARG VITE_AUTH0_AUDIENCE
RUN npm run build

FROM nginx:1.28-alpine
COPY infrastructure/deploy/vm1/nginx/nginx.conf /etc/nginx/nginx.conf
COPY --from=front /app/dist /usr/share/nginx/html
