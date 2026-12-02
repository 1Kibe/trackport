"""Tags ID3 e capa do MP3."""

from __future__ import annotations

import re
from collections.abc import Iterator
from pathlib import Path

import requests

from trackport import identity, net, origin, ytmusic
from trackport.models import Track
from trackport.sources import spotify

_SP_IMG_300, _SP_IMG_640 = "ab67616d00001e02", "ab67616d0000b273"
_GOOGLE_SIZE = re.compile(r"=w\d+-h\d+")


def cover_candidates(url: str) -> Iterator[str]:
    """URLs a tentar, da maior pra menor. Imagens do Spotify têm o mesmo ID em 300 e 640 px;
    as do YT Music (googleusercontent) aceitam o tamanho na própria URL."""
    if _SP_IMG_300 in url:
        yield url.replace(_SP_IMG_300, _SP_IMG_640)
    elif "googleusercontent.com" in url and _GOOGLE_SIZE.search(url):
        yield _GOOGLE_SIZE.sub("=w1200-h1200", url)
    if url:
        yield url


def fetch_cover(t: Track) -> bytes | None:
    urls: list[str] = []
    if t.video_id:  # origem YouTube: capa quadrada do álbum, se houver
        urls += cover_candidates(ytmusic.cover(t.video_id))
    urls += cover_candidates(t.cover_url or (spotify.cover(t.spotify_id) if t.spotify_id else ""))
    for u in urls:
        try:
            return net.get(u).content
        except requests.RequestException:
            continue
    return None


def tag_mp3(path: Path, t: Track, audio: origin.AudioInfo | None = None) -> None:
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
    img = fetch_cover(t)
    if img:
        mime = "image/png" if img[:4] == b"\x89PNG" else "image/jpeg"
        tags.add(APIC(encoding=3, mime=mime, type=3, desc="Cover", data=img))
    # ID3 v2.3 junta vários valores num texto só; com ", " os artistas aparecem legíveis em
    # qualquer player (com "/", o padrão, nomes como AC/DC ficariam ambíguos)
    tags.save(path, v2_version=3, v23_sep=", ")
