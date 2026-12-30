FROM node:24.22.1-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY index.html ./
COPY client ./client
COPY public ./public
RUN npm run build

FROM node:24.22.1-alpine
WORKDIR /app
RUN mkdir -p /app/data && chown node:node /app/data
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY server ./server
COPY examples ./examples
USER node
EXPOSE 3000
CMD ["node","server/index.js"]
