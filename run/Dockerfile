FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY tsconfig.json vitest.config.ts ./
RUN npm ci
COPY api/ ./api/
COPY tests/ ./tests/
RUN npx tsc
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY api/migrations ./api/migrations
USER node
EXPOSE 8080
CMD ["node", "dist/server.js"]
