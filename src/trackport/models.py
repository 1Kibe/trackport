"""Modelo de dados: uma faixa e uma coleção de faixas (playlist, álbum ou faixa avulsa)."""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class Track:
    title: str
    artists: list[str]
    album: str = ""
    duration: int = 0  # segundos
    cover_url: str = ""
    track_no: int | None = None
    isrc: str = ""
    video_id: str = ""  # preenchido quando a origem já é o YouTube
    # só diz ao matcher qual áudio baixar (escolha da pessoa): o vídeo do YouTube ou `artista/faixa` do
    # SoundCloud (o formato diz o serviço, ver origin.audio_service); nunca é código de identidade da gravação
    audio_id: str = ""
    # de onde a música veio ("spotify", "deezer" ou "youtube") e o id dela lá: só para mostrar e gravar
    # a origem; não são códigos de identidade da gravação
    source: str = ""
    source_id: str = ""
    spotify_id: str = ""  # a embed de playlist não traz capa: buscada por faixa no download

    @property
    def artist(self) -> str:
        return ", ".join(self.artists)


@dataclass
class Collection:
    name: str
    tracks: list[Track] = field(default_factory=list)
    # a lista pode estar cortada (a página pública do Spotify traz no máximo 100 faixas): faixas
    # da pasta que não aparecem nela não podem ser dadas como removidas
    truncated: bool = False
    # quando a lista veio da página pública e chegou ao limite dela: o tamanho do limite (100); senão 0
    page_limit: int = 0
    # o link é de uma música só (nunca uma playlist ou um álbum de uma faixa): a pessoa escolhe onde guardar
    single: bool = False
