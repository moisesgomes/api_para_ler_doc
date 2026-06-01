FROM node:22-bookworm-slim

WORKDIR /app

ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY static ./static
COPY eng.traineddata ./eng.traineddata
COPY por.traineddata ./por.traineddata

EXPOSE 8000

CMD ["npm", "start"]
