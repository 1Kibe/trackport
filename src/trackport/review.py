"""Músicas que esperam a escolha da pessoa, e a fila que baixa o que ela escolheu.

Quando nenhum resultado é certo, a música não é baixada: vira uma pendência com as opções, guardada
no arquivo `.trackport-review.json` na raiz da biblioteca (junto das outras anotações da biblioteca,
como as favoritas; trocar a pasta de músicas troca as pendências). A mesma música em várias playlists
é uma pendência só. Junto ficam as escolhas já feitas (`choices`), usadas nos próximos downloads.

Travas, nesta ordem (quem segura uma nunca pede uma anterior):
  1. `songlock` da música (dentro de `library.fetch`), solta antes de mexer em playlists e pendências;
     a troca de áudio (`swap.py`) a segura, pelo nome base e pelo nome do arquivo, do download até o fim;
  2. `library.playlist_lock` da pasta da playlist, só para ler, mudar e gravar o `.m3u8` e o
     `.trackport.json` (nunca durante um download); a troca de áudio pede as das playlists que têm a
     música, em ordem de nome, só enquanto acha as cópias e troca os nomes;
  3. `_store_lock`, só por uma leitura ou gravação do arquivo de pendências;
  4. `ReviewQueue._cv` e `_emit_lock`, só para mexer nas listas em memória e nos avisos.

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
from urllib.parse import urlsplit

from trackport import downloader, library, matcher, naming, origin, swap
from trackport.models import Track

FILE = ".trackport-review.json"
MAX_PENDING = 5000
MAX_CHOICES = 20000
MAX_ROUNDS = 20  # voltas ao pôr a música nas playlists que entraram durante o trabalho
EMIT_GAP = 0.5  # segundos entre dois avisos de mudança na lista (o progresso não inunda a interface)

PENDING, QUEUED, DOWNLOADING, ERROR, DONE = "pending", "queued", "downloading", "error", "done"
SWAP = "swap:"  # prefixo da chave de uma troca de áudio na fila (o id de uma pendência nunca o tem)
MAX_FINISHED_SWAPS = 20  # resultados de troca que ficam na lista até a pessoa tirar

MSG_FAILED = "Não consegui baixar essa música. Tente de novo."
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
    return {"version": VERSION, "items": {}, "choices": {}}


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
        and _all(entry.get("options"), dict)
    )


def _valid_choice(choice: object) -> bool:
    return isinstance(choice, dict) and origin.valid("youtube", choice.get("video_id"))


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
    path = Path(root) / FILE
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
        if not isinstance(data.get("choices", {}), dict):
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
    raw_items, raw_choices = data.get("items", {}), data.get("choices", {})
    items = {k: _clean(v) for k, v in raw_items.items() if _valid_entry(k, v)}
    choices = {k: v for k, v in raw_choices.items() if _valid_choice(v)}
    dropped = len(items) != len(raw_items) or len(choices) != len(raw_choices)
    return {"version": VERSION, "items": items, "choices": choices}, (path if dropped else None)


def _view(root: Path) -> dict:
    """Só para ler: se o arquivo não pôde ser lido, a lista aparece vazia (e nada é gravado)."""
    try:
        return _read(root)[0]
    except StoreError:
        return _empty()


def _save(root: Path, data: dict) -> None:
    try:
        Path(root).mkdir(parents=True, exist_ok=True)
        library._write_atomic(Path(root) / FILE, json.dumps(data, ensure_ascii=False))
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


def add(root: Path, t: Track, playlist: str, slot: str, options: list[matcher.Candidate]) -> str:
    """Cria a pendência da faixa, ou acrescenta a playlist a que já existe (sem duplicar). `slot` é o
    nome planejado do arquivo nessa playlist. As opções ficam as da busca mais recente."""
    pid = track_key(t)

    def change(data: dict) -> None:
        items = data["items"]
        entry = items.get(pid)
        if entry is None:
            if len(items) >= MAX_PENDING:
                raise StoreFull("há pendências demais")
            entry = items[pid] = {
                "id": pid,
                "track": asdict(t),
                "playlists": [],
                "slots": {},
                "options": [],
                "created_at": time.time(),
                "error": "",
            }
        if playlist not in entry["playlists"]:
            entry["playlists"].append(playlist)
        entry.setdefault("slots", {})[playlist] = slot
        # muda a cada vez que ela entra nesta playlist: a conferência antes de tirá-la percebe
        entry.setdefault("added", {})[playlist] = secrets.token_hex(8)
        entry["options"] = [asdict(o) for o in options]

    _update(root, change)
    return pid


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
    """O vídeo que a pessoa já escolheu para essa faixa, se houver."""
    with _store_lock:
        hit = _view(root)["choices"].get(track_key(t))
    return hit["video_id"] if hit else None


def choices(root: Path) -> dict[str, str]:
    """Todas as escolhas já feitas (id da faixa -> vídeo), lidas uma vez para uma lista inteira."""
    with _store_lock:
        return {k: v["video_id"] for k, v in _view(root)["choices"].items()}


def with_choice(t: Track, known: dict[str, str]) -> Track:
    """A faixa com o vídeo que a pessoa já escolheu para ela (se houver e a faixa ainda não tem um).
    Vai em `audio_id`: só diz qual vídeo baixar, nunca vira código de identidade da gravação."""
    video_id = known.get(track_key(t))
    return replace(t, audio_id=video_id) if video_id and not (t.video_id or t.audio_id) else t


def set_choice(root: Path, t: Track, video_id: str) -> None:
    key = track_key(t)

    def change(data: dict) -> None:
        choices = data["choices"]
        choices.pop(key, None)
        choices[key] = {"video_id": video_id, "at": time.time()}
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


class ReviewQueue:
    """Baixa o que a pessoa escolheu, uma música por vez, em uma thread própria."""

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
    ) -> None:
        self._playlist_copies = playlist_copies  # False: sem link físico, só o .m3u8 (Android)
        self._root, self._bitrate, self._download, self._publish = root, bitrate, download, publish
        self._on_resolved, self._on_discarded, self._on_swapped = on_resolved, on_discarded, on_swapped
        self._fetch_audio = fetch_audio or downloader.fetch_audio
        # trocas de áudio (só em memória): id da música -> item. Entram na mesma fila das escolhas
        self._swaps: dict[str, dict] = {}
        self._last_progress = 0.0
        self._cv = threading.Condition()
        self._waiting: deque[tuple[Path, str, str]] = deque()
        self._queued: dict[tuple[Path, str], str] = {}  # (pasta, id) -> vídeo escolhido; inclui o atual
        self._current: tuple[Path, str] | None = None
        self._progress = 0.0
        self._closing = False
        self._worker: threading.Thread | None = None
        self._emit_lock = threading.Lock()
        self._last_emit = 0.0
        self._timer: threading.Timer | None = None

    # consultas

    def track(self, pid: str) -> Track | None:
        entry = get(self._root(), pid)
        return track_of(entry) if entry else None

    def items(self) -> list[dict]:
        root = Path(self._root())
        with self._cv:
            queued, current, progress = dict(self._queued), self._current, self._progress
            swaps = [self._swap_view(s) for s in self._swaps.values() if s["_root"] == root]
        return [*(self._view(e, queued, current, progress, root) for e in entries(root)), *swaps]

    @staticmethod
    def _swap_view(s: dict) -> dict:
        return {k: (list(v) if isinstance(v, list) else v) for k, v in s.items() if not k.startswith("_")}

    def has_swap(self, song_id: str) -> bool:
        with self._cv:
            return song_id in self._swaps and self._swaps[song_id]["_root"] == Path(self._root())

    @staticmethod
    def _view(entry: dict, queued: dict, current, progress: float, root: Path) -> dict:
        t = entry["track"]
        key = (root, entry["id"])
        if key in queued:
            state = DOWNLOADING if key == current else QUEUED
        else:
            state = ERROR if entry.get("error") else PENDING
        options = [
            {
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
            "progress": progress if state == DOWNLOADING else 0.0,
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
            self._queued[key] = video_id
            self._waiting.append((root, pid, video_id))
            if self._worker is None:
                self._worker = threading.Thread(target=self._run, name="review-queue", daemon=True)
                self._worker.start()
            self._cv.notify_all()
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
            self._queued[key] = video_id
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
            }
            self._waiting.append((root, SWAP + song_id, video_id))
            if self._worker is None:
                self._worker = threading.Thread(target=self._run, name="review-queue", daemon=True)
                self._worker.start()
            self._cv.notify_all()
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
        key = (root, pid)
        with self._cv:
            if self._current == key:
                raise Conflict("a música está sendo baixada agora")
            if key in self._queued:
                self._waiting = deque(w for w in self._waiting if (w[0], w[1]) != key)
                del self._queued[key]
                self._cv.notify_all()
        removed = remove(root, pid)
        if removed:
            if self._on_discarded:
                self._on_discarded(root, pid)
            self.notify()
        return removed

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
            if self._current == key:
                raise Conflict("a troca está sendo feita agora")
            if key in self._queued:
                self._waiting = deque(w for w in self._waiting if (w[0], w[1]) != key)
                del self._queued[key]
            removed = self._swaps.pop(song_id, None) is not None
            self._cv.notify_all()
        if removed:
            self.notify()
        return removed

    def close(self) -> None:
        """Para a fila de forma limpa: interrompe o download em andamento e descarta o que esperava.
        As pendências continuam no arquivo."""
        with self._cv:
            self._closing = True
            self._waiting.clear()
            self._cv.notify_all()
            worker = self._worker
        if worker is not None:
            worker.join(10)
        with self._emit_lock:
            timer, self._timer = self._timer, None
        if timer is not None:
            timer.cancel()
            self._flush()

    # trabalho

    def _run(self) -> None:
        while True:
            with self._cv:
                while not self._waiting and not self._closing:
                    self._cv.wait()
                if self._closing:
                    return
                root, pid, video_id = self._waiting.popleft()
                self._current, self._progress = (root, pid), 0.0
            self.notify()
            try:
                if pid.startswith(SWAP):
                    self._run_swap(root, pid.removeprefix(SWAP), video_id)
                else:
                    self._resolve(root, pid, video_id)
            except downloader.Cancelled:
                pass  # fechando: a pendência continua como estava
            except Exception:  # noqa: BLE001 — a pessoa vê a mensagem curta, nunca o erro interno
                if pid.startswith(SWAP):
                    self._swap_update(pid.removeprefix(SWAP), state=ERROR, error=MSG_ERROR, code="failed")
                else:
                    self._quiet_error(root, pid, MSG_ERROR)
            finally:
                with self._cv:
                    self._current = None
                    self._queued.pop((root, pid), None)
                    self._cv.notify_all()
                self.notify()

    def _swap_update(self, song_id: str, **changes) -> None:
        with self._cv:
            if song_id in self._swaps:
                self._swaps[song_id].update(changes)

    def _run_swap(self, root: Path, song_id: str, video_id: str) -> None:
        """Troca o áudio de uma música da biblioteca (ver swap.py). O resultado fica na lista até a pessoa
        tirar. Fechando o servidor, a troca em andamento para sem mudar nada e sai da lista."""
        with self._cv:
            item = self._swaps.get(song_id)
            if item is None:
                return
            name, track = item["_file"], item["_track"]
            item["state"], item["progress"] = DOWNLOADING, 0.0

        def on_progress(stage: str, fraction: float | None = None, speed: float | None = None) -> None:
            if stage == downloader.DOWNLOADING and fraction is not None:
                self._progress = fraction
                self._swap_update(song_id, progress=fraction)
                self.notify_progress()

        try:
            result = swap.run(
                root,
                name,
                video_id,
                self._fetch_audio,
                self._bitrate(),
                on_progress=on_progress,
                should_cancel=lambda: self._closing,
            )
        except swap.SwapError as e:
            self._swap_update(
                song_id, state=ERROR, error=e.message, code=e.code, backup_kept=e.backup_kept, progress=0.0
            )
            return
        except downloader.Cancelled:
            with self._cv:
                self._swaps.pop(song_id, None)
            raise
        with contextlib.suppress(StoreError):
            set_choice(root, track, video_id)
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
        self._trim_swaps()
        if self._on_swapped:
            with contextlib.suppress(Exception):  # a troca já deu certo: só um aviso falhou
                self._on_swapped(root, name)

    def _trim_swaps(self) -> None:
        """Só os últimos resultados ficam na lista (as trocas na fila ou em andamento nunca saem)."""
        with self._cv:
            finished = [k for k, s in self._swaps.items() if s["state"] in (DONE, ERROR)]
            for k in finished[: max(0, len(finished) - MAX_FINISHED_SWAPS)]:
                del self._swaps[k]

    def _resolve(self, root: Path, pid: str, video_id: str) -> None:
        swap.ensure_recovered(root)
        entry = get(root, pid)
        if entry is None:  # desistiu enquanto esperava
            return
        t = replace(track_of(entry), audio_id=video_id)
        folders = self._folders(root, entry)

        def on_progress(stage: str, fraction: float | None = None, speed: float | None = None) -> None:
            if stage == downloader.DOWNLOADING and fraction is not None:
                self._progress = fraction
                self.notify_progress()

        status, name = library.fetch(
            self._download,
            t,
            root,
            folders[0][1] if folders else None,
            self._bitrate(),
            copy=self._playlist_copies,
            on_progress=on_progress,
            should_cancel=lambda: self._closing,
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
                    if self._playlist_copies:
                        library.place(source, folder)
                    else:
                        with contextlib.suppress(OSError):
                            library.place(source, folder, copy=False)
                    library.add_to_playlist(folder, name, slots.get(playlist))
                    done.add(playlist)
            if remove_if_playlists(root, pid, list(current["playlists"])):
                break
        else:
            self._quiet_error(root, pid, MSG_ERROR)
            return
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

    def notify_progress(self) -> None:
        """Só o andamento da música que baixa (id, estado, progresso e erro), no máximo a cada EMIT_GAP:
        a lista inteira, com as opções, só vai quando ela muda."""
        with self._emit_lock:
            now = time.monotonic()
            if now - self._last_progress < EMIT_GAP:
                return
            self._last_progress = now
        with self._cv:
            current, progress = self._current, self._progress
        if current is not None:
            swapping = current[1].startswith(SWAP)
            with contextlib.suppress(Exception):
                self._publish(
                    "review_progress",
                    {
                        "type": "swap" if swapping else "review",
                        "id": current[1].removeprefix(SWAP),
                        "state": DOWNLOADING,
                        "progress": progress,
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
            self._publish("review", {"items": self.items()})
