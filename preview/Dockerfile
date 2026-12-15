FROM node:20-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.js ./
COPY lib ./lib
COPY public ./public
ENV PORT=8080 \
    CONFIG_DIR=/config \
    SAMPLES_DIR=/samples
EXPOSE 8080
USER node
CMD ["node", "server.js"]
