# Associate — production image for Cloud Run (SPA + Express API).
# Electron .exe is NOT included; desktop loads the hosted HTTPS URL.

FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/dist ./dist
COPY --from=build /app/server.mjs ./server.mjs
COPY scripts/start-production.mjs ./scripts/start-production.mjs

# Cloud Run injects PORT; default for local container tests.
EXPOSE 8080
CMD ["npm", "start"]
