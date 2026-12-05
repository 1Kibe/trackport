"""Tags ID3 e capa do MP3."""

from __future__ import annotations

import re
from collections.abc import Iterator
from pathlib import Path
from urllib.parse import urlsplit

import requests

from trackport import identity, net, origin, ytmusic
from trackport.models import Track
from trackport.sources import spotify

_SP_IMG_300, _SP_IMG_640 = "ab67616d00001e02", "ab67616d0000b273"
_GOOGLE_SIZE = re.compile(r"=w\d+-h\d+")
# capas de faixa do SoundCloud: https://i1.sndcdn.com/artworks-<id>-<tamanho>.jpg (ou .png); a foto do perfil
# (avatars-), que o yt-dlp dá quando a faixa não tem capa, fica de fora
_SC_IMG_HOST = re.compile(r"i\d?\.sndcdn\.com")
_SC_ARTWORK = re.compile(r"/artworks-([A-Za-z0-9_-]+)-[a-z0-9]+\.(?:jpg|png)")
ART_MAX_BYTES = 2_000_000
ART_DEADLINE = 30


def cover_candidates(url: str) -> Iterator[str]:
    """URLs a tentar, da maior pra menor. Imagens do Spotify têm o mesmo ID em 300 e 640 px;
    as do YT Music (googleusercontent) aceitam o tamanho na própria URL."""
    if _SP_IMG_300 in url:
        yield url.replace(_SP_IMG_300, _SP_IMG_640)
    elif "googleusercontent.com" in url and _GOOGLE_SIZE.search(url):
        yield _GOOGLE_SIZE.sub("=w1200-h1200", url)
    if url:
        yield url


def soundcloud_artwork(url: str) -> list[str]:
    """As URLs da capa de uma faixa do SoundCloud, a partir da imagem que o yt-dlp informou: a de 500 px e
    depois a dada. Só https no sndcdn.com, sem usuário, porta nem consulta, e só capa de faixa (`artworks-`):
    qualquer outra coisa devolve lista vazia."""
    try:
        parts = urlsplit(url)
        port = parts.port
    except (TypeError, ValueError):
        return []
    host = (parts.hostname or "").lower()
    if (
        parts.scheme != "https"
        or parts.username
        or parts.password
        or port not in (None, 443)
        or parts.query
        or parts.fragment
        or not _SC_IMG_HOST.fullmatch(host)
    ):
        return []
    art = _SC_ARTWORK.fullmatch(parts.path)
    if not art:
        return []
    return list(
        dict.fromkeys([f"https://{host}/artworks-{art.group(1)}-t500x500.jpg", f"https://{host}{parts.path}"])
    )


def _image(data: bytes) -> bool:
    return data[:3] == b"\xff\xd8\xff" or data[:8] == b"\x89PNG\r\n\x1a\n"


def _audio_cover(audio_id: str, thumb: str, tried: str) -> bytes | None:
    """A capa do próprio áudio baixado: a quadrada do álbum no YouTube Music (se o vídeo não é o da origem,
    `tried`, que já foi olhado) ou a da faixa no SoundCloud (`thumb`)."""
    service = origin.audio_service(audio_id)
    if service == origin.SOUNDCLOUD:
        for u in soundcloud_artwork(thumb):
            host = urlsplit(u).hostname or ""
            try:
                data = net.get(u, hosts={host}, max_bytes=ART_MAX_BYTES, deadline=ART_DEADLINE).content
            except (requests.RequestException, ValueError):
                continue
            if _image(data):
                return data
        return None
    if service == origin.YOUTUBE_MUSIC and audio_id != tried:
        for u in cover_candidates(ytmusic.cover(audio_id)):
            try:
                return net.get(u).content
            except requests.RequestException:
                continue
    return None


def fetch_cover(t: Track, audio: origin.AudioInfo | None = None, thumb: str = "") -> bytes | None:
    """A capa da música: a quadrada do álbum no YouTube Music (origem YouTube), a da origem (`cover_url`) ou a
    do Spotify. Sem nenhuma delas, a do áudio baixado (`audio`), com `thumb`, a imagem que o yt-dlp informou:
    assim a música que só tem título e artista (como num aviso de não encontrada antigo) também ganha capa."""
    urls: list[str] = []
    if t.video_id:  # origem YouTube: capa quadrada do álbum, se houver
        urls += cover_candidates(ytmusic.cover(t.video_id))
    urls += cover_candidates(t.cover_url or (spotify.cover(t.spotify_id) if t.spotify_id else ""))
    for u in urls:
        try:
            return net.get(u).content
        except requests.RequestException:
            continue
    if audio is None:
        return None
    return _audio_cover(audio.video_id, thumb, t.video_id)


def tag_mp3(path: Path, t: Track, audio: origin.AudioInfo | None = None, thumb: str = "") -> None:
    from mutagen.id3 import APIC, ID3, TALB, TIT2, TPE1, TRCK, TSRC, ID3NoHeaderError

    try:
        tags = ID3(path)
    except ID3NoHeaderError:
        tags = ID3()
    tags.delall("APIC")
    tags.add(TIT2(encoding=3, text=t.title))
    tags.add(TPE1(encoding=3, text=t.artists))
    if t.album:
        tags.add(TALB(encoding=3, text=t.album))
    if t.track_no:
        tags.add(TRCK(encoding=3, text=str(t.track_no)))
    if t.isrc:
        tags.add(TSRC(encoding=3, text=t.isrc))
    identity.write_identity(tags, t)  # códigos da origem e duração: para saber de que gravação é
    origin.write_origin(tags, t)  # de onde veio a música e o áudio: só para mostrar, não provam nada
    origin.write_audio(tags, audio)
    img = fetch_cover(t, audio, thumb)
    if img:
        mime = "image/png" if img[:4] == b"\x89PNG" else "image/jpeg"
        tags.add(APIC(encoding=3, mime=mime, type=3, desc="Cover", data=img))
    # ID3 v2.3 junta vários valores num texto só; com ", " os artistas aparecem legíveis em
    # qualquer player (com "/", o padrão, nomes como AC/DC ficariam ambíguos)
    tags.save(path, v2_version=3, v23_sep=", ")
