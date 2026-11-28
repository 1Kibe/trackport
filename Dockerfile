FROM python:3.12-slim

# ffmpeg converte; deno resolve o desafio JS do YouTube (o yt-dlp exige um runtime JS)
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl unzip \
 && curl -fsSL https://deno.land/install.sh | DENO_INSTALL=/usr/local sh \
 && apt-get purge -y curl unzip && apt-get autoremove -y && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY playlist_dl.py spotify_api.py ./

RUN useradd -m app && mkdir /music /cache && chown app /music /cache
USER app
VOLUME ["/music", "/cache"]
EXPOSE 8888
ENTRYPOINT ["python", "/app/playlist_dl.py", "-o", "/music"]
