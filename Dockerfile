FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends git openssh-client ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build
ENV PORT=7860 GOMINI_DATA=/tmp/gomini
EXPOSE 7860
CMD ["node", "cloud/start.mjs"]
