# -----------------------------------------------------------------------------
# Builder : dépendances complètes (dev incluses), génération Prisma unique et
# compilation TypeScript. node:24-alpine requis par NestJS 12 / Jest 30 ;
# moteur Prisma musl.
# -----------------------------------------------------------------------------
FROM node:24-alpine AS builder
WORKDIR /app

# Puppeteer/Playwright : pas de téléchargement de navigateur pendant le build.
ENV PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci

COPY prisma ./prisma/
RUN npx prisma generate

COPY tsconfig.build.json tsconfig.json nest-cli.json ./
COPY src ./src
RUN npm run build

# -----------------------------------------------------------------------------
# Runtime : dépendances de production uniquement. Les secrets ne sont jamais
# copiés (COPY ciblé, sans .env ; .dockerignore conservé en défense en profondeur).
# -----------------------------------------------------------------------------
FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev

# Schéma et migrations requis par `npx prisma migrate deploy` au démarrage.
COPY prisma ./prisma/

# Client généré (musl) depuis le builder.
COPY --from=builder /app/generated ./generated
COPY --from=builder /app/dist ./dist

# Le CLI prisma est une devDependency : on copie explicitement le CLI et son
# arbre de dépendances depuis le builder sans modifier package.json.
COPY --from=builder /app/node_modules/prisma ./node_modules/prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=builder /app/node_modules/deepmerge-ts ./node_modules/deepmerge-ts
COPY --from=builder /app/node_modules/effect ./node_modules/effect

EXPOSE 3000
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main"]
