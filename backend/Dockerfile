FROM node:20-alpine
WORKDIR /app
COPY package.json server.js ./
RUN mkdir -p /data/cache && chown -R node:node /app /data
USER node
ENV PORT=8092 CACHE_DIR=/data/cache
EXPOSE 8092
CMD ["node", "server.js"]
