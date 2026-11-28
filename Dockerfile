# syntax=docker/dockerfile:1

# 1) interface web (React + Vite), compilada para dentro do pacote Python
FROM node:24-slim AS web
WORKDIR /build/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY web/ ./
RUN npm run build

# 2) aplicação
FROM python:3.12-slim

# ffmpeg converte o áudio; deno é o runtime JS que o yt-dlp usa no YouTube
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY --from=denoland/deno:bin-2.9.8 /deno /usr/local/bin/deno
COPY --from=ghcr.io/astral-sh/uv:0.11.26 /uv /usr/local/bin/uv

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PROJECT_ENVIRONMENT=/opt/venv \
    PATH=/opt/venv/bin:$PATH

WORKDIR /app
# dependências primeiro (camada reaproveitada enquanto o uv.lock não muda)
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY README.md LICENSE ./
COPY src ./src
COPY --from=web /build/src/trackport/web/static ./src/trackport/web/static
RUN uv sync --frozen --no-dev

RUN useradd --create-home app && mkdir /music /cache && chown app /music /cache
USER app
ENV TRACKPORT_CACHE=/cache
VOLUME ["/music", "/cache"]
# 8765: interface (trackport sem link); 8888: retorno do login do Spotify
EXPOSE 8765 8888
ENTRYPOINT ["trackport", "-o", "/music"]
