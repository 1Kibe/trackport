"""De onde veio a música e de onde veio o áudio, guardado em tags próprias do MP3.

São duas partes, separadas das tags de identidade (`identity.py`), que provam que duas músicas são a
mesma gravação:

* **origem da música**: o serviço (Spotify, Deezer ou YouTube) e o id da faixa nele;
* **áudio**: o que realmente foi baixado: o serviço (YouTube Music ou SoundCloud), o id do áudio nele,
  título, canal, duração, se o canal é o do artista e se foi escolha da pessoa.

O id do áudio diz o serviço: 11 caracteres do YouTube (nunca com barra) ou `artista/faixa` do SoundCloud
(sempre com uma barra). Os dois formatos nunca se confundem, e o serviço gravado junto é conferido com o
id. Arquivos e escolhas de antes, só com o id do YouTube, valem como YouTube Music.

Nada aqui é código de identidade: o áudio nunca entra em `TRACKPORT_VIDEO`. O link que a pessoa colou e
parâmetros como `pt=` e `si=` nunca são guardados: os endereços são montados só com ids validados. As
tags podem ser editadas pela pessoa ou por outros programas, então tudo que é lido delas é conferido de
novo antes de virar endereço ou resposta da API.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

from trackport import soundcloud
from trackport.models import Track

ORIGIN_TAG, ORIGIN_ID_TAG = "TRACKPORT_ORIGIN", "TRACKPORT_ORIGIN_ID"
AUDIO_SERVICE_TAG = "TRACKPORT_AUDIO_SERVICE"
AUDIO_VIDEO_TAG = "TRACKPORT_AUDIO_VIDEO"  # o id do áudio no serviço (o nome é de quando só havia vídeos)
AUDIO_TITLE_TAG = "TRACKPORT_AUDIO_TITLE"
AUDIO_CHANNEL_TAG = "TRACKPORT_AUDIO_CHANNEL"
AUDIO_DURATION_TAG = "TRACKPORT_AUDIO_DURATION"
AUDIO_ARTIST_TAG = "TRACKPORT_AUDIO_ARTIST_CHANNEL"
AUDIO_CHOSEN_TAG = "TRACKPORT_AUDIO_CHOSEN"
AUDIO_TAGS = (
    AUDIO_SERVICE_TAG,
    AUDIO_VIDEO_TAG,
    AUDIO_TITLE_TAG,
    AUDIO_CHANNEL_TAG,
    AUDIO_DURATION_TAG,
    AUDIO_ARTIST_TAG,
    AUDIO_CHOSEN_TAG,
)
ORIGIN_TAGS = (ORIGIN_TAG, ORIGIN_ID_TAG)

MAX_TEXT = 200  # caracteres de um título ou nome de canal guardado
YOUTUBE_MUSIC, SOUNDCLOUD = "youtube_music", soundcloud.SERVICE
AUDIO_SERVICE = YOUTUBE_MUSIC  # o serviço de quando nada diz outro (arquivos e escolhas de antes)
AUDIO_SERVICES = (YOUTUBE_MUSIC, SOUNDCLOUD)

_ID = {
    "spotify": re.compile(r"[A-Za-z0-9]{1,40}"),
    "deezer": re.compile(r"[0-9]{1,20}"),
    "youtube": re.compile(r"[A-Za-z0-9_-]{11}"),
}
_VIDEO = _ID["youtube"]
_CONTROL = re.compile("[\x00-\x1f\x7f-\x9f  ]+")


def valid(service: str, sid: str) -> bool:
    pattern = _ID.get(service)
    return bool(pattern and isinstance(sid, str) and pattern.fullmatch(sid))


def song_url(service: str, sid: str) -> str | None:
    """Endereço da música no serviço, montado só com um id validado (senão, None)."""
    if not valid(service, sid):
        return None
    return {
        "spotify": f"https://open.spotify.com/track/{sid}",
        "deezer": f"https://www.deezer.com/track/{sid}",
        "youtube": f"https://music.youtube.com/watch?v={sid}",
    }[service]


def audio_service(audio_id: object) -> str | None:
    """O serviço de um id de áudio pelo formato dele, ou None se não é de nenhum."""
    if not isinstance(audio_id, str):
        return None
    if _VIDEO.fullmatch(audio_id):
        return YOUTUBE_MUSIC
    return SOUNDCLOUD if soundcloud.valid_path(audio_id) else None


def valid_audio(service: object, audio_id: object) -> bool:
    """O id é válido e é desse serviço (vazio ou ausente vale como YouTube Music)."""
    return (service or AUDIO_SERVICE) in AUDIO_SERVICES and audio_service(audio_id) == (
        service or AUDIO_SERVICE
    )


def audio_url(audio_id: str) -> str | None:
    """Endereço do áudio no serviço dele, montado só com um id validado (senão, None)."""
    service = audio_service(audio_id)
    if service == YOUTUBE_MUSIC:
        return f"https://music.youtube.com/watch?v={audio_id}"
    return soundcloud.page_url(audio_id) if service == SOUNDCLOUD else None


def clean_text(text: object) -> str:
    """Texto de uma tag ou do YouTube: sem caracteres de controle, espaços juntos, até MAX_TEXT."""
    return " ".join(_CONTROL.sub(" ", str(text or "")).split())[:MAX_TEXT].strip()


@dataclass(frozen=True)
class AudioInfo:
    """O áudio que foi baixado. `video_id` é o id do áudio no serviço (o vídeo do YouTube ou `artista/faixa`
    do SoundCloud). `title`, `channel` e `duration` vazios: não foram conhecidos."""

    video_id: str
    title: str = ""
    channel: str = ""
    duration: int = 0
    artist_channel: bool = False  # o canal é o do artista
    chosen: bool = False  # foi escolha da pessoa (não da busca automática)

    @property
    def service(self) -> str | None:
        return audio_service(self.video_id)


def _set(tags, desc: str, value: str) -> None:
    from mutagen.id3 import TXXX

    tags.delall(f"TXXX:{desc}")
    if value:
        tags.add(TXXX(encoding=3, desc=desc, text=value))


def _get(tags, desc: str) -> str:
    frame = tags.get(f"TXXX:{desc}")
    return clean_text(frame.text[0]) if frame is not None and frame.text else ""


def write_origin(tags, t: Track) -> None:
    """Grava a origem da música (ID3 já aberto). Origem desconhecida ou com id inválido: nada fica."""
    ok = valid(t.source, t.source_id)
    _set(tags, ORIGIN_TAG, t.source if ok else "")
    _set(tags, ORIGIN_ID_TAG, t.source_id if ok else "")


def write_audio(tags, audio: AudioInfo | None) -> None:
    """Troca só a parte do áudio. Sem `audio` (ou com id inválido), a parte sai."""
    values = dict.fromkeys(AUDIO_TAGS, "")
    if audio is not None and audio.service is not None:
        values.update(
            {
                AUDIO_SERVICE_TAG: audio.service,
                AUDIO_VIDEO_TAG: audio.video_id,
                AUDIO_TITLE_TAG: clean_text(audio.title),
                AUDIO_CHANNEL_TAG: clean_text(audio.channel),
                AUDIO_DURATION_TAG: str(int(audio.duration)) if audio.duration > 0 else "",
                AUDIO_ARTIST_TAG: "1" if audio.artist_channel else "0",
                AUDIO_CHOSEN_TAG: "1" if audio.chosen else "0",
            }
        )
    for desc, value in values.items():
        _set(tags, desc, value)


def read_origin(tags) -> dict | None:
    """{"service", "id", "url"} da origem gravada, ou None (arquivo antigo, tag editada ou inválida)."""
    service, sid = _get(tags, ORIGIN_TAG), _get(tags, ORIGIN_ID_TAG)
    url = song_url(service, sid)
    return {"service": service, "id": sid, "url": url} if url else None


def read_audio(tags) -> dict | None:
    """O áudio gravado, ou None. O id é conferido com o serviço antes de virar endereço. Sem o serviço
    (arquivo de antes), vale o YouTube Music."""
    video = _get(tags, AUDIO_VIDEO_TAG)
    service = _get(tags, AUDIO_SERVICE_TAG) or AUDIO_SERVICE
    if not valid_audio(service, video):
        return None
    try:
        duration = max(0, int(_get(tags, AUDIO_DURATION_TAG) or 0))
    except ValueError:
        duration = 0
    return {
        "service": service,
        "video_id": video,
        "url": audio_url(video),
        "title": _get(tags, AUDIO_TITLE_TAG),
        "channel": _get(tags, AUDIO_CHANNEL_TAG),
        "duration": duration,
        "artist_channel": _get(tags, AUDIO_ARTIST_TAG) == "1",
        "chosen": _get(tags, AUDIO_CHOSEN_TAG) == "1",
    }


def read(path: Path) -> tuple[dict | None, dict | None]:
    """(origem, áudio) gravados no arquivo; (None, None) sem tags ou ilegíveis."""
    from mutagen.id3 import ID3

    try:
        tags = ID3(path)
    except Exception:  # noqa: BLE001 — sem tags: arquivo antigo
        return None, None
    return read_origin(tags), read_audio(tags)


def audio_summary(path: Path) -> dict | None:
    """O resumo curto do áudio para o item concluído do job (sem caminho do servidor)."""
    audio = read(path)[1]
    if audio is None:
        return None
    keys = ("service", "video_id", "url", "title", "channel", "artist_channel", "chosen")
    return {k: audio[k] for k in keys}
