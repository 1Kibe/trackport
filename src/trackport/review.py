"""Músicas que esperam a escolha da pessoa, e a fila que baixa o que ela escolheu.

Quando nenhum resultado é certo, a música não é baixada: vira uma pendência com as opções, guardada
no arquivo `.trackport-review.json` na raiz da biblioteca (junto das outras anotações da biblioteca,
como as favoritas; trocar a pasta de músicas troca as pendências). A mesma música em várias playlists
é uma pendência só. Junto ficam as escolhas já feitas (`choices`), usadas nos próximos downloads, e as
músicas que a pessoa mandou ignorar (`ignored`: a pendência inteira, para poder voltar atrás).
Uma escolha guarda o id do áudio (`video_id`: o vídeo do YouTube ou `artista/faixa` do SoundCloud) e o
serviço dele (`service`); as de antes, sem o serviço, valem como YouTube Music.

Travas, nesta ordem (quem segura uma nunca pede uma anterior):
  1. `songlock` da música (dentro de `library.fetch`), solta antes de mexer em playlists e pendências;
     a troca de áudio (`swap.py`) a segura, pelo nome base e pelo nome do arquivo, do download até o fim;
  2. `library.playlist_lock` da pasta da playlist, só para ler, mudar e gravar o `.m3u8` e o
     `.trackport.json` (nunca durante um download); a troca de áudio pede as das playlists que têm a
     música, em ordem de nome, só enquanto acha as cópias e troca os nomes;
  3. `_store_lock`, só por uma leitura ou gravação do arquivo de pendências;
  4. `ReviewQueue._cv` e `_emit_lock`, só para mexer nas listas em memória e nos avisos.
Nunca se espera uma vaga de download (slots.py) nem uma trava com outra na mão: `songlock.hold_all` pega a
vaga e todas as travas da música juntas, sem esperar, e devolve tudo se alguma está ocupada.

O arquivo de pendências nunca é sobrescrito sem ter sido lido por inteiro: só "não existe" vale como
vazio. Erro de leitura, arquivo de versão mais nova ou cópia do corrompido que falhou viram StoreError
na escrita (e lista vazia só nas telas de leitura). Entradas inválidas só são descartadas depois de uma
cópia `.trackport-review.backup-*.json`.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import secrets
import shutil
import threading
import time
from collections import deque
from collections.abc import Callable
from dataclasses import asdict, fields, replace
from pathlib import Path
from typing import TYPE_CHECKING
from urllib.parse import urlsplit

from trackport import downloader, library, matcher, naming, origin, places, songlock, swap
from trackport.models import Track
from trackport.slots import DownloadSlots

if TYPE_CHECKING:
    from trackport.deletion import Marks

FILE = ".trackport-review.json"
MAX_PENDING = 5000
MAX_CHOICES = 20000
MAX_IGNORED = 5000  # passou disso, saem as ignoradas há mais tempo
MAX_ROUNDS = 20  # voltas ao pôr a música nas playlists que entraram durante o trabalho
EMIT_GAP = 0.5  # segundos entre dois avisos de mudança na lista (o progresso não inunda a interface)

PENDING, QUEUED, DOWNLOADING, ERROR, DONE, CANCELLED = (
    "pending",
    "queued",
    "downloading",
    "error",
    "done",
    "cancelled",
)
SWAP = "swap:"  # prefixo da chave de uma troca de áudio na fila (o id de uma pendência nunca o tem)
MAX_SWAP_ITEMS = 500  # trocas na lista em memória; passou disso, saem as concluídas mais antigas

MSG_FAILED = "Não consegui baixar essa música. Tente de novo."
MSG_PREVIEW = "O SoundCloud só deu a prévia de 30 s desse áudio. Escolha outro."
MSG_ERROR = "Algo deu errado ao baixar. Tente de novo."

VERSION = 1
_store_lock = threading.Lock()
_TRACK_FIELDS = {f.name for f in fields(Track)}
_TEXT_FIELDS = ("album", "isrc", "video_id", "audio_id", "source", "source_id", "spotify_id")
# os servidores de capa do Deezer, do Spotify e do YouTube
_COVER_HOSTS = ("dzcdn.net", "scdn.co", "spotifycdn.com", "ytimg.com", "googleusercontent.com", "ggpht.com")


class StoreError(Exception):
    """O arquivo de pendências não pôde ser lido ou gravado com segurança: nada foi mudado."""


class StoreFull(StoreError):
    """Já há pendências demais (MAX_PENDING): a nova não entra."""


class Conflict(Exception):
    """Já existe outra escolha em andamento para essa música."""


class Unknown(LookupError):
    """Não há pendência com esse id."""


class Changed(Exception):
    """Uma pendência não está mais como na conferência (saiu, entrou de novo, foi resolvida): nada mudou."""


# ───────────── identidade ─────────────


def track_key(t: Track) -> str:
    """Id estável da faixa: o código da origem (Spotify, ISRC), ou artista, título e duração sem
    maiúsculas, acentos e pontuação."""
    if t.spotify_id.strip():
        ident = f"spotify:{t.spotify_id.strip().casefold()}"
    elif t.isrc.strip():
        ident = f"isrc:{t.isrc.strip().casefold()}"
    else:
        ident = f"text:{matcher.norm(t.artist)}|{matcher.norm(t.title)}|{int(t.duration)}"
    return hashlib.sha1(ident.encode("utf-8")).hexdigest()[:16]


# ───────────── arquivo ─────────────


def _empty() -> dict:
    return {"version": VERSION, "items": {}, "choices": {}, "ignored": {}}


def _all(value: object, kind: type) -> bool:
    return isinstance(value, list) and all(isinstance(v, kind) for v in value)


def _number(value: object) -> bool:
    # o limite também recusa NaN, infinito e inteiros enormes
    return isinstance(value, int | float) and not isinstance(value, bool) and abs(value) < 1e9


def _valid_track(t: object) -> bool:
    return (
        isinstance(t, dict)
        and isinstance(t.get("title"), str)
        and _all(t.get("artists"), str)
        and all(isinstance(t.get(k, ""), str) for k in _TEXT_FIELDS)
        and _number(t.get("duration", 0))
        and (t.get("track_no") is None or _number(t["track_no"]))
    )


def _valid_entry(pid: object, entry: object) -> bool:
    return (
        isinstance(pid, str)
        and isinstance(entry, dict)
        and entry.get("id") == pid
        and _valid_track(entry.get("track"))
        and _all(entry.get("playlists"), str)
        and isinstance(entry.get("slots", {}), dict)
        and isinstance(entry.get("added", {}), dict)
        and _all(entry.get("by_hand", []), str)
        and _all(entry.get("options"), dict)
    )


def _valid_choice(choice: object) -> bool:
    """Uma escolha guardada: o id do áudio, conferido com o serviço (sem o serviço, YouTube Music)."""
    return isinstance(choice, dict) and origin.valid_audio(choice.get("service"), choice.get("video_id"))


def _safe_cover(url: object) -> str:
    """O endereço da capa, só se for https de um servidor de capas das origens. O arquivo pode ter sido
    mexido por fora, e este computador vai abrir o endereço."""
    try:
        u = urlsplit(url) if isinstance(url, str) else None
        if u is None or u.scheme != "https" or u.port not in (None, 443) or "@" in u.netloc:
            return ""
    except ValueError:
        return ""
    host = (u.hostname or "").lower()
    return url if any(host == h or host.endswith(f".{h}") for h in _COVER_HOSTS) else ""


def _clean(entry: dict) -> dict:
    return {**entry, "track": {**entry["track"], "cover_url": _safe_cover(entry["track"].get("cover_url"))}}


def _read(root: Path) -> tuple[dict, Path | None]:
    """(dados, arquivo a copiar antes de gravar). O segundo só vem se ler descartou entradas inválidas.
    Só "não existe" é vazio: qualquer outro erro de leitura levanta StoreError. Arquivo corrompido é
    separado (cópia) e, se isso falhar, também é StoreError."""
    path = places.control(Path(root) / FILE)  # no Android, fora da pasta Música
    if path.is_symlink():  # nunca seguido: o próximo salvamento troca o link por um arquivo
        return _empty(), None
    try:
        raw = path.read_bytes()
    except FileNotFoundError:
        return _empty(), None
    except OSError as e:
        raise StoreError("não consegui ler o arquivo de pendências") from e
    try:
        data = json.loads(raw.decode("utf-8"))  # texto que não é UTF-8 também é arquivo corrompido
        if not isinstance(data, dict) or not isinstance(data.get("items", {}), dict):
            raise ValueError("formato inesperado")
        if not isinstance(data.get("choices", {}), dict) or not isinstance(data.get("ignored", {}), dict):
            raise ValueError("formato inesperado")
    except (ValueError, RecursionError):
        try:
            os.replace(path, path.with_name(f".trackport-review.corrupt-{time.time_ns()}.json"))
        except OSError as e:
            raise StoreError("não consegui separar o arquivo corrompido") from e
        return _empty(), None
    version = data.get("version", VERSION)
    if not isinstance(version, int) or version > VERSION:
        raise StoreError("o arquivo de pendências é de uma versão mais nova")
    raw_items, raw_choices, raw_ignored = (data.get(k, {}) for k in ("items", "choices", "ignored"))
    items = {k: _clean(v) for k, v in raw_items.items() if _valid_entry(k, v)}
    skipped = {k: _clean(v) for k, v in raw_ignored.items() if _valid_entry(k, v)}
    choices = {k: v for k, v in raw_choices.items() if _valid_choice(v)}
    dropped = any(
        len(good) != len(raw)
        for good, raw in ((items, raw_items), (choices, raw_choices), (skipped, raw_ignored))
    )
    data = {"version": VERSION, "items": items, "choices": choices, "ignored": skipped}
    return data, (path if dropped else None)


def _view(root: Path) -> dict:
    """Só para ler: se o arquivo não pôde ser lido, a lista aparece vazia (e nada é gravado)."""
    try:
        return _read(root)[0]
    except StoreError:
        return _empty()


def _save(root: Path, data: dict) -> None:
    try:
        Path(root).mkdir(parents=True, exist_ok=True)
        library._write_atomic(
            places.control(Path(root) / FILE, create=True), json.dumps(data, ensure_ascii=False)
        )
    except OSError as e:
        raise StoreError("não consegui gravar o arquivo de pendências") from e


def _update(root: Path, change: Callable[[dict], object]):
    """Lê, muda e grava com a trava do arquivo. Levanta StoreError sem mudar nada se não pôde ler."""
    with _store_lock:
        data, backup_of = _read(root)
        result = change(data)
        if backup_of is not None:  # vai descartar entradas inválidas: guarda antes uma cópia
            try:
                shutil.copy2(
                    backup_of, backup_of.with_name(f".trackport-review.backup-{time.time_ns()}.json")
                )
            except OSError as e:
                raise StoreError("não consegui guardar a cópia do arquivo de pendências") from e
        _save(root, data)
        return result


def entries(root: Path) -> list[dict]:
    """As pendências, da mais antiga para a mais nova."""
    with _store_lock:
        return list(_view(root)["items"].values())


def get(root: Path, pid: str) -> dict | None:
    with _store_lock:
        return _view(root)["items"].get(pid)


def track_of(entry: dict) -> Track:
    return Track(**{k: v for k, v in entry["track"].items() if k in _TRACK_FIELDS})


def saved_track(t: Track) -> dict:
    """A faixa como fica guardada junto de uma falha da playlist (`.trackport.json`), para a pessoa
    escolher o áudio depois. Sem `audio_id`: uma escolha nunca vai junto."""
    return {k: v for k, v in asdict(t).items() if k != "audio_id"}


def failed_track(failed: dict) -> Track:
    """A faixa de uma falha guardada nos dados da playlist. Com a faixa completa (`track`, gravada desde que
    dá para escolher o áudio das não encontradas), a pendência tem o mesmo id das próximas atualizações;
    nas falhas de antes, só título e artista. O arquivo pode ter sido mexido por fora: tudo é conferido."""
    data = failed.get("track")
    if _valid_track(data):
        fields_ = {k: v for k, v in data.items() if k in _TRACK_FIELDS and k != "audio_id"}
        return Track(**{**fields_, "cover_url": _safe_cover(fields_.get("cover_url"))})
    artist = str(failed.get("artist") or "")
    artists = [a.strip() for a in artist.split(", ") if a.strip()]
    return Track(title=str(failed.get("title") or ""), artists=artists)


def _wait_in(entry: dict, playlist: str, slot: str) -> None:
    """Esta playlist passa a esperar a música, com o nome planejado `slot`."""
    if playlist not in entry["playlists"]:
        entry["playlists"].append(playlist)
    entry.setdefault("slots", {})[playlist] = slot
    # muda a cada vez que ela entra nesta playlist: a conferência antes de tirá-la percebe
    entry.setdefault("added", {})[playlist] = secrets.token_hex(8)


def add(
    root: Path,
    t: Track,
    playlist: str | None,
    slot: str,
    options: list[matcher.Candidate] | None,
    *,
    by_hand: bool = False,
) -> str:
    """Cria a pendência da faixa, ou acrescenta a playlist a que já existe (sem duplicar). `slot` é o
    nome planejado do arquivo nessa playlist. As opções ficam as da busca mais recente; com `options`
    None (a pessoa pediu para escolher o áudio de uma não encontrada), as que já havia continuam.
    `playlist` None: a música vai só para "Todas as músicas". `by_hand`: a pessoa a está pondo nesta
    playlist (não veio do link dela). Uma música ignorada volta a esperar a escolha."""
    pid = track_key(t)

    def change(data: dict) -> None:
        items = data["items"]
        entry = items.get(pid)
        if entry is None and len(items) >= MAX_PENDING:
            raise StoreFull("há pendências demais")
        if entry is None and pid in data["ignored"]:
            entry = items[pid] = data["ignored"].pop(pid)
        if entry is None:
            entry = items[pid] = {
                "id": pid,
                "track": asdict(t),
                "playlists": [],
                "slots": {},
                "options": [],
                "created_at": time.time(),
                "error": "",
            }
        if playlist is not None:
            _wait_in(entry, playlist, slot)
            if by_hand and playlist not in entry.setdefault("by_hand", []):
                entry["by_hand"].append(playlist)
        if options is not None:
            entry["options"] = [asdict(o) for o in options]

    _update(root, change)
    return pid


# ───────────── músicas ignoradas ─────────────


def ignored(root: Path) -> dict[str, dict]:
    """As músicas que a pessoa mandou ignorar (id -> a pendência que elas eram)."""
    with _store_lock:
        return dict(_view(root)["ignored"])


def ignore(root: Path, pid: str) -> bool:
    """A pendência sai da lista e fica guardada como ignorada: nenhum download pergunta por ela de novo.
    False se ela não existe."""

    def change(data: dict) -> bool:
        entry = data["items"].pop(pid, None)
        if entry is None:
            return False
        kept = data["ignored"]
        kept.pop(pid, None)
        kept[pid] = {**entry, "error": ""}
        while len(kept) > MAX_IGNORED:
            del kept[next(iter(kept))]
        return True

    return bool(_update(root, change))


def restore(root: Path, pid: str) -> bool:
    """A música ignorada volta a esperar a escolha, com as opções e as playlists que tinha. False se ela não
    está ignorada. StoreFull se já há pendências demais."""

    def change(data: dict) -> bool:
        if pid not in data["ignored"]:
            return False
        if pid not in data["items"] and len(data["items"]) >= MAX_PENDING:
            raise StoreFull("há pendências demais")
        entry = data["ignored"].pop(pid)
        data["items"].setdefault(pid, entry)
        return True

    if pid not in ignored(root):  # o normal: não grava nada
        return False
    return bool(_update(root, change))


def still_ignored(root: Path, t: Track, playlist: str | None, slot: str) -> bool:
    """A faixa está ignorada? Se está, esta playlist passa a constar nela: a página da playlist mostra a
    música ignorada, e a que voltar a esperar a escolha entra também aqui."""
    pid = track_key(t)
    entry = ignored(root).get(pid)
    if entry is None:
        return False
    if playlist is None or (entry.get("slots") or {}).get(playlist) == slot:
        return True

    def change(data: dict) -> bool:
        if pid not in data["ignored"]:
            return False
        _wait_in(data["ignored"][pid], playlist, slot)
        return True

    return bool(_update(root, change))


def same_folder(root: Path, a: str, b: str) -> bool:
    """Os dois nomes são a mesma pasta de playlist: o mesmo texto, ou só maiúsculas e acentos diferentes num
    sistema que os trata como o mesmo nome (Windows e macOS)."""
    if a == b:
        return True
    if naming.name_key(a) != naming.name_key(b):
        return False
    try:
        return os.path.samefile(Path(root) / a, Path(root) / b)
    except (OSError, ValueError):
        return False


def _names_in(root: Path, entry: dict, playlist: str) -> list[str]:
    return [p for p in entry["playlists"] if same_folder(root, p, playlist)]


def mark(root: Path, entry: dict, playlist: str) -> tuple:
    """Como esta pendência espera esta playlist: muda se ela sair dela ou entrar de novo."""
    slots, added = entry.get("slots") or {}, entry.get("added") or {}
    names = _names_in(root, entry, playlist)
    return tuple(sorted((n, str(slots.get(n, "")), str(added.get(n, ""))) for n in names))


def slot_in(root: Path, entry: dict, playlist: str) -> str:
    """O nome planejado para a música nesta playlist (o nome base, se não houver um válido)."""
    slots = entry.get("slots") or {}
    for name in _names_in(root, entry, playlist):
        if isinstance(slots.get(name), str) and slots[name]:
            return slots[name]
    return naming.base_name(track_of(entry))


def in_playlist(root: Path, playlist: str) -> dict[str, dict]:
    """As pendências que esperam entrar nesta playlist (id -> entrada). StoreError se o arquivo não pôde
    ser lido: sem ele, ninguém pode dizer que nenhuma pendência mudou."""
    with _store_lock:
        items = _read(root)[0]["items"]
    return {pid: e for pid, e in items.items() if _names_in(root, e, playlist)}


def _same_root(a: Path, b: Path) -> bool:
    return naming.name_key(os.path.abspath(a)) == naming.name_key(os.path.abspath(b))


def remove(root: Path, pid: str) -> bool:
    return bool(_update(root, lambda data: data["items"].pop(pid, None) is not None))


def remove_if_playlists(root: Path, pid: str, playlists: list[str]) -> bool:
    """Tira a pendência só se a lista de playlists dela ainda é `playlists` (nenhuma outra entrou
    enquanto se trabalhava). False se mudou ou se já não existe."""

    def change(data: dict) -> bool:
        entry = data["items"].get(pid)
        if entry is None or list(entry["playlists"]) != list(playlists):
            return False
        del data["items"][pid]
        return True

    return bool(_update(root, change))


def set_error(root: Path, pid: str, error: str) -> None:
    def change(data: dict) -> None:
        if pid in data["items"]:
            data["items"][pid]["error"] = error

    _update(root, change)


def choice(root: Path, t: Track) -> str | None:
    """O áudio (o id dele; o formato diz o serviço) que a pessoa já escolheu para essa faixa, se houver."""
    with _store_lock:
        hit = _view(root)["choices"].get(track_key(t))
    return hit["video_id"] if hit else None


def choices(root: Path) -> dict[str, str]:
    """Todas as escolhas já feitas (id da faixa -> id do áudio), lidas uma vez para uma lista inteira."""
    with _store_lock:
        return {k: v["video_id"] for k, v in _view(root)["choices"].items()}


def with_choice(t: Track, known: dict[str, str]) -> Track:
    """A faixa com o áudio que a pessoa já escolheu para ela (se houver e a faixa ainda não tem um).
    Vai em `audio_id`: só diz qual áudio baixar, nunca vira código de identidade da gravação."""
    video_id = known.get(track_key(t))
    return replace(t, audio_id=video_id) if video_id and not (t.video_id or t.audio_id) else t


def set_choice(root: Path, t: Track, video_id: str) -> None:
    """Guarda o áudio escolhido para a faixa (`video_id`: o vídeo do YouTube ou `artista/faixa` do
    SoundCloud), com o serviço dele. Um id que não é de nenhum serviço não é guardado."""
    key = track_key(t)
    service = origin.audio_service(video_id)
    if service is None:
        return

    def change(data: dict) -> None:
        choices = data["choices"]
        choices.pop(key, None)
        choices[key] = {"video_id": video_id, "service": service, "at": time.time()}
        if origin.valid(t.source, t.source_id):  # de onde veio a música, junto da escolha
            choices[key].update(source=t.source, source_id=t.source_id)
        while len(choices) > MAX_CHOICES:
            del choices[next(iter(choices))]

    _update(root, change)


def _origin(track: dict) -> dict | None:
    """{"service", "id", "url"} da origem de uma faixa guardada, ou None (sem origem ou id inválido)."""
    service, sid = track.get("source", ""), track.get("source_id", "")
    url = origin.song_url(service, sid) if isinstance(service, str) and isinstance(sid, str) else None
    return {"service": service, "id": sid, "url": url} if url else None


# ───────────── fila ─────────────


class _Work:
    """Um item da fila: a escolha de uma pendência ou a troca de áudio de uma música."""

    def __init__(self, root: Path, pid: str, video_id: str) -> None:
        self.root, self.pid, self.video_id = root, pid, video_id
        self.swap = pid.startswith(SWAP)
        self.started = False  # já tem vaga e trava e está baixando (só então o cancelamento da fila não vale)
        self.cancel = False  # pedido de "cancelar as que estão na fila"
        self.blocked_on = None  # a trava que estava ocupada na última tentativa (troca)
        self.progress = 0.0
        self.last_progress = 0.0

    @property
    def key(self) -> tuple[Path, str]:
        return (self.root, self.pid)

    @property
    def song_id(self) -> str:
        return self.pid.removeprefix(SWAP)


class ReviewQueue:
    """Baixa o que a pessoa escolheu: até `slots.limit` por vez, entre escolhas de pendências e trocas de
    áudio, e sempre dentro do limite de vagas que as playlists também usam. Quando a música de uma troca
    está ocupada, a troca volta para o fim da fila e a próxima segue."""

    def __init__(
        self,
        root: Callable[[], Path],
        bitrate: Callable[[], str],
        download: Callable[..., tuple[str, str]],
        publish: Callable[[str, dict], None],
        on_resolved: Callable[[Path, str, str], None] | None = None,
        on_discarded: Callable[[Path, str], None] | None = None,
        fetch_audio: Callable[..., tuple[Path | None, dict]] | None = None,
        playlist_copies: bool = True,
        on_swapped: Callable[[Path, str], None] | None = None,
        on_ignored: Callable[[Path, str, bool], None] | None = None,
        slots: DownloadSlots | None = None,
        marks: Marks | None = None,
    ) -> None:
        self._playlist_copies = playlist_copies  # False: sem link físico, só o .m3u8 (Android)
        self._root, self._bitrate, self._download, self._publish = root, bitrate, download, publish
        # playlists sendo excluídas: enquanto músicas saem de "Todas as músicas", nada da fila começa
        self._marks = marks
        self._on_resolved, self._on_discarded, self._on_swapped = on_resolved, on_discarded, on_swapped
        self._on_ignored = on_ignored  # (pasta, id, ignorada?): o mesmo aviso para ignorar e voltar atrás
        self._fetch_audio = fetch_audio or downloader.fetch_audio
        self._slots = slots or DownloadSlots(1)
        # trocas de áudio (só em memória): id da música -> item. Entram na mesma fila das escolhas
        self._swaps: dict[str, dict] = {}
        self._trimmed = 0  # trocas concluídas tiradas da lista por passar de MAX_SWAP_ITEMS
        self._cv = threading.Condition()
        self._waiting: deque[_Work] = deque()
        self._queued: dict[tuple[Path, str], str] = {}  # (pasta, id) -> vídeo escolhido; inclui as rodando
        self._running: dict[tuple[Path, str], _Work] = {}  # as que um trabalhador pegou
        self._last_video: dict[tuple[Path, str], str] = {}  # para tentar de novo uma escolha com erro
        self._threads: list[threading.Thread] = []
        self._idle = 0
        self._closing = False
        self._emit_lock = threading.Lock()
        self._last_emit = 0.0
        self._timer: threading.Timer | None = None
        songlock.add_listener(self._wake)  # uma música liberada pode destravar uma troca que esperava

    def _wake(self) -> None:
        with self._cv:
            self._cv.notify_all()

    # consultas

    def track(self, pid: str) -> Track | None:
        entry = get(self._root(), pid)
        return track_of(entry) if entry else None

    def items(self) -> list[dict]:
        root = Path(self._root())
        with self._cv:
            queued = dict(self._queued)
            running = {k: w.progress for k, w in self._running.items() if w.started}
            swaps = [self._swap_view(s) for s in self._swaps.values() if s["_root"] == root]
        return [*(self._view(e, queued, running, root) for e in entries(root)), *swaps]

    def payload(self) -> dict:
        """O que o evento `review` leva: a lista, os totais por situação (contando as concluídas tiradas da
        lista) e quantas foram tiradas. Os totais contam as trocas em qualquer situação e as escolhas de
        pendências na fila, baixando ou com erro."""
        items = self.items()
        with self._cv:
            trimmed = self._trimmed
        totals = dict.fromkeys((QUEUED, DOWNLOADING, DONE, CANCELLED, ERROR), 0)
        for i in items:
            if i["state"] in totals and (i["type"] == "swap" or i["state"] != DONE):
                totals[i["state"]] += 1
        totals[DONE] += trimmed
        return {"items": items, "totals": totals, "trimmed": trimmed}

    @staticmethod
    def _swap_view(s: dict) -> dict:
        return {k: (list(v) if isinstance(v, list) else v) for k, v in s.items() if not k.startswith("_")}

    def has_swap(self, song_id: str) -> bool:
        with self._cv:
            return song_id in self._swaps and self._swaps[song_id]["_root"] == Path(self._root())

    def deletion_busy(self, root: Path, *, wide: bool) -> bool:
        """Algo da fila impede uma exclusão nesta biblioteca? Só conta para a opção que tira músicas de
        "Todas as músicas" (`wide`): a outra não precisa esperar, porque uma escolha nunca recria a pasta de
        uma playlist excluída e as músicas dela ficam com as travas da exclusão."""
        if not wide:
            return False
        with self._cv:
            return any(_same_root(r, root) for r, _ in self._queued)

    def active(self) -> int:
        """Quantas escolhas e trocas estão na fila ou baixando."""
        with self._cv:
            return len(self._queued)

    @staticmethod
    def _view(entry: dict, queued: dict, running: dict, root: Path) -> dict:
        """`running`: chave -> progresso das que já estão baixando."""
        t = entry["track"]
        key = (root, entry["id"])
        if key in queued:
            state = DOWNLOADING if key in running else QUEUED
        else:
            state = ERROR if entry.get("error") else PENDING
        options = [
            {
                **{
                    k: o.get(k)
                    for k in (
                        "video_id",
                        "title",
                        "channel",
                        "duration",
                        "diff",
                        "official",
                        "verdict",
                        "reasons",
                    )
                },
                # opções guardadas antes do SoundCloud não têm o serviço: o id diz qual é
                "service": origin.audio_service(o.get("video_id")) or origin.YOUTUBE_MUSIC,
            }
            for o in entry["options"]
            if isinstance(o, dict)
        ]
        return {
            "type": "review",
            "id": entry["id"],
            "title": t.get("title", ""),
            "artist": ", ".join(t.get("artists") or []),
            "album": t.get("album", ""),
            "duration": t.get("duration", 0),
            "cover_url": t.get("cover_url", ""),
            "origin": _origin(t),
            "playlists": list(entry["playlists"]),
            "options": options,
            "state": state,
            "progress": running.get(key, 0.0) if state == DOWNLOADING else 0.0,
            "error": entry.get("error", "") if state != DOWNLOADING else "",
        }

    def wait_idle(self, timeout: float) -> bool:
        """Espera a fila esvaziar (para testes e para o fechamento)."""
        end = time.monotonic() + timeout
        with self._cv:
            while self._queued:
                left = end - time.monotonic()
                if left <= 0:
                    return False
                self._cv.wait(left)
        return True

    # ações

    def _enqueue_locked(self, root: Path, pid: str, video_id: str) -> None:
        work = _Work(root, pid, video_id)
        self._queued[work.key] = video_id
        self._waiting.append(work)
        # um trabalhador a mais, até o limite de vagas, se nenhum está livre para pegar esta
        if len(self._threads) < self._slots.limit and self._idle < len(self._waiting):
            thread = threading.Thread(
                target=self._run, name=f"review-queue-{len(self._threads)}", daemon=True
            )
            self._threads.append(thread)
            thread.start()
        self._cv.notify_all()

    def choose(self, pid: str, video_id: str) -> str:
        """Põe a escolha na fila. "queued", ou "already" se a mesma escolha já está em andamento.
        Conflict com outra escolha em andamento para a mesma música; Unknown sem pendência."""
        root = Path(self._root())
        if get(root, pid) is None:
            raise Unknown(pid)
        key = (root, pid)
        with self._cv:
            if self._closing:
                raise Conflict("o TrackPort está fechando")
            if key in self._queued:
                if self._queued[key] == video_id:
                    return "already"
                raise Conflict("já existe outra escolha em andamento")
            self._last_video[key] = video_id
            self._enqueue_locked(root, pid, video_id)
        self._quiet_error(root, pid, "")
        self.notify()
        return "queued"

    def choose_swap(self, song_id: str, name: str, track: Track, video_id: str) -> str:
        """Põe a troca de áudio da música na fila: "queued", ou "already" se a mesma troca já está em
        andamento. Conflict com outra troca em andamento para a mesma música."""
        root = Path(self._root())
        key = (root, SWAP + song_id)
        with self._cv:
            if self._closing:
                raise Conflict("o TrackPort está fechando")
            if key in self._queued:
                if self._queued[key] == video_id:
                    return "already"
                raise Conflict("já existe outra troca em andamento")
            self._swaps.pop(song_id, None)  # o resultado de uma troca anterior sai da lista
            self._swaps[song_id] = {
                "type": "swap",
                "id": song_id,
                "title": track.title,
                "artist": track.artist,
                "album": track.album,
                "duration": track.duration,
                "cover_url": "",
                "origin": _origin(asdict(track)),
                "playlists": [],
                "options": [],
                "state": QUEUED,
                "progress": 0.0,
                "error": "",
                "code": "",
                "kept": [],
                "backup_kept": False,
                "message": "",
                "_root": root,
                "_file": name,
                "_track": track,
                "_video": video_id,
            }
            self._trim_locked()
            self._enqueue_locked(root, SWAP + song_id, video_id)
        self.notify()
        return "queued"

    def discard(self, pid: str) -> bool:
        """Tira a pendência sem baixar. Conflict se está baixando agora; False se não existe. Para o id
        de uma troca de áudio: tira da fila (ou da lista, se já terminou)."""
        root = Path(self._root())
        with self._cv:
            is_swap = pid in self._swaps and self._swaps[pid]["_root"] == root
        if is_swap:
            return self._discard_swap(root, pid)
        self._unqueue(root, pid)
        removed = remove(root, pid)
        if removed:
            if self._on_discarded:
                self._on_discarded(root, pid)
            self.notify()
        return removed

    def _unqueue(self, root: Path, pid: str) -> None:
        """Tira da fila a escolha desta pendência. Conflict se ela está baixando agora."""
        key = (root, pid)
        with self._cv:
            if key in self._running:
                raise Conflict("a música está sendo baixada agora")
            if key in self._queued:
                self._waiting = deque(w for w in self._waiting if w.key != key)
                del self._queued[key]
                self._cv.notify_all()
            self._last_video.pop(key, None)

    def ignore(self, pid: str) -> bool:
        """A pessoa desistiu desta música: ela sai das que esperam e nenhum download pergunta de novo.
        Conflict se está baixando agora; False se não existe; StoreError se não deu para guardar."""
        root = Path(self._root())
        self._unqueue(root, pid)
        if not ignore(root, pid):
            return False
        if self._on_ignored:
            self._on_ignored(root, pid, True)
        self.notify()
        return True

    def restore(self, pid: str) -> bool:
        """Volta atrás: a música ignorada espera a escolha de novo. False se ela não está ignorada."""
        root = Path(self._root())
        if not restore(root, pid):
            return False
        if self._on_ignored:
            self._on_ignored(root, pid, False)
        self.notify()
        return True

    def retry(self, pid: str) -> str:
        """Põe de volta na fila, com o mesmo vídeo, uma troca ou escolha que deu erro. Unknown se não há
        troca nem pendência com esse id; Conflict se ela não está com erro (ou não se sabe o vídeo)."""
        root = Path(self._root())
        with self._cv:
            item = self._swaps.get(pid)
            item = item if item is not None and item["_root"] == root else None
        if item is not None:
            if item["state"] != ERROR:
                raise Conflict("a troca não está com erro")
            return self.choose_swap(pid, item["_file"], item["_track"], item["_video"])
        entry = get(root, pid)
        if entry is None:
            raise Unknown(pid)
        key = (root, pid)
        with self._cv:
            video_id = self._last_video.get(key)
            busy = key in self._queued
        if busy or not entry.get("error"):
            raise Conflict("a escolha não está com erro")
        if not video_id:
            raise Conflict("não sei qual áudio foi escolhido; escolha de novo")
        return self.choose(pid, video_id)

    def cancel_queued(self) -> int:
        """Cancela só o que ainda não começou a baixar: a troca vira "cancelada", a escolha de pendência
        volta a ser pendência (nada se perde). Quem já está baixando segue até o fim. Devolve quantas."""
        count = 0
        with self._cv:
            for work in list(self._waiting):
                self._waiting.remove(work)
                self._queued.pop(work.key, None)
                self._last_video.pop(work.key, None)
                if work.swap:
                    item = self._swaps.get(work.song_id)
                    if item is not None:
                        item.update(state=CANCELLED, progress=0.0, error="", code="")
                count += 1
            for work in self._running.values():  # pegou mas ainda espera a vaga ou a trava
                if not work.started and not work.cancel:
                    work.cancel = True
                    count += 1
            self._cv.notify_all()
        if count:
            self.notify()
        return count

    def clear_finished(self) -> int:
        """Tira da lista as trocas concluídas e canceladas (nenhum arquivo é apagado). Devolve quantas."""
        root = Path(self._root())
        with self._cv:
            gone = [
                sid
                for sid, s in self._swaps.items()
                if s["_root"] == root and s["state"] in (DONE, CANCELLED)
            ]
            for sid in gone:
                del self._swaps[sid]
            self._trimmed = 0
        self.notify()
        return len(gone)

    def leave(self, root: Path, playlist: str, wanted: dict[str, tuple]) -> set[str]:
        """Tira esta playlist das pendências `wanted` (id -> `mark` da conferência) e apaga a que não fica
        em nenhuma outra; nenhum MP3 é tocado. Devolve as que saíram. Changed, sem mudar nada, se alguma
        não está mais como na conferência; StoreError se o arquivo não pôde ser lido ou gravado.

        Uma pendência na fila ou baixando não é tocada (continua esperando). A fila é conferida com a trava
        do arquivo, e a escolha só lê a pendência depois de entrar na fila: quem entra nela depois desta
        conferência só a encontra já sem esta playlist, e nunca a põe de volta aqui."""
        root = Path(root)

        def change(data: dict) -> set[str]:
            items = data["items"]
            for pid, seen in wanted.items():
                if pid not in items or mark(root, items[pid], playlist) != seen:
                    raise Changed(pid)
            with self._cv:  # ordem das travas: arquivo de pendências, depois a fila
                busy = {pid for r, pid in self._queued if _same_root(r, root)}
            gone: set[str] = set()
            for pid in wanted:
                if pid in busy:
                    continue
                entry = items[pid]
                for name in _names_in(root, entry, playlist):
                    entry["playlists"].remove(name)
                    for key in ("slots", "added"):
                        (entry.get(key) or {}).pop(name, None)
                    entry["by_hand"] = [n for n in entry.get("by_hand", []) if n != name]
                if not entry["playlists"]:  # nenhuma outra playlist precisa dela
                    del items[pid]
                gone.add(pid)
            return gone

        if not wanted:
            return set()
        gone = _update(root, change)
        if gone:
            self.notify()
        return gone

    def _discard_swap(self, root: Path, song_id: str) -> bool:
        key = (root, SWAP + song_id)
        with self._cv:
            if key in self._running:
                raise Conflict("a troca está sendo feita agora")
            if key in self._queued:
                self._waiting = deque(w for w in self._waiting if w.key != key)
                del self._queued[key]
            removed = self._swaps.pop(song_id, None) is not None
            self._cv.notify_all()
        if removed:
            self.notify()
        return removed

    def close(self) -> None:
        """Para a fila de forma limpa: o que ainda esperava é descartado (não é salvo; as pendências
        continuam no arquivo) e o que está baixando recebe o cancelamento e termina com a recuperação de
        sempre."""
        with self._cv:
            self._closing = True
            for work in self._waiting:
                self._queued.pop(work.key, None)
                if work.swap:
                    self._swaps.pop(work.song_id, None)
            self._waiting.clear()
            self._cv.notify_all()
            threads = list(self._threads)
        end = time.monotonic() + 10
        for thread in threads:
            thread.join(max(0.0, end - time.monotonic()))
        songlock.remove_listener(self._wake)
        with self._emit_lock:
            timer, self._timer = self._timer, None
        if timer is not None:
            timer.cancel()
            self._flush()

    # trabalho

    def _should_cancel(self, work: _Work) -> Callable[[], bool]:
        # fechar vale sempre; "cancelar as da fila" só vale até a música começar a baixar
        return lambda: self._closing or (work.cancel and not work.started)

    def _take(self) -> _Work | None:
        """O próximo item que não espera uma música ocupada (com `_cv` na mão). Se só há ocupadas, espera
        uma soltura de trava, um item novo ou o fechamento, sem laço."""
        while True:
            if self._closing:
                return None
            for work in self._waiting:
                if work.blocked_on is not None and songlock.is_held(work.blocked_on):
                    continue
                self._waiting.remove(work)
                work.blocked_on = None
                self._running[work.key] = work
                return work
            self._idle += 1
            try:
                self._cv.wait()
            finally:
                self._idle -= 1

    def _run(self) -> None:
        while True:
            with self._cv:
                work = self._take()
            if work is None:
                return
            self.notify()
            requeue = False
            try:
                if self._marks is not None:
                    self._marks.wait_wide(self._should_cancel(work))
                if work.swap:
                    self._run_swap(work)
                else:
                    self._resolve(work)
            except songlock.Busy as busy:  # a música está com outra thread: a troca volta para o fim da fila
                work.blocked_on = busy.key
                requeue = True
            except downloader.Cancelled:
                self._cancelled(work)
            except downloader.PreviewOnly:  # o áudio escolhido é só a prévia de 30 s do SoundCloud
                if work.swap:  # a troca já avisa por conta própria; isto é só a rede de segurança
                    self._swap_update(work.song_id, state=ERROR, error=MSG_PREVIEW, code="preview_only")
                else:
                    self._quiet_error(work.root, work.pid, MSG_PREVIEW)
            except Exception:  # noqa: BLE001 — a pessoa vê a mensagem curta, nunca o erro interno
                if work.swap:
                    self._swap_update(work.song_id, state=ERROR, error=MSG_ERROR, code="failed")
                else:
                    self._quiet_error(work.root, work.pid, MSG_ERROR)
            finally:
                with self._cv:
                    self._running.pop(work.key, None)
                    if requeue and not self._closing:
                        work.started = False
                        self._waiting.append(work)
                    else:
                        self._queued.pop(work.key, None)
                        if requeue and work.swap:
                            self._swaps.pop(work.song_id, None)
                    self._cv.notify_all()
                self.notify()

    def _cancelled(self, work: _Work) -> None:
        """Parou por Cancelled: fechando, a troca sai da lista e a pendência continua como estava; cancelada
        da fila, a troca vira "cancelada" e a pendência volta a esperar a escolha."""
        if not work.swap:
            return
        if self._closing:
            with self._cv:
                self._swaps.pop(work.song_id, None)
        else:
            self._swap_update(work.song_id, state=CANCELLED, progress=0.0, error="", code="")

    def _swap_update(self, song_id: str, **changes) -> None:
        with self._cv:
            if song_id in self._swaps:
                self._swaps[song_id].update(changes)

    def _started(self, work: _Work) -> None:
        """O download começou: a música tem vaga e trava, e deixa de ser "na fila"."""
        with self._cv:
            if work.started:
                return
            work.started = True
            item = self._swaps.get(work.song_id) if work.swap else None
            if item is not None:
                item.update(state=DOWNLOADING, progress=0.0)
        self.notify()

    def _hold_callback(self, work: _Work) -> Callable[[], None]:
        """Chamado quando a música pegou a vaga e a trava: dali em diante ela já está baixando, mesmo antes do
        primeiro progresso. Se "cancelar as da fila" chegou antes, vale o cancelamento (nada foi baixado)."""

        def on_hold() -> None:
            if self._should_cancel(work)():
                raise downloader.Cancelled
            self._started(work)

        return on_hold

    def _progress_callback(self, work: _Work) -> Callable[..., None]:
        def on_progress(stage: str, fraction: float | None = None, speed: float | None = None) -> None:
            self._started(work)
            if stage == downloader.DOWNLOADING and fraction is not None:
                work.progress = fraction
                if work.swap:
                    self._swap_update(work.song_id, progress=fraction)
                self.notify_progress(work)

        return on_progress

    def _run_swap(self, work: _Work) -> None:
        """Troca o áudio de uma música da biblioteca (ver swap.py). O resultado fica na lista até a pessoa
        tirar. Fechando o servidor, a troca em andamento para sem mudar nada e sai da lista. Música ocupada:
        songlock.Busy, sem ter mudado nada."""
        root, song_id = work.root, work.song_id
        with self._cv:
            item = self._swaps.get(song_id)
            if item is None:
                return
            name, track = item["_file"], item["_track"]
        try:
            result = swap.run(
                root,
                name,
                work.video_id,
                self._fetch_audio,
                self._bitrate(),
                on_progress=self._progress_callback(work),
                should_cancel=self._should_cancel(work),
                slots=self._slots,
                kind="review",
                wait=False,
                on_hold=self._hold_callback(work),
            )
        except swap.SwapError as e:
            self._swap_update(
                song_id, state=ERROR, error=e.message, code=e.code, backup_kept=e.backup_kept, progress=0.0
            )
            return
        with contextlib.suppress(StoreError):
            set_choice(root, track, work.video_id)
        self._swap_update(
            song_id,
            state=DONE,
            progress=1.0,
            error="",
            code="",
            kept=result.kept,
            playlists=result.playlists,
            backup_kept=result.backup_kept,
            message=result.message,
        )
        with self._cv:
            self._trim_locked()
        if self._on_swapped:
            with contextlib.suppress(Exception):  # a troca já deu certo: só um aviso falhou
                self._on_swapped(root, name)

    def _trim_locked(self) -> None:
        """A lista guarda até MAX_SWAP_ITEMS trocas. Passou disso, saem as concluídas mais antigas (e só
        elas: erros, canceladas e o que não terminou ficam), e `trimmed` guarda quantas saíram."""
        excess = len(self._swaps) - MAX_SWAP_ITEMS
        for sid in [k for k, s in self._swaps.items() if s["state"] == DONE]:
            if excess <= 0:
                break
            del self._swaps[sid]
            self._trimmed += 1
            excess -= 1

    def _resolve(self, work: _Work) -> None:
        root, pid, video_id = work.root, work.pid, work.video_id
        swap.ensure_recovered(root)
        entry = get(root, pid)
        if entry is None:  # desistiu enquanto esperava
            return
        t = replace(track_of(entry), audio_id=video_id)
        folders = self._folders(root, entry)
        status, name = library.fetch(
            self._download,
            t,
            root,
            folders[0][1] if folders else None,
            self._bitrate(),
            copy=self._playlist_copies,
            on_progress=self._progress_callback(work),
            should_cancel=self._should_cancel(work),
            slots=self._slots,
            kind="review",
            on_hold=self._hold_callback(work),
        )
        source = library.all_songs_dir(root) / f"{name}.mp3"
        if status not in (downloader.OK, downloader.SKIPPED) or not source.is_file():
            self._quiet_error(root, pid, MSG_FAILED)
            return
        if status == downloader.OK:  # SKIPPED: ficou um arquivo que já existia, não o áudio escolhido
            set_choice(root, track_of(entry), video_id)
        # as playlists são lidas de novo depois do download: uma lista que reabriu a música enquanto
        # ela baixava também a recebe. A pendência só sai se ninguém entrou entre a leitura e a retirada;
        # senão, mais uma rodada para as novas
        done: set[str] = set()
        for _ in range(MAX_ROUNDS):
            current = get(root, pid)
            if current is None:
                return
            slots = current.get("slots") or {}
            for playlist, folder in self._folders(root, current):
                if playlist not in done:
                    # com a trava da playlist: uma exclusão que a levou entre a leitura e aqui não a recria
                    with library.playlist_lock(folder):
                        if folder.is_dir() and not folder.is_symlink():
                            if self._playlist_copies:
                                library.place(source, folder)
                            else:
                                with contextlib.suppress(OSError):
                                    library.place(source, folder, copy=False)
                            library.add_to_playlist(
                                folder, name, slots.get(playlist), mine=playlist in current.get("by_hand", [])
                            )
                    done.add(playlist)
            if remove_if_playlists(root, pid, list(current["playlists"])):
                break
        else:
            self._quiet_error(root, pid, MSG_ERROR)
            return
        with self._cv:
            self._last_video.pop(work.key, None)
        if self._on_resolved:
            self._on_resolved(root, pid, name)

    @staticmethod
    def _folders(root: Path, entry: dict) -> list[tuple[str, Path]]:
        """Nome e pasta de cada playlist da pendência que ainda existe (apagada: não recria)."""
        folders: list[tuple[str, Path]] = []
        for name in entry["playlists"]:
            if (
                not isinstance(name, str)
                or Path(name).name != name
                or name in ("", ".", "..", library.ALL_SONGS)
            ):
                continue
            folder = Path(root) / name
            if folder.is_dir() and not folder.is_symlink():
                folders.append((name, folder))
        return folders

    # avisos

    @staticmethod
    def _quiet_error(root: Path, pid: str, message: str) -> None:
        with contextlib.suppress(StoreError):
            set_error(root, pid, message)

    def notify_progress(self, work: _Work) -> None:
        """Só o andamento desta música (id, estado, progresso e erro), no máximo a cada EMIT_GAP para cada
        uma: a lista inteira, com as opções, só vai quando ela muda."""
        with self._emit_lock:
            now = time.monotonic()
            if now - work.last_progress < EMIT_GAP:
                return
            work.last_progress = now
        with contextlib.suppress(Exception):
            self._publish(
                "review_progress",
                {
                    "type": "swap" if work.swap else "review",
                    "id": work.song_id,
                    "state": DOWNLOADING,
                    "progress": work.progress,
                    "error": "",
                },
            )

    def notify(self) -> None:
        """Avisa a interface, no máximo uma vez a cada EMIT_GAP: o resto vira um aviso só, mais tarde."""
        with self._emit_lock:
            wait = self._last_emit + EMIT_GAP - time.monotonic()
            if wait <= 0:
                self._last_emit = time.monotonic()
            elif self._timer is None and not self._closing:
                self._timer = threading.Timer(wait, self._flush_timer)
                self._timer.daemon = True
                self._timer.start()
                return
            else:
                return
        self._send()

    def _flush_timer(self) -> None:
        with self._emit_lock:
            self._timer = None
            self._last_emit = time.monotonic()
        self._send()

    def _flush(self) -> None:
        with self._emit_lock:
            self._last_emit = time.monotonic()
        self._send()

    def _send(self) -> None:
        with contextlib.suppress(Exception):  # um ouvinte com problema não derruba a fila
            self._publish("review", self.payload())
