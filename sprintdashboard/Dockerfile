FROM node:20-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY *.js ./

ENV PORT=3033

EXPOSE 3033

USER node

CMD ["node", "server.js"]
