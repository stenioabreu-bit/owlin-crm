# Imagem usada pela hospedagem (Railway). Para rodar no computador, use o atalho "Iniciar CRM".
FROM node:24-slim

ENV NODE_ENV=production
WORKDIR /app

# Dependências primeiro (camada reaproveitada enquanto o package-lock.json não muda)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY . .

# Os dados ficam no volume montado em /data (banco, anexos, chaves); nada de dados na imagem.
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
