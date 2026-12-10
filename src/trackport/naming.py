"""Nomes dos MP3: o nome base ("Artista - Título"), os nomes alternativos para gravações diferentes
com o mesmo nome e a escolha olhando o que já está no disco.

O que a pessoa já tem nunca muda de nome: `base_name` dá o mesmo texto de sempre, e só o que passava
de 120 caracteres (cortado, podendo juntar faixas diferentes) ganha um código no fim."""

from __future__ import annotations

import contextlib
import hashlib
import os
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

from trackport import codeindex, identity
from trackport.models import Track
from trackport.utils import clean_name, safe_name

LIMIT = 120


def name_key(name: str) -> str:
    """Chave de um nome de arquivo: sistemas de arquivos do Windows e do macOS não diferenciam
    maiúsculas, e o macOS pode devolver o nome decomposto (NFD)."""
    return unicodedata.normalize("NFC", name).casefold()


def _code(text: str) -> str:
    return hashlib.sha1(name_key(text).encode("utf-8")).hexdigest()[:8]


def _fit(text: str, suffix: str = "") -> str:
    """`text + suffix` num nome válido de até 120 caracteres. Se não couber, corta o texto e termina
    com um código curto calculado do texto inteiro, para que cortes iguais de faixas diferentes não
    virem o mesmo nome."""
    text = clean_name(text)
    if len(text) + len(suffix) <= LIMIT:
        return safe_name(text + suffix)
    tail = f"{suffix} [{_code(text + suffix)}]"
    return safe_name(text[: LIMIT - len(tail)].rstrip(" .") + tail)


def _text(t: Track) -> str:
    return f"{t.artist} - {t.title}"


def base_name(t: Track) -> str:
    """Nome do MP3 de uma faixa, sem extensão."""
    return _fit(_text(t))


def legacy_name(t: Track) -> str:
    """O nome que versões anteriores davam: o texto cortado em 120 caracteres, sem código."""
    return safe_name(_text(t))


def _alternatives(t: Track) -> list[str]:
    """Nomes para quando o base já é de outra gravação: com a duração e, por fim, com um código."""
    names, seconds = [], int(t.duration)
    if seconds > 0:
        names.append(_fit(_text(t), f" ({seconds // 60}m{seconds % 60:02d}s)"))
    ident = "|".join((t.spotify_id, t.isrc, t.video_id, str(seconds), _text(t)))
    names.append(_fit(_text(t), f" [{_code(ident)}]"))
    return names


@dataclass
class _Options:
    names: list[str]  # do preferido ao último recurso
    legacy: str | None  # nome antigo (cortado), só vale se já existir e for a mesma gravação

    def pool(self, existing: bool) -> list[str]:
        return [*self.names, self.legacy] if existing and self.legacy else self.names


def _options(t: Track) -> _Options:
    base = base_name(t)
    legacy = legacy_name(t)
    return _Options([base, *_alternatives(t)], legacy if name_key(legacy) != name_key(base) else None)


def _names_on_disk(folder: Path) -> dict[str, str]:
    """Os MP3 da pasta: chave do nome -> nome do arquivo no disco (o primeiro, em ordem, se houver dois)."""
    found: dict[str, str] = {}
    with contextlib.suppress(OSError), os.scandir(folder) as entries:
        for name in sorted(e.name for e in entries if e.name.endswith(".mp3")):
            found.setdefault(name_key(name[: -len(".mp3")]), name)
    return found


class _Planner:
    def __init__(self, tracks: Sequence[Track], folders: Sequence[Path]) -> None:
        self.tracks, self.folders = tracks, folders
        self.options = [_options(t) for t in tracks]
        self.chosen: list[str | None] = [None] * len(tracks)
        self.owner: dict[str, int] = {}  # nome (chave) -> faixa que ficou com ele
        self._level: dict[tuple[int, str], int] = {}
        self._on_disk: dict[Path, dict[str, str]] = {}  # cada pasta é lida uma vez, e só se precisar

    def find(self, name: str) -> Path | None:
        """O arquivo com esse nome na primeira pasta que o tiver (link simbólico inclusive: o nome está
        ocupado, mesmo que ele não conte como a música). Sem o nome exato, vale o que só muda nas
        maiúsculas ou em como o acento foi gravado (Linux e arquivos vindos do macOS): é a mesma chave
        usada nas travas e na conferência da playlist. O caminho traz o nome que está no disco."""
        key = name_key(name)
        for folder in self.folders:
            path = folder / f"{name}.mp3"
            if os.path.lexists(path):
                return path
            if folder not in self._on_disk:
                self._on_disk[folder] = _names_on_disk(folder)
            if key in self._on_disk[folder]:
                return folder / self._on_disk[folder][key]
        return None

    def level(self, i: int, name: str) -> int:
        """Quanto o arquivo com esse nome é a gravação da faixa (0 se não existir). Só o nome antigo
        (cortado) é ambíguo e confere o título e o artista inteiros; nos demais, o nome já diz."""
        key = (i, name_key(name))
        if key not in self._level:
            path = self.find(name)
            legacy = self.options[i].legacy
            text = legacy is not None and name_key(name) == name_key(legacy)
            found = identity.recording_match(path, self.tracks[i], check_text=text) if path else identity.NONE
            self._level[key] = found
        return self._level[key]

    def free_for(self, i: int, name: str) -> bool:
        owner = self.owner.get(name_key(name))
        return owner is None or identity.same_track(self.tracks[owner], self.tracks[i])

    def take(self, i: int, name: str) -> None:
        self.owner.setdefault(name_key(name), i)
        self.chosen[i] = name

    def run(self) -> list[str]:
        # primeiro quem tem prova de ser a gravação do arquivo, depois os arquivos de antes (sem
        # prova), e só então os nomes livres: assim a ordem da lista não muda quem fica com o quê
        for want in (identity.STRONG, identity.WEAK, identity.NONE):
            for i in range(len(self.tracks)):
                if self.chosen[i] is None:
                    self.settle(i, want)
            if want == identity.STRONG:  # a prova pelo código vale mais que um arquivo sem prova
                for i in range(len(self.tracks)):
                    if self.chosen[i] is None:
                        self.settle_by_code(i)
        return [c if c is not None else self.options[i].names[-1] for i, c in enumerate(self.chosen)]

    def settle_by_code(self, i: int) -> None:
        """O arquivo da música com outro nome (a origem mudou o título, ou a pessoa renomeou), achado
        pelo código gravado nele. Só na primeira pasta, a de "Todas as músicas"."""
        found = codeindex.find(self.folders[0], self.tracks[i])
        if found:  # arquivo que já existe e é desta faixa vale para ela, como em `settle`
            self.take(i, found[0])

    def settle(self, i: int, want: int) -> None:
        """Arquivo que já existe e é desta faixa: vale para toda faixa que o reconhece, sem olhar quem
        chegou antes. É o que `choose_name` de uma faixa só também faz, então os dois concordam; e o
        arquivo de antes, sem tags, é de todas as faixas com aquele nome, como sempre foi. Só um nome
        livre fica com uma faixa (ou com as iguais a ela): gravações diferentes não o dividem."""
        for name in self.options[i].pool(existing=want > identity.NONE):
            if want > identity.NONE:
                if self.level(i, name) == want:
                    path = self.find(name)
                    self.take(i, path.stem if path else name)  # o nome que está no disco
                    return
            elif self.free_for(i, name) and self.find(name) is None:
                self.take(i, name)
                return


def plan_names(tracks: Sequence[Track], lib: Path, playlist: Path | None = None) -> list[str]:
    """Os nomes de uma lista inteira, na ordem das faixas. Faixas iguais repetem o nome; gravações
    diferentes com o mesmo nome base ganham nomes diferentes, mesmo as que ainda não foram baixadas.
    O que já existe em `lib` (ou, antes da biblioteca existir, na pasta da playlist) manda: rodar a
    lista de novo, em qualquer ordem, dá os mesmos nomes."""
    folders = [lib] if playlist is None or playlist == lib else [lib, playlist]
    return _Planner(tracks, folders).run()


def choose_name(lib: Path, t: Track, playlist: Path | None = None) -> tuple[str, bool]:
    """(nome, já existe): o nome do MP3 desta faixa olhando o disco. Existindo, é a gravação dela;
    não existindo, é um nome que ninguém usa."""
    folders = [lib] if playlist is None or playlist == lib else [lib, playlist]
    planner = _Planner([t], folders)
    name = planner.run()[0]
    return name, planner.find(name) is not None
