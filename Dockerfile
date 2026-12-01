# Imagen única para api y web en el ambiente de desarrollo/pruebas (pnpm workspace completo).
FROM node:22-slim
ENV CI=true
WORKDIR /app
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
EXPOSE 3000 5173
