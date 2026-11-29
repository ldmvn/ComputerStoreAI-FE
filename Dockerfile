# Frontend DUCMANH PC (Next.js 14)
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# Cùng phiên bản npm với máy tạo package-lock.json, để "npm ci" đọc file khóa giống nhau.
RUN npm install -g npm@11.6.2 && npm ci

COPY . .
# Next.js ghi cố định các biến này vào bản build.
ARG NEXT_PUBLIC_API_URL=/api
ARG NEXT_PUBLIC_SITE_URL=https://ducmanh.store
ARG NEXT_PUBLIC_MEDIA_URL=https://media.ducmanh.store
# Địa chỉ backend bên trong mạng Docker (dùng cho rewrites và render phía máy chủ).
ARG BACKEND_INTERNAL_URL=http://backend:5000
ENV NEXT_TELEMETRY_DISABLED=1 \
    NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL \
    NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    NEXT_PUBLIC_MEDIA_URL=$NEXT_PUBLIC_MEDIA_URL \
    BACKEND_INTERNAL_URL=$BACKEND_INTERNAL_URL
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 BACKEND_INTERNAL_URL=http://backend:5000
COPY --from=build /app/package.json ./
COPY --from=build /app/next.config.js ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/public ./public
COPY --from=build --chown=node:node /app/.next ./.next
USER node
EXPOSE 3000
CMD ["node_modules/.bin/next", "start", "-p", "3000"]
