FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
# Ne pas télécharger Chromium pendant le build (puppeteer via html-pdf-node).
ENV PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN npm install
# Copier le schema AVANT prisma generate
COPY prisma ./prisma/
RUN npx prisma generate
COPY . .
# Re-générer après COPY . . pour s'assurer que tout est à jour
RUN npx prisma generate
RUN npm run build
EXPOSE 3000
CMD npx prisma migrate deploy && node dist/main
