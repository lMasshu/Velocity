# Image commune aux services Node (apps/api, apps/ws, apps/workers).
# Contrat pour les devs : package.json + package-lock.json, script "build" qui produit dist/,
# point d'entrée dist/index.js, écoute sur 0.0.0.0.
# Construite depuis la racine du repo : docker build -f infrastructure/deploy/node-app.Dockerfile --build-arg APP_DIR=apps/api .
FROM node:22-bookworm-slim AS build
ARG APP_DIR
WORKDIR /app
COPY ${APP_DIR}/package*.json ./
RUN npm ci
COPY ${APP_DIR}/ ./
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
# Fichiers appartenant à root : le process (utilisateur node) ne peut pas modifier son propre code.
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
CMD ["node", "dist/index.js"]
