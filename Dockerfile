# Stage 1: Builder
FROM node:22-alpine AS builder

WORKDIR /app

# Prisma Client cần DATABASE_URL để generate
ARG DATABASE_URL="postgresql://postgres:postgres@localhost:5432/flashsale?schema=public"
ENV DATABASE_URL=$DATABASE_URL

COPY package*.json ./
RUN npm install --include=dev

COPY prisma.config.ts ./
COPY prisma ./prisma
RUN npx prisma generate

COPY . .
RUN npm run build

# Stage 2: Production runtime
FROM node:22-alpine AS production

WORKDIR /app

# Copy package files để cài production dependencies
COPY package*.json ./
RUN npm install --omit=dev --ignore-scripts && npm cache clean --force

# Copy prisma config
COPY --from=builder /app/prisma.config.ts ./

# Copy built artifacts từ stage 1
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/prisma ./prisma

# Tạo non-root user và gán ownership trong cùng một layer
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nestjs -u 1001 -G nodejs && \
    chown -R nestjs:nodejs /app

# Copy entrypoint script
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

USER nestjs

EXPOSE 3000

ENV NODE_ENV=production
ENV PORT=3000

ENTRYPOINT ["/entrypoint.sh"]
