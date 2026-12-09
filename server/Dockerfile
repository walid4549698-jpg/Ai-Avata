FROM node:20-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY src ./src
ENV DATA_DIR=/app/data
ENV PUBLIC_DIR=/app/public
EXPOSE 8080
CMD ["node", "src/index.js"]
