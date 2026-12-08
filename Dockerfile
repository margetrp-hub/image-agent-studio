FROM --platform=$BUILDPLATFORM node:22-alpine AS frontend-base

WORKDIR /app

COPY package*.json ./
RUN npm ci --no-audit --no-fund

COPY index.html studio.html login.html admin.html vite.config.js ./
COPY packages ./packages
COPY public ./public
COPY src ./src
COPY scripts/lib ./scripts/lib
ARG VITE_BASE_PATH=/
ARG STUDIO_BASE_PATH=/
ARG VITE_AI_GATEWAY_BASE_URL=
ARG VITE_AI_GATEWAY_MODEL_BASE_URL=
ARG VITE_AI_IMAGE_ROUTE=auto
ARG VITE_AI_RESPONSES_MODEL=gpt-5.5
ARG VITE_AI_RESPONSES_PARTIAL_IMAGES=2
ARG VITE_AI_PROMPT_OPTIMIZER_MODEL=
ARG VITE_AI_GATEWAY_LOGIN_URL=
ARG VITE_SUB2API_BASE_URL=
ARG VITE_SUB2API_GATEWAY_BASE_URL=
ARG VITE_SUB2API_IMAGE_ROUTE=auto
ARG VITE_SUB2API_RESPONSES_MODEL=gpt-5.5
ARG VITE_SUB2API_RESPONSES_PARTIAL_IMAGES=2
ARG VITE_SUB2API_PROMPT_OPTIMIZER_MODEL=
ARG VITE_SUB2API_LOGIN_URL=
ARG VITE_STUDIO_HISTORY_BASE_URL=
ARG VITE_STUDIO_STANDALONE=false
ARG VITE_STUDIO_GATEWAY_PROXY=true
ARG VITE_STUDIO_BACK_URL=/
ARG VITE_STUDIO_LIBRARY_AUTH_REQUIRED=false
ARG VITE_BUILD_ADMIN_HTML=false
ENV VITE_BASE_PATH=$VITE_BASE_PATH
ENV STUDIO_BASE_PATH=$STUDIO_BASE_PATH
ENV VITE_AI_GATEWAY_BASE_URL=$VITE_AI_GATEWAY_BASE_URL
ENV VITE_AI_GATEWAY_MODEL_BASE_URL=$VITE_AI_GATEWAY_MODEL_BASE_URL
ENV VITE_AI_IMAGE_ROUTE=$VITE_AI_IMAGE_ROUTE
ENV VITE_AI_RESPONSES_MODEL=$VITE_AI_RESPONSES_MODEL
ENV VITE_AI_RESPONSES_PARTIAL_IMAGES=$VITE_AI_RESPONSES_PARTIAL_IMAGES
ENV VITE_AI_PROMPT_OPTIMIZER_MODEL=$VITE_AI_PROMPT_OPTIMIZER_MODEL
ENV VITE_AI_GATEWAY_LOGIN_URL=$VITE_AI_GATEWAY_LOGIN_URL
ENV VITE_SUB2API_BASE_URL=$VITE_SUB2API_BASE_URL
ENV VITE_SUB2API_GATEWAY_BASE_URL=$VITE_SUB2API_GATEWAY_BASE_URL
ENV VITE_SUB2API_IMAGE_ROUTE=$VITE_SUB2API_IMAGE_ROUTE
ENV VITE_SUB2API_RESPONSES_MODEL=$VITE_SUB2API_RESPONSES_MODEL
ENV VITE_SUB2API_RESPONSES_PARTIAL_IMAGES=$VITE_SUB2API_RESPONSES_PARTIAL_IMAGES
ENV VITE_SUB2API_PROMPT_OPTIMIZER_MODEL=$VITE_SUB2API_PROMPT_OPTIMIZER_MODEL
ENV VITE_SUB2API_LOGIN_URL=$VITE_SUB2API_LOGIN_URL
ENV VITE_STUDIO_HISTORY_BASE_URL=$VITE_STUDIO_HISTORY_BASE_URL
ENV VITE_STUDIO_STANDALONE=$VITE_STUDIO_STANDALONE
ENV VITE_STUDIO_GATEWAY_PROXY=$VITE_STUDIO_GATEWAY_PROXY
ENV VITE_STUDIO_BACK_URL=$VITE_STUDIO_BACK_URL
ENV VITE_STUDIO_LIBRARY_AUTH_REQUIRED=$VITE_STUDIO_LIBRARY_AUTH_REQUIRED
ENV VITE_BUILD_ADMIN_HTML=$VITE_BUILD_ADMIN_HTML

FROM frontend-base AS builder
RUN npm run build

FROM frontend-base AS allinone-builder

ARG STUDIO_BASE_PATH=/studio/
ARG VITE_BASE_PATH=/studio/
ENV STUDIO_BASE_PATH=$STUDIO_BASE_PATH
ENV VITE_BASE_PATH=$VITE_BASE_PATH
ENV VITE_BUILD_ADMIN_HTML=true
ENV VITE_STUDIO_GATEWAY_PROXY=true
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.27-alpine AS web

COPY deploy/docker-nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 8080

FROM node:22-alpine AS history

RUN apk upgrade --no-cache

WORKDIR /app

COPY deploy/service-runtime/package*.json ./
RUN npm ci --omit=dev

ENV NODE_ENV=production
ENV STUDIO_HISTORY_HOST=0.0.0.0
ENV STUDIO_HISTORY_PORT=8787
ENV STUDIO_DATA_DIR=/data
ENV STUDIO_LIBRARY_DIR=/app/library
ENV STUDIO_LIBRARY_ASSET_DIR=/app/library/image-library

COPY scripts/image-sub2api-studio-history-service.mjs ./scripts/image-sub2api-studio-history-service.mjs
COPY scripts/image-agent-studio-history-service.mjs ./scripts/image-agent-studio-history-service.mjs
COPY scripts/studio-service ./scripts/studio-service
COPY public ./library

RUN mkdir -p /data /app/library/image-library \
  && chown -R node:node /data /app

USER node

VOLUME ["/data"]
EXPOSE 8787

CMD ["node", "scripts/image-agent-studio-history-service.mjs"]

FROM --platform=$BUILDPLATFORM golang:1.26-alpine AS server-go-builder

ARG TARGETOS=linux
ARG TARGETARCH
ENV GOTOOLCHAIN=auto

WORKDIR /src/apps/server-go

COPY apps/server-go/go.mod apps/server-go/go.sum ./
RUN go mod download

COPY apps/server-go ./
ARG STUDIO_VERSION=1.0.47
RUN CGO_ENABLED=0 GOOS=${TARGETOS:-linux} GOARCH=${TARGETARCH:-amd64} go build -trimpath -ldflags="-s -w -X main.version=${STUDIO_VERSION}" -o /out/studio-server ./cmd/studio-server

FROM alpine:3.21 AS server-go

RUN apk upgrade --no-cache && apk add --no-cache ca-certificates \
  && addgroup -S -g 1000 studio \
  && adduser -S -D -H -u 1000 -G studio studio \
  && mkdir -p /data/server-go \
  && chown -R studio:studio /data

COPY --from=server-go-builder /out/studio-server /usr/local/bin/studio-server

ENV STUDIO_RUNTIME_MODE=legacy-httpapi
ENV STUDIO_GO_HOST=0.0.0.0
ENV STUDIO_GO_PORT=8788
ENV STUDIO_DATA_DIR=/data/server-go

USER studio

VOLUME ["/data"]
EXPOSE 8788

HEALTHCHECK --interval=30s --timeout=5s --retries=5 CMD ["/usr/local/bin/studio-server", "-healthcheck", "-healthcheck-url", "http://127.0.0.1:8788/studio-api/health"]

CMD ["/usr/local/bin/studio-server"]

FROM alpine:3.21 AS studio-go-allinone

ARG STUDIO_BASE_PATH=/studio/

RUN apk upgrade --no-cache && apk add --no-cache ca-certificates \
  && addgroup -S -g 1000 studio \
  && adduser -S -D -H -u 1000 -G studio studio \
  && mkdir -p /data /app/www /app/library/image-library \
  && chown -R studio:studio /data /app

COPY --from=server-go-builder /out/studio-server /usr/local/bin/studio-server
COPY --from=allinone-builder /app/dist /app/www
COPY public /app/library

ENV STUDIO_RUNTIME_MODE=production
ENV STUDIO_AUTH_MODE=local
ENV STUDIO_GATEWAY_TYPE=sub2api
ENV STUDIO_GATEWAY_AUTH=api-key
ENV STUDIO_BASE_PATH=$STUDIO_BASE_PATH
ENV STUDIO_STATIC_DIR=/app/www
ENV STUDIO_HISTORY_HOST=0.0.0.0
ENV STUDIO_HISTORY_PORT=8080
ENV STUDIO_DATA_DIR=/data
ENV STUDIO_LIBRARY_DIR=/app/library
ENV STUDIO_LIBRARY_ASSET_DIR=/app/library/image-library
ENV STUDIO_ALLOWED_ORIGINS=http://localhost:8080,http://127.0.0.1:8080

USER studio

VOLUME ["/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --retries=5 CMD ["/usr/local/bin/studio-server", "-healthcheck", "-healthcheck-url", "http://127.0.0.1:8080/studio-api/health"]

CMD ["/usr/local/bin/studio-server"]
