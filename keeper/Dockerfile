# The bot and the monitor share this image; compose.yaml picks the program.
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY src src
COPY deployments deployments
RUN mkdir state && chown node:node state
USER node
ENV NODE_ENV=production
CMD ["node", "src/liquidator-main.ts"]
