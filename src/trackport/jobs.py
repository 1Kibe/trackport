"""Fila de downloads com estado por faixa, usada pela interface web.

Cada link vira um Job: a lista é resolvida, as faixas são baixadas em paralelo e cada
mudança de estado é publicada para quem estiver inscrito (a API repassa por SSE).

Pausar interrompe as faixas em andamento, que voltam para a fila e recomeçam ao continuar.
Cancelar interrompe tudo e marca o que faltava como cancelado.
"""

from __future__ import annotations

import concurrent.futures as cf
import contextlib
import os
import threading
import time
import uuid
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from pathlib import Path

from trackport import (
    datadir,
    deletion,
    downloader,
    library,
    listjob,
    lookahead,
    matcher,
    naming,
    origin,
    review,
    songlock,
    swap,
)
from trackport.errors import (
    LIST_CHANGED,
    LIST_UNREADABLE,
    MESSAGES,
    PLAYLIST_DELETING,
    PLAYLIST_EXISTS,
    PLAYLIST_NOT_SAVED,
    CodedError,
    code_of,
)
from trackport.models import Collection, Track
from trackport.slots import DownloadSlots
from trackport.sources import LIST_SOURCE, resolve, spotify, spotify_list
from trackport.sources.spotify_cache import FILE_NAME, TrackCache
from trackport.sources.spotify_reader import ListReader

# Estado de uma faixa
QUEUED, SEARCHING, DOWNLOADING, CONVERTING, TAGGING = (
    "queued",
    "searching",
    "downloading",
    "converting",
    "tagging",
)
DONE, SKIPPED, NOT_FOUND, FAILED, CANCELLED = "done", "skipped", "not_found", "failed", "cancelled"
# REVIEW: nenhum resultado é certo; a música não foi baixada e espera a escolha da pessoa (terminal)
REVIEW = "review"
# IGNORED: a pessoa mandou ignorar esta música; ela não é procurada nem baixada (terminal)
IGNORED = "ignored"
ACTIVE = {SEARCHING, DOWNLOADING, CONVERTING, TAGGING}
FINISHED = {DONE, SKIPPED, NOT_FOUND, FAILED, CANCELLED, REVIEW, IGNORED}

# Estado de um job
RESOLVING, RUNNING, PAUSED = "resolving", "running", "paused"
JOB_FINISHED = {DONE, FAILED, CANCELLED}

_RESULT = {
    downloader.OK: DONE,
    downloader.SKIPPED: SKIPPED,
    downloader.NOT_FOUND: NOT_FOUND,
    downloader.FAILED: FAILED,
}
MSG_SEARCH = "Não consegui buscar no YouTube Music"
MSG_SEARCH_SOUNDCLOUD = "Não consegui buscar no SoundCloud"
MSG_PREVIEW = "O SoundCloud só deu a prévia de 30 s do áudio escolhido. Escolha outro."
MSG_REVIEW_STORE = "Não consegui guardar essa música para conferir"
MSG_REVIEW_FULL = "Há músicas demais esperando a sua escolha"
MSG_REVIEW_PLACE = "A música foi baixada, mas não entrou nessa playlist"
MSG_ONLY_SONG = "Só dá para escolher onde guardar quando o link é de uma música."
MSG_NO_PLAYLIST = "Essa playlist não existe mais."
_EMIT_INTERVAL = 0.25  # segundos entre eventos de progresso da mesma faixa
_READING_EMIT_INTERVAL = 0.5  # segundos entre eventos de progresso da leitura de uma lista colada
_COVER_WORKERS = 6  # capas buscadas ao mesmo tempo quando a lista não traz (embed do Spotify)

Listener = Callable[[str, dict], None]


def _file_size(path: str | Path) -> int:
    """Bytes do arquivo, ou 0 se ele não está lá."""
    try:
        return os.stat(path).st_size
    except OSError:
        return 0


@dataclass(frozen=True)
class Dest:
    """Onde a pessoa mandou guardar a música de um link de uma música só. `folder` None: só em "Todas as
    músicas". `new`: a playlist ainda não existe e nasce com o download."""

    folder: Path | None = None
    new: bool = False


@dataclass
class TrackState:
    index: int
    title: str
    artist: str
    album: str
    duration: int
    cover_url: str
    status: str = QUEUED
    progress: float = 0.0  # 0..1 dentro da etapa de download
    speed: float | None = None  # bytes/s
    error: str = ""
    file: str = ""
    review_id: str = ""  # a pendência que esta faixa espera (vazio se não espera nenhuma)
    # resumo do áudio gravado no arquivo (sem caminhos do servidor); None se o arquivo não tem registro
    audio: dict | None = None


@dataclass
class Job:
    id: str
    link: str
    status: str = RESOLVING
    name: str = ""
    outdir: str = ""
    error: str = ""
    created_at: float = field(default_factory=time.time)
    started_at: float | None = None
    finished_at: float | None = None
    tracks: list[TrackState] = field(default_factory=list)
    removed: int = 0  # faixas tiradas da playlist porque saíram dela na origem
    error_code: str = ""  # código estável do erro (vazio se não houver): a interface escolhe o guia por ele
    # aviso (texto público e código estável), separado do erro: o job termina bem, mas algo ao redor das
    # músicas não deu certo (hoje, só `playlist_not_saved`). Vazios se não houver
    warning: str = ""
    warning_code: str = ""
    kind: str = "link"  # "link" ou "list" (lista colada)
    reading: dict | None = None  # lista colada: {done, total, waiting} enquanto lê as músicas; senão None
    unread: list[dict] = field(default_factory=list)  # músicas que não deu para ler: {id, link}
    ignored: dict = field(default_factory=lambda: {"duplicates": 0, "invalid": 0})
    # na playlist e não na lista (até remove-missing): para fora, só os nomes
    missing: listjob.Missing = field(default_factory=listjob.Missing)
    # só do servidor, nunca vão para fora: os ids da lista (para "tentar de novo"), a pasta de
    # biblioteca do início do job e a foto da playlist ao fim dele (para conferir antes de tirar músicas)
    ids: list[str] = field(default_factory=list, repr=False)
    root: str = field(default="", repr=False)
    existed: bool = field(default=False, repr=False)  # a playlist já existia quando a lista foi colada
    snapshot: tuple | None = field(default=None, repr=False)
    # bytes de cada arquivo pronto (índice da faixa -> tamanho), lidos uma vez quando ele fica pronto e de
    # novo depois de uma escolha ou troca de áudio: o resumo sai a cada evento e não pode olhar o disco
    sizes: dict[int, int] = field(default_factory=dict, repr=False)
    # as faixas da lista, na ordem de `tracks` (só do servidor): a não encontrada vira pendência com elas
    sources: list[Track] = field(default_factory=list, repr=False)
    dest: Dest | None = field(default=None, repr=False)  # só de um link de uma música (None: como sempre)

    @property
    def playlist(self) -> Path | None:
        """A pasta da playlist deste job; None se a música vai só para "Todas as músicas"."""
        if self.dest is not None:
            return self.dest.folder
        return Path(self.outdir) if self.outdir else None

    def summary(self) -> dict:
        counts = {s: 0 for s in (QUEUED, *ACTIVE, *FINISHED)}
        for t in self.tracks:
            counts[t.status] += 1
        total = len(self.tracks)
        finished = sum(counts[s] for s in FINISHED)
        partial = sum(t.progress for t in self.tracks if t.status == DOWNLOADING)
        partial += sum(1.0 for t in self.tracks if t.status in (CONVERTING, TAGGING))
        end = self.finished_at or time.time()
        elapsed = end - self.started_at if self.started_at else 0.0
        eta = None
        if self.status == RUNNING and finished and finished < total:
            eta = elapsed / finished * (total - finished)
        return {
            "total": total,
            "done": counts[DONE] + counts[SKIPPED],
            "not_found": counts[NOT_FOUND],
            "review": counts[REVIEW],
            "ignored": counts[IGNORED],
            "failed": counts[FAILED],
            "cancelled": counts[CANCELLED],
            "active": sum(counts[s] for s in ACTIVE),
            "queued": counts[QUEUED],
            # faixas canceladas não contam como avanço: um job cancelado mostra quanto foi baixado
            "progress": (finished - counts[CANCELLED] + partial) / total if total else 0.0,
            "elapsed": elapsed,
            "eta": eta,
            "speed": sum(t.speed or 0 for t in self.tracks if t.status == DOWNLOADING),
            "size": sum(self.sizes.values()),
        }

    def to_dict(self, tracks: bool = True) -> dict:
        data = {
            "id": self.id,
            "link": self.link,
            "status": self.status,
            "name": self.name,
            "outdir": self.outdir,
            "error": self.error,
            "error_code": self.error_code,
            "warning": self.warning,
            "warning_code": self.warning_code,
            "kind": self.kind,
            "reading": dict(self.reading) if self.reading is not None else None,
            "unread": [dict(u) for u in self.unread],
            "ignored": dict(self.ignored),
            "missing": self.missing.names(),
            "created_at": self.created_at,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "removed": self.removed,
            # link de uma música com o lugar escolhido: "" se ela fica só em "Todas as músicas"
            "dest": None if self.dest is None else (self.dest.folder.name if self.dest.folder else ""),
            "summary": self.summary(),
        }
        if tracks:
            data["tracks"] = [asdict(t) for t in self.tracks]
        return data


class _Slots:
    """O nome planejado de cada faixa da lista, calculado só se alguma precisar (olha o disco)."""

    def __init__(self, tracks: list[Track], lib: Path, folder: Path) -> None:
        self._args = (tracks, lib, folder)
        self._names: list[str] | None = None
        self._lock = threading.Lock()

    def name(self, index: int) -> str:
        with self._lock:
            if self._names is None:
                self._names = naming.plan_names(*self._args)
            return self._names[index]


class _Control:
    def __init__(self) -> None:
        self.cancelled = False
        self.paused = False
        self.failed = False  # o job parou num erro: o que roda à parte (as capas) também para
        self.resumed = threading.Event()
        self.resumed.set()
        self.thread: threading.Thread | None = None

    def interrupted(self) -> bool:
        return self.cancelled or self.paused


class JobManager:
    def __init__(
        self,
        out_root: Path,
        *,
        bitrate: str = "0",
        workers: int = 4,
        resolver: Callable[..., Collection] = resolve,
        download: Callable[..., tuple[str, str]] = downloader.download,
        cover: Callable[[str], str] = spotify.cover,
        playlist_copies: bool = True,
        fetch_audio: Callable[..., tuple[Path | None, dict]] = downloader.fetch_audio,
        list_reader: ListReader | None = None,
        data_dir: Path | None = None,
        clock: Callable[[], float] = time.monotonic,
        search_workers: int | None = None,
    ) -> None:
        self.out_root = Path(out_root)
        self.bitrate = bitrate
        # False: sem link físico, a faixa entra na playlist só pelo .m3u8 (sem cópia)
        self.playlist_copies = playlist_copies
        self.workers = max(1, workers)
        # limite único de downloads de áudio ao mesmo tempo: playlists, escolhas e trocas dividem estas vagas
        self.slots = DownloadSlots(self.workers)
        # playlists sendo excluídas agora: os downloads delas recusam; enquanto músicas saem de "Todas as
        # músicas", os que começariam esperam
        self.deleting = deletion.Marks()
        self._resolve = resolver
        self._download = download
        # busca adiantada (lookahead.py): só com o download de verdade, que aceita a função de busca pronta
        if search_workers is None:
            search_workers = lookahead.WORKERS if download is downloader.download else 0
        self.search_workers = max(0, search_workers)
        # somando todos os downloads: várias playlists não multiplicam os pedidos ao YouTube Music. A mesma
        # fila das vagas de download: em ordem de chegada, alternando entre os downloads, e cancelável
        self._searching = DownloadSlots(max(1, self.search_workers))
        self._cover = cover
        self._clock = clock
        # lista colada: o cache das músicas lidas fica na pasta de dados (ou em outra, no Android)
        self._data_dir = Path(data_dir) if data_dir is not None else None
        self._reader = list_reader
        # escolhas da pessoa para as músicas sem resultado certo (baixadas uma por vez, em fila própria)
        self.review = review.ReviewQueue(
            lambda: self.out_root,
            lambda: self.bitrate,
            download,
            self.publish,
            on_resolved=self._review_resolved,
            on_discarded=self._review_discarded,
            fetch_audio=fetch_audio,
            playlist_copies=playlist_copies,
            on_swapped=self._audio_swapped,
            on_ignored=self._review_ignored,
            slots=self.slots,
            marks=self.deleting,
        )
        self._jobs: dict[str, Job] = {}
        self._controls: dict[str, _Control] = {}
        self._listeners: list[Listener] = []
        self._lock = threading.RLock()

    def resolve(self, link: str) -> Collection:
        return self._resolve(link)

    # ───────────── eventos ─────────────

    def subscribe(self, listener: Listener) -> Callable[[], None]:
        with self._lock:
            self._listeners.append(listener)

        def unsubscribe() -> None:
            with self._lock, contextlib.suppress(ValueError):
                self._listeners.remove(listener)

        return unsubscribe

    def _emit(self, event: str, data: dict) -> None:
        with self._lock:
            listeners = list(self._listeners)
        for listener in listeners:
            with contextlib.suppress(Exception):  # um ouvinte com problema não derruba o download
                listener(event, data)

    def _review_resolved(self, root: Path, pid: str, name: str) -> None:
        """A escolha terminou: as faixas dos jobs dessa biblioteca que esperavam essa pendência ficam
        prontas."""
        self._review_finish(root, pid, DONE, name)

    def _review_discarded(self, root: Path, pid: str) -> None:
        self._review_finish(root, pid, CANCELLED, None)

    def _review_ignored(self, root: Path, pid: str, ignored: bool) -> None:
        """A pessoa ignorou essa música (ou voltou atrás): as faixas dos jobs dessa biblioteca acompanham."""
        before, after = (REVIEW, IGNORED) if ignored else (IGNORED, REVIEW)
        touched: list[tuple[Job, TrackState]] = []
        with self._lock:
            for job in self._jobs.values():
                if not self._in_root(job, root):
                    continue
                for state in job.tracks:
                    if state.review_id == pid and state.status == before:
                        state.status, state.progress = after, 0.0
                        touched.append((job, state))
        for job, state in touched:
            self._emit_track(job, state)
        for job in {id(j): j for j, _ in touched}.values():
            self._emit_job(job)

    @staticmethod
    def _in_root(job: Job, root: Path) -> bool:
        """A pasta do job está direto na biblioteca `root` (outra biblioteca pode ter a mesma pendência)."""
        if not job.outdir:
            return False
        return naming.name_key(os.path.abspath(Path(job.outdir).parent)) == naming.name_key(
            os.path.abspath(root)
        )

    def _review_finish(self, root: Path, pid: str, status: str, name: str | None) -> None:
        touched: list[tuple[Job, TrackState]] = []
        with self._lock:
            for job in self._jobs.values():
                if not self._in_root(job, root):
                    continue
                for state in job.tracks:
                    if state.review_id != pid or state.status != REVIEW:
                        continue
                    if name:
                        mp3 = Path(job.outdir) / f"{name}.mp3"
                        # sem link físico (Android), a faixa está só no .m3u8 e em "Todas as músicas"
                        arrived = (not mp3.is_symlink() and mp3.is_file()) or f"{name}.mp3" in {
                            p.name for p in library.members(Path(job.outdir), root)
                        }
                        if not arrived:  # não chegou à playlist desse job
                            state.status, state.review_id = FAILED, ""
                            state.error = MSG_REVIEW_PLACE
                            state.progress = 0.0
                        else:
                            state.status, state.progress = DONE, 1.0
                            state.file, state.error = str(mp3), ""
                            state.audio = origin.audio_summary(mp3)
                            job.sizes[state.index] = _file_size(mp3)
                    else:
                        state.status, state.progress = status, 0.0
                    touched.append((job, state))
        for job, state in touched:
            self._emit_track(job, state)
        for job in {id(j): j for j, _ in touched}.values():
            self._emit_job(job)

    def _audio_swapped(self, root: Path, name: str) -> None:
        """A troca de áudio mudou o arquivo `name` (com .mp3): os jobs dessa biblioteca que o têm leem o
        tamanho de novo."""
        key = naming.name_key(name)
        touched: list[Job] = []
        with self._lock:
            for job in self._jobs.values():
                if not self._in_root(job, root):
                    continue
                changed = [s for s in job.tracks if s.file and naming.name_key(Path(s.file).name) == key]
                for state in changed:
                    job.sizes[state.index] = _file_size(state.file)
                if changed:
                    touched.append(job)
        for job in touched:
            self._emit_job(job)

    def close(self) -> None:
        """Para a fila de escolhas de forma limpa (as pendências continuam guardadas)."""
        self.review.close()

    def busy(self) -> bool:
        """Há download em andamento: playlist sendo lida ou baixada, ou música (escolha, troca) com vaga ou
        esperando uma. Um job pausado não conta. No Android, enquanto for verdade, o app fica em primeiro
        plano para o sistema não encerrá-lo com a tela apagada."""
        with self._lock:
            if any(j.status in (RESOLVING, RUNNING) for j in self._jobs.values()):
                return True
        return bool(self.slots.in_use or self.slots.waiting)

    def recover(self) -> list[str]:
        """Na abertura: desfaz uma troca de áudio interrompida no meio (só nas cópias que ainda têm exatamente
        o áudio novo daquela troca; nunca recria uma música apagada) e termina a limpeza do áudio antigo que
        parou no meio, se tudo ainda conferir."""
        return swap.recover_now(self.out_root)

    def publish(self, event: str, data: dict) -> None:
        """Publica um evento que não é de download (ex.: mudou uma configuração)."""
        self._emit(event, data)

    def _emit_job(self, job: Job, tracks: bool = False) -> None:
        with self._lock:
            data = job.to_dict(tracks=tracks)
        self._emit("job", data)

    def _emit_track(self, job: Job, state: TrackState) -> None:
        with self._lock:
            data = {"job_id": job.id, "track": asdict(state), "summary": job.summary(), "status": job.status}
        self._emit("track", data)

    # ───────────── consultas ─────────────

    def get(self, job_id: str) -> Job | None:
        with self._lock:
            return self._jobs.get(job_id)

    def snapshot(self, job_id: str) -> dict | None:
        with self._lock:
            job = self._jobs.get(job_id)
            return job.to_dict() if job else None

    def list_jobs(self) -> list[dict]:
        with self._lock:
            return [j.to_dict(tracks=False) for j in sorted(self._jobs.values(), key=lambda j: -j.created_at)]

    def wait(self, job_id: str, timeout: float | None = None) -> bool:
        """Espera o job terminar (para testes e uso programático)."""
        ctrl = self._controls.get(job_id)
        if ctrl and ctrl.thread:
            ctrl.thread.join(timeout)
            return not ctrl.thread.is_alive()
        return True

    # ───────────── ações ─────────────

    def create(
        self,
        link: str,
        collection: Collection | None = None,
        remove_missing: bool = False,
    ) -> Job:
        """collection: lista já lida (a conferência da playlist acabou de ler, não precisa de novo).
        remove_missing: tira da pasta da playlist as faixas que saíram dela na origem."""
        job = self.create_unless_busy(link, None, collection, remove_missing)
        assert job is not None
        return job

    def _playlist_busy(self, folder: Path | None, link: str = "") -> bool:
        """Chamado com a trava dos jobs. Um job que ainda não terminou usa a pasta (pelo nome, sem diferenciar
        maiúsculas nem acentos) ou, antes de saber a pasta, lê o mesmo link."""
        key = naming.name_key(folder.name) if folder is not None else None
        if folder is not None and self.deleting.blocks(folder):
            return True
        return any(
            j.status not in JOB_FINISHED
            and (
                (key is not None and j.outdir and naming.name_key(Path(j.outdir).name) == key)
                or (link and j.kind == "link" and j.link == link)
            )
            for j in self._jobs.values()
        )

    def deletion_busy(self, folder: Path, *, wide: bool) -> bool:
        """Algo impede excluir a playlist `folder` agora? `wide` (a opção que tira músicas de "Todas as
        músicas"): qualquer download que não terminou; senão, só os desta playlist."""
        key = naming.name_key(Path(folder).name)
        with self._lock:
            return any(
                j.status not in JOB_FINISHED
                and (wide or (j.outdir and naming.name_key(Path(j.outdir).name) == key))
                for j in self._jobs.values()
            )

    def review_left(self, root: Path, outdir: Path, pids: set[str] | frozenset[str]) -> None:
        """Essas pendências saíram da playlist `outdir` (excluída, por exemplo)."""
        if pids:
            self._review_left(Path(root), Path(outdir), frozenset(pids))

    def choose_not_found(self, job_id: str, index: int) -> str | None:
        """A faixa "não encontrada" do job vira uma pendência sem opções, para a pessoa escolher o áudio
        (busca e link colado, na mesma janela das que esperam escolha). Devolve o id da pendência; None se
        o job ou a faixa não existe, se ela não está "não encontrada" ou se a pasta das músicas mudou desde
        o job. review.StoreError se a pendência não pôde ser guardada."""
        root = Path(self.out_root)
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None or not self._in_root(job, root) or not 0 <= index < len(job.sources):
                return None
            if index >= len(job.tracks) or job.tracks[index].status != NOT_FOUND:
                return None
            sources, outdir, dest = list(job.sources), Path(job.outdir), job.dest
        track = sources[index]
        slot = naming.plan_names(sources, library.all_songs_dir(root), outdir)[index]
        if dest is not None and dest.new:  # a playlist nova saiu vazia do download: nasce para esperar
            library.create_playlist(outdir)
        playlist = None if dest is not None and dest.folder is None else outdir.name
        pid = review.add(root, track, playlist, slot, None, by_hand=dest is not None)
        with self._lock:
            state = job.tracks[index]
            changed = state.status == NOT_FOUND
            if changed:
                state.status, state.review_id, state.error = REVIEW, pid, ""
        if changed:
            self._emit_track(job, state)
            self._emit_job(job)
        self.review.notify()
        return pid

    def playlist_busy(self, folder: Path, link: str = "") -> bool:
        """Já há download rodando (ou esperando) dessa playlist? Só olha a lista de jobs: não espera trava
        nenhuma."""
        with self._lock:
            return self._playlist_busy(folder, link)

    def create_unless_busy(
        self,
        link: str,
        busy_folder: Path | None,
        collection: Collection | None = None,
        remove_missing: bool = False,
        check_link: bool = False,
        dest: Dest | None = None,
    ) -> Job | None:
        """Como `create`, mas com `busy_folder` (a pasta da playlist) a conferência de "já há download dela" e
        o registro do job acontecem juntos, sem brecha: None se ela já está em uso. `check_link`: sem pasta
        ainda, confere só pelo link. `dest`: onde guardar a música de um link de uma música só."""
        job = Job(id=uuid.uuid4().hex[:12], link=link, dest=dest)
        ctrl = _Control()
        with self._lock:
            if (busy_folder is not None or check_link) and self._playlist_busy(busy_folder, link):
                return None
            self._jobs[job.id] = job
            self._controls[job.id] = ctrl
        self._start(job, ctrl, self._run, collection, remove_missing)
        return job

    def pause(self, job_id: str) -> bool:
        with self._lock:
            job, ctrl = self._jobs.get(job_id), self._controls.get(job_id)
            reading = job is not None and job.kind == "list" and job.status == RESOLVING
            if not job or not ctrl or (job.status != RUNNING and not reading):
                return False
            ctrl.paused = True
            ctrl.resumed.clear()
            job.status = PAUSED
        self._emit_job(job)
        return True

    def resume(self, job_id: str) -> bool:
        with self._lock:
            job, ctrl = self._jobs.get(job_id), self._controls.get(job_id)
            if not job or not ctrl or job.status != PAUSED:
                return False
            ctrl.paused = False
            job.status = RESOLVING if job.reading is not None else RUNNING  # ainda lendo a lista colada
            ctrl.resumed.set()
        self._emit_job(job)
        return True

    def cancel(self, job_id: str) -> bool:
        with self._lock:
            job, ctrl = self._jobs.get(job_id), self._controls.get(job_id)
            if not job or not ctrl or job.status in JOB_FINISHED:
                return False
            ctrl.cancelled = True
            ctrl.resumed.set()  # libera quem estava esperando a pausa
        return True

    def remove(self, job_id: str) -> bool:
        """Tira da lista um job que já terminou (os arquivos ficam no disco)."""
        with self._lock:
            job = self._jobs.get(job_id)
            if not job or job.status not in JOB_FINISHED:
                return False
            del self._jobs[job_id]
            self._controls.pop(job_id, None)
        self._emit("removed", {"id": job_id})
        return True

    def create_list(
        self, name: str, ids: list[str], *, ignored: dict | None = None, update: bool = False
    ) -> Job:
        """Job de lista colada: lê as músicas pelos ids (páginas públicas, sem credenciais) e baixa.
        update: a playlist pode já existir; sem ele, um nome que já existe é 409 `playlist_exists`.
        O texto colado não chega até aqui: só os ids."""
        name = name.strip()
        root = Path(self.out_root)
        # nome de pasta escondida: some da Biblioteca e pode ser uma das pastas internas do TrackPort
        hidden = name.startswith(".") or library.playlist_dir(root, name).name.startswith(".")
        if not name or hidden or not ids or not all(spotify_list.is_valid_id(i) for i in ids):
            raise ValueError("lista inválida")
        job = Job(id=uuid.uuid4().hex[:12], link=LIST_SOURCE, kind="list", name=name)
        job.ids, job.root = list(ids), str(root)
        counts = ignored or {}
        job.ignored = {
            "duplicates": int(counts.get("duplicates", 0)),
            "invalid": int(counts.get("invalid", 0)),
        }
        job.reading = {"done": 0, "total": len(ids), "waiting": True}
        ctrl = _Control()
        # o disco é lido fora da trava geral (uma pasta lenta não segura a API inteira); dentro dela, a
        # conferência dos jobs: duas listas novas com o mesmo nome, coladas juntas, não começam as duas
        found = library.find_playlist(root, name)
        folder = found or library.playlist_dir(root, name)
        key = naming.name_key(folder.name)
        real = found is not None and found.is_dir() and not found.is_symlink()
        if found is not None and not (update and real):
            raise CodedError(PLAYLIST_EXISTS, status=409)
        with self._lock:
            if self.deleting.blocks(folder):
                raise CodedError(PLAYLIST_DELETING, status=409)
            busy = any(
                j.outdir and j.status not in JOB_FINISHED and naming.name_key(Path(j.outdir).name) == key
                for j in self._jobs.values()
            )
            if busy and not update:
                raise CodedError(PLAYLIST_EXISTS, status=409)
            job.outdir, job.existed = str(folder), found is not None
            self._jobs[job.id] = job
            self._controls[job.id] = ctrl
        self._start(job, ctrl, self._run_list)
        return job

    def retry(self, job_id: str) -> Job | None:
        """Outro job com a mesma lista, como atualização, para as músicas que não deu para ler.
        None se o job não for de lista, não tiver terminado ou não tiver músicas não lidas."""
        with self._lock:
            job = self._jobs.get(job_id)
            if not job or job.kind != "list" or job.status not in JOB_FINISHED or not job.unread:
                return None
            name, ids, ignored = job.name, list(job.ids), dict(job.ignored)
        return self.create_list(name, ids, ignored=ignored, update=True)

    def remove_missing(self, job_id: str) -> int | None:
        """Tira da playlist só as músicas de `missing` (continuam em "Todas as músicas"). Devolve quantas
        saíram de verdade, ou None se o job não for de lista terminado e não cancelado. As que não puderam
        sair (em uso, por exemplo) continuam em `missing`, para tentar de novo. CodedError `list_changed`,
        sem mudar nada, se a playlist mudou desde o fim do job (outro job, ou a pessoa) ou se não dá para
        saber, porque algo não pôde ser lido antes ou agora: nos dois casos, atualizar de novo resolve. A
        conferência compara uma foto do conteúdo, e conferir e tirar acontecem juntos, com a trava da
        playlist."""
        with self._lock:
            job = self._jobs.get(job_id)
            if not job or job.kind != "list" or job.status != DONE:
                return None
            if job.snapshot is None and not job.missing:  # o fim do job não chegou a conferir a playlist
                return None
            outdir, root = Path(job.outdir), Path(job.root)
        with library.playlist_lock(outdir):
            # só agora os dados do job: dois cliques quase juntos passam um de cada vez, e o segundo já
            # encontra a lista vazia e a foto nova que o primeiro deixou
            with self._lock:
                missing, expected = job.missing, job.snapshot
            if not missing:
                return 0
            current = listjob.photo(outdir, root)
            if current is None or current != expected:
                raise CodedError(LIST_CHANGED, status=409)
            try:
                removal = listjob.remove(outdir, root, missing, self.review)
            except (OSError, review.Changed):  # deixou de dar para ler, ou uma pendência mudou: nada saiu
                raise CodedError(LIST_CHANGED, status=409) from None
            snapshot = listjob.photo(outdir, root)
            with self._lock:
                job.missing, job.snapshot = removal.left, snapshot
                job.removed += removal.count
                if not removal.saved:
                    self._warn_not_saved(job)
        if removal.gone:
            self._review_left(root, outdir, removal.gone)
        self._emit_job(job)
        return removal.count

    def _review_left(self, root: Path, outdir: Path, pids: frozenset[str]) -> None:
        """Essas pendências saíram desta playlist: as faixas que as esperavam nos jobs dela ficam canceladas
        (nada foi baixado)."""
        folder = naming.name_key(os.path.abspath(outdir))
        touched: list[tuple[Job, TrackState]] = []
        with self._lock:
            for job in self._jobs.values():
                if not job.outdir or naming.name_key(os.path.abspath(job.outdir)) != folder:
                    continue
                for state in job.tracks:
                    if state.review_id in pids and state.status == REVIEW:
                        state.status, state.progress = CANCELLED, 0.0
                        touched.append((job, state))
        for job, state in touched:
            self._emit_track(job, state)
        for job in {id(j): j for j, _ in touched}.values():
            self._emit_job(job)

    @staticmethod
    def _warn_not_saved(job: Job) -> None:
        """As músicas estão na pasta, mas a ordem ou os dados da playlist não foram salvos. Chamado com a
        trava dos jobs."""
        job.warning_code, job.warning = PLAYLIST_NOT_SAVED, MESSAGES[PLAYLIST_NOT_SAVED]

    # ───────────── execução ─────────────

    def _start(self, job: Job, ctrl: _Control, run: Callable[..., None], *args) -> None:
        """Roda `run(job, ctrl, *args)` na thread do job. Um erro inesperado, em qualquer ponto (até ao
        começar a thread), também termina o job."""

        def work() -> None:
            try:
                run(job, ctrl, *args)
            except Exception as e:  # noqa: BLE001 — a tela precisa saber que o job acabou
                self._fail(job, ctrl, e)

        thread = threading.Thread(target=work, name=f"job-{job.id}", daemon=True)
        ctrl.thread = thread
        self._emit_job(job)
        try:
            thread.start()
        except RuntimeError as e:  # o sistema não deu outra thread
            ctrl.thread = None
            self._fail(job, ctrl, e)

    def _fail(
        self, job: Job, ctrl: _Control, error: Exception, message: str = "Não consegui terminar"
    ) -> None:
        """O estado final depois de um erro inesperado: do erro, só o tipo aparece (o texto pode ter
        caminhos). O que já foi baixado fica onde está, e a playlist não é gravada."""
        ctrl.failed = True
        with self._lock:
            if job.status not in JOB_FINISHED:
                job.status, job.finished_at = CANCELLED if ctrl.cancelled else FAILED, time.time()
                if job.status == FAILED:
                    job.error = f"{message}: {error.__class__.__name__}"
            job.reading = None
            for state in job.tracks:
                if state.status not in FINISHED:
                    state.status, state.progress, state.speed = job.status, 0.0, None
        self._emit_job(job, tracks=True)

    def _list_reader(self) -> ListReader:
        with self._lock:
            if self._reader is None:
                folder = self._data_dir if self._data_dir is not None else datadir.data_dir()
                self._reader = ListReader(TrackCache(folder / FILE_NAME))
            return self._reader

    def _run_list(self, job: Job, ctrl: _Control) -> None:
        """Lista colada: lê as músicas (esperando a vez, se outra lista estiver lendo) e segue como
        qualquer job. Cancelar ou falhar antes de ler algo não mexe na playlist."""
        last = {"at": 0.0, "waiting": True}

        def progress(done: int, total: int, waiting: bool) -> None:
            now = self._clock()
            with self._lock:
                job.reading = {"done": done, "total": total, "waiting": waiting}
                due = (
                    waiting != last["waiting"] or done >= total or now - last["at"] >= _READING_EMIT_INTERVAL
                )
                if due:
                    last["at"], last["waiting"] = now, waiting
            if due:
                self._emit_job(job)

        try:
            result = self._list_reader().read(job.ids, ctrl, progress)
        except Exception as e:  # noqa: BLE001 — erro inesperado: o texto não sai, só o tipo
            self._fail(job, ctrl, e, "Não consegui ler a lista")
            return
        unread = [{"id": i, "link": spotify_list.track_url(i)} for i in result.unread]
        tracks = result.ordered(job.ids)
        with self._lock:
            job.reading, job.unread = None, unread
            if result.cancelled:
                job.status, job.finished_at, job.unread = CANCELLED, time.time(), []
            elif not tracks:
                job.status, job.finished_at = FAILED, time.time()
                job.error, job.error_code = MESSAGES[LIST_UNREADABLE], LIST_UNREADABLE
        if result.cancelled or not tracks:
            self._emit_job(job)
            return
        self._execute(job, ctrl, Collection(job.name, tracks))

    def _run(
        self,
        job: Job,
        ctrl: _Control,
        collection: Collection | None = None,
        remove_missing: bool = False,
    ) -> None:
        try:
            col = collection or self.resolve(job.link)
        except Exception as e:  # noqa: BLE001 — erro de link/rede vira estado do job
            with self._lock:
                job.status, job.error, job.finished_at = FAILED, str(e) or e.__class__.__name__, time.time()
                job.error_code = code_of(e)
            self._emit_job(job)
            return
        if job.dest is not None and not col.single:
            with self._lock:
                job.name, job.status, job.finished_at = col.name, FAILED, time.time()
                job.error = MSG_ONLY_SONG
            self._emit_job(job)
            return
        if col.single:  # pediu esta música de propósito: se estava ignorada, volta a valer
            with contextlib.suppress(review.StoreError):
                self.review.restore(review.track_key(col.tracks[0]))
        self._execute(job, ctrl, col, remove_missing)

    def _wait_deletion(self, job: Job, ctrl: _Control, outdir: Path, name: str) -> bool:
        """Antes de começar a baixar: se a playlist está sendo excluída, o job falha sem criar nada; enquanto
        músicas saem de "Todas as músicas", ele espera (e pode ser cancelado). A conferência e o registro da
        pasta acontecem juntos, com a trava dos jobs: a exclusão põe a marca e só depois olha os jobs, então
        um dos dois sempre vê o outro."""
        while True:
            with self._lock:
                blocked = self.deleting.blocks(outdir)
                if blocked:
                    job.name, job.status, job.finished_at = name, FAILED, time.time()
                    job.error, job.error_code = MESSAGES[PLAYLIST_DELETING], PLAYLIST_DELETING
                    job.tracks = []
                elif not self.deleting.wide():
                    job.outdir = str(outdir)
                    return True
            if blocked:
                self._emit_job(job, tracks=True)
                return False
            try:
                self.deleting.wait_wide(lambda: ctrl.cancelled)
            except downloader.Cancelled:
                with self._lock:
                    job.name, job.status, job.finished_at = name, CANCELLED, time.time()
                    job.tracks = []
                self._emit_job(job, tracks=True)
                return False

    def _execute(self, job: Job, ctrl: _Control, col: Collection, remove_missing: bool = False) -> None:
        """Baixa as faixas da lista já lida e escreve a playlist (link e lista colada)."""
        listed = job.kind == "list"
        # a pasta pode mudar pela interface; o job segue na de quando começou
        root = Path(job.root) if listed else Path(self.out_root)
        swap.ensure_recovered(root)  # uma troca de áudio interrompida é desfeita antes de qualquer download
        outdir = Path(job.outdir) if listed else library.playlist_dir(root, col.name)
        if job.dest is not None:
            outdir = job.dest.folder or library.all_songs_dir(root)
        created = False
        if not self._wait_deletion(job, ctrl, outdir, col.name):
            return
        with self._lock:
            job.name = col.name
            job.outdir = str(outdir)
            job.tracks = [
                TrackState(i, t.title, t.artist, t.album, t.duration, t.cover_url)
                for i, t in enumerate(col.tracks)
            ]
            job.sources = list(col.tracks)
            job.started_at = time.time()
            if job.status == RESOLVING:
                job.status = PAUSED if ctrl.paused else RUNNING
        self._emit_job(job, tracks=True)
        threading.Thread(
            target=self._fill_covers,
            args=(job, ctrl, col.tracks, (library.all_songs_dir(root), outdir) if listed else None),
            name=f"covers-{job.id}",
            daemon=True,
        ).start()
        if not ctrl.cancelled:
            try:
                if job.dest is not None and job.dest.new:
                    library.create_playlist(outdir)
                elif job.dest is not None and job.dest.folder is not None and not outdir.is_dir():
                    raise FileNotFoundError(0, MSG_NO_PLAYLIST)  # excluída agora há pouco: não é recriada
                outdir.mkdir(parents=True, exist_ok=True)
                library.all_songs_dir(root).mkdir(parents=True, exist_ok=True)
            except OSError as e:
                with self._lock:
                    for state in job.tracks:
                        state.status, state.error = FAILED, "pasta de saída"
                    job.status, job.finished_at = FAILED, time.time()
                    job.error = f"Não consegui criar a pasta {outdir}: {e.strerror or e}"
                self._emit_job(job, tracks=True)
                return
            created = True
            library.cleanup_temp(root)  # sobras de downloads interrompidos há mais de um dia
            if remove_missing:
                # conferir e tirar com a trava da playlist, e nunca com a dos jobs (playlist, depois jobs)
                with library.playlist_lock(outdir):
                    gone = library.compare(outdir, col, root)["removed"]
                    removed = library.remove_from_playlist(outdir, root, gone)
                with self._lock:
                    job.removed = removed
                self._emit_job(job)
            choices, ignored = review.choices(root), frozenset(review.ignored(root))
            slots = _Slots(col.tracks, library.all_songs_dir(root), outdir)
            searches = None
            if self.search_workers:
                searches = cf.ThreadPoolExecutor(self.search_workers, thread_name_prefix=f"busca-{job.id}")
            ahead = searches and self._lookahead(
                searches, ctrl, col.tracks, choices, outdir, root, slots, ignored
            )
            # com busca adiantada há mais threads que vagas: quem espera a própria busca não deixa vaga
            # parada (o limite de downloads continua sendo o das vagas)
            pool = cf.ThreadPoolExecutor(
                max_workers=self.workers + self.search_workers, thread_name_prefix=f"dl-{job.id}"
            )
            try:
                futures = [
                    pool.submit(
                        self._run_track, job, ctrl, t, i, outdir, root, choices, slots, ahead, ignored
                    )
                    for i, t in enumerate(col.tracks)
                ]
                cf.wait(futures)
            finally:
                # num erro, os que nem começaram são descartados e os que já baixam terminam como sempre
                # (pausar e cancelar ainda valem): nenhuma thread fica para trás
                pool.shutdown(wait=True, cancel_futures=True)
                if searches:
                    ahead.close()
                    searches.shutdown(wait=False, cancel_futures=True)
            with self._lock:
                for state, future in zip(job.tracks, futures, strict=True):
                    error = future.exception()
                    if error is not None and state.status not in FINISHED:
                        # só essa faixa falha, e não vira cancelada
                        state.status, state.error = FAILED, error.__class__.__name__
                        state.progress, state.speed = 0.0, None
        with self._lock:
            for state in job.tracks:
                if state.status not in FINISHED:
                    state.status = CANCELLED
            job.status = CANCELLED if ctrl.cancelled else DONE
            job.finished_at = time.time()
        # os MP3 já estão na pasta: não conseguir salvar a playlist vira um aviso, e o job termina do mesmo
        # jeito. Cancelado antes de criar a pasta, não há o que salvar
        saved = not created or job.dest is not None  # com destino, a música já entrou na lista
        with contextlib.suppress(Exception):
            if job.dest is not None:
                if job.dest.new and all(s.status != REVIEW for s in job.tracks):
                    library.drop_if_empty(outdir)  # a música não veio: a playlist nova não fica vazia
            elif outdir.is_dir():
                saved = False
                # com a trava da playlist: uma escolha que termina enquanto isto roda entra antes (e é
                # vista aqui) ou depois (e se insere na lista que gravamos), nunca no meio
                with library.playlist_lock(outdir):
                    saved = self._write_playlist_files(job, col, outdir, root)
        if not saved:
            with self._lock:
                self._warn_not_saved(job)
        self._emit_job(job, tracks=True)

    def _write_playlist_files(self, job: Job, col: Collection, outdir: Path, root: Path) -> bool:
        """Grava a lista .m3u8 e o .trackport.json da playlist; False se algum dos dois não foi salvo.
        Chamado com a trava da pasta."""
        with self._lock:
            states = [(t, s.status, s.file) for t, s in zip(col.tracks, job.tracks, strict=False)]
        try:
            meta = library.load_meta(outdir)
        except OSError:
            if job.kind == "list":  # ela junta o que já estava na playlist: sem ler, não grava nada
                raise
            meta = None  # o link traz a ordem inteira: só os dados que não deu para ler ficam como estão
        # cancelado no meio: as faixas que nem foram vistas continuam na lista se já estão na
        # pasta, e as que tinham falhado antes continuam marcadas para "tentar de novo"
        before = {f.get("file"): f for f in meta.data.get("failed", [])} if meta else {}
        names, failed, planned = _outcomes(col.tracks, states, outdir, root, before)
        if job.kind == "list":
            return self._finish_list(job, col, outdir, root, names, failed, before, planned, meta)
        with contextlib.suppress(OSError):  # sem ler a lista, a gravação abaixo também não a troca
            names = listjob.with_mine(outdir, names, meta)
        order_saved = library.saved(library.write_playlist, outdir, names, root)
        data_saved = meta is not None and library.saved(
            library.write_meta,
            outdir,
            source=job.link,
            name=col.name,
            files=names,
            failed=failed,
            truncated=col.truncated,
            order=planned,
            current=meta,
        )
        return order_saved and data_saved

    def _finish_list(
        self,
        job: Job,
        col: Collection,
        outdir: Path,
        root: Path,
        names: list[str],
        failed: list[dict],
        before: dict,
        planned: list[str],
        meta: library.SavedMeta,
    ) -> bool:
        """A escrita final de um job de lista colada: ordem, metadados, o que saiu da lista e a foto da
        playlist. Só há "saiu da lista" quando todas as músicas foram lidas e o job não foi cancelado.
        False se a ordem ou os metadados não foram salvos. Chamado com a trava da pasta."""
        complete = job.status == DONE and not job.unread
        if not complete:
            # músicas que não se viram agora (não lidas, ou o job parou): as falhas de antes seguem marcadas
            known = {naming.name_key(n) for n in [*planned, *(f.get("file", "") for f in failed)]}
            failed += [
                f
                for n, f in before.items()
                if isinstance(n, str)
                and naming.name_key(n) not in known
                and not os.path.lexists(outdir / f"{n}.mp3")
            ]
        source, name, truncated = LIST_SOURCE, job.name, False
        if job.status == CANCELLED and (job.existed or meta.data):
            # só uma atualização que terminou muda de onde a playlist veio; uma nova já nasce da lista
            source, name = meta.data.get("source", ""), meta.data.get("name", "")
            truncated = bool(meta.data.get("truncated"))
        saved = listjob.write_result(
            outdir, names, failed, planned, meta, root, source=source, name=name, truncated=truncated
        )
        # sem a conferência, a playlist continua salva: só não há o que tirar dela
        with contextlib.suppress(Exception):
            missing, snapshot = listjob.check(outdir, root, col, planned, complete=complete)
            with self._lock:
                job.missing, job.snapshot = missing, snapshot
        return saved

    def _lookahead(
        self,
        pool: cf.Executor,
        ctrl: _Control,
        tracks: list[Track],
        choices: dict[str, str],
        outdir: Path,
        root: Path,
        slots: _Slots,
        ignored: frozenset[str] = frozenset(),
    ) -> lookahead.Lookahead:
        """A busca adiantada deste job: só do que vai ser baixado e ainda não tem o áudio decidido."""
        lib = library.all_songs_dir(root)

        def to_search(index: int) -> Track | None:
            wanted = review.with_choice(tracks[index], choices)
            if wanted.audio_id or wanted.video_id or review.track_key(wanted) in ignored:
                return None
            name = f"{slots.name(index)}.mp3"
            return None if os.path.lexists(lib / name) or os.path.lexists(outdir / name) else wanted

        def before() -> None:
            ctrl.resumed.wait()  # pausado: não começa busca nova
            if ctrl.cancelled or ctrl.failed:
                raise downloader.Cancelled

        def find(track: Track) -> matcher.Result:
            if track.audio_id or track.video_id:  # o áudio já é conhecido: não há o que pedir nem esperar
                return matcher.find(track)
            self._searching.acquire(str(id(ctrl)), lambda: ctrl.cancelled or ctrl.failed)
            try:
                return matcher.find(track)
            finally:
                self._searching.release()

        return lookahead.Lookahead(pool, len(tracks), to_search, find, key=review.track_key, before=before)

    def _drop_if_downloaded(self, root: Path, outdir: Path, wanted: Track, ctrl: _Control) -> bool:
        """Com a trava da música: se ela já está na biblioteca, a pendência que acabou de ser guardada é
        velha (uma escolha terminou no meio) e é retirada. Sob a mesma trava, ninguém baixa nem apaga a
        música entre a conferência e a retirada."""
        lib = library.all_songs_dir(root)
        with songlock.hold(library.lock_key(lib, wanted), ctrl.interrupted):
            _, exists = naming.choose_name(lib, wanted, outdir)
            if not exists:
                return False
            review.remove(root, review.track_key(wanted))
        self.review.notify()
        return True

    def _fill_covers(
        self, job: Job, ctrl: _Control, tracks: list[Track], folders: tuple[Path, Path] | None = None
    ) -> None:
        """A embed de playlist do Spotify traz só o ID de cada faixa, sem capa. Busca as capas
        (oEmbed) em paralelo, na ordem da lista, para a interface mostrar enquanto baixa; o
        tagger reaproveita a URL em vez de buscar de novo. Não segura os downloads."""
        missing = [i for i, t in enumerate(tracks) if not t.cover_url and t.spotify_id]
        if folders and missing:
            # lista colada: quem já está na biblioteca não precisa de capa (nada a baixar nem a gravar)
            lib, playlist = folders
            try:
                planned = naming.plan_names(tracks, lib, playlist)
                missing = [i for i in missing if not os.path.lexists(lib / f"{planned[i]}.mp3")]
            except OSError:
                pass

        def fetch(i: int) -> None:
            if ctrl.cancelled or ctrl.failed:
                return
            url = self._cover(tracks[i].spotify_id)
            if url and not (ctrl.cancelled or ctrl.failed):
                tracks[i].cover_url = url
                self._set(job, job.tracks[i], cover_url=url)

        if missing:
            with (
                contextlib.suppress(Exception),  # as capas são um extra
                cf.ThreadPoolExecutor(_COVER_WORKERS, thread_name_prefix=f"cover-{job.id}") as pool,
            ):
                list(pool.map(fetch, missing))

    def _add_by_hand(self, root: Path, folder: Path, name: str) -> bool:
        """Põe na playlist escolhida a música que acabou de baixar. Se ela está em uso (a medição de volume,
        uma troca), tenta de novo por alguns segundos."""
        src = library.all_songs_dir(root) / f"{name}.mp3"
        for _ in range(20):
            try:
                library.add_song(root, folder, src, copy=self.playlist_copies)
                return True
            except songlock.Busy:
                time.sleep(0.25)
            except OSError:
                return False
        return False

    def _set(self, job: Job, state: TrackState, **changes) -> None:
        with self._lock:
            for k, v in changes.items():
                setattr(state, k, v)
            if changes.get("file"):  # com a trava: uma troca de áudio atualiza antes ou depois, nunca no meio
                job.sizes[state.index] = _file_size(state.file)
        self._emit_track(job, state)

    def _run_track(
        self,
        job: Job,
        ctrl: _Control,
        track: Track,
        index: int,
        outdir: Path,
        root: Path,
        choices: dict[str, str],
        slots: _Slots,
        ahead: lookahead.Lookahead | None = None,
        ignored: frozenset[str] = frozenset(),
    ) -> None:
        state = job.tracks[index]
        last_emit = [0.0]

        def on_progress(stage: str, fraction: float | None = None, speed: float | None = None) -> None:
            now = time.monotonic()
            changed = stage != state.status
            if not changed and now - last_emit[0] < _EMIT_INTERVAL:
                with self._lock:
                    state.progress = fraction if fraction is not None else state.progress
                    state.speed = speed
                return
            last_emit[0] = now
            self._set(job, state, status=stage, progress=fraction or 0.0, speed=speed)

        # gravações diferentes com o mesmo "Artista - Título" baixam na ordem da lista: o nome sem sufixo é
        # da primeira, como a pendência de cada uma espera
        namesakes = []
        if ahead is not None:
            name = naming.name_key(downloader.file_name(track))
            namesakes = [
                s
                for s, t in zip(job.tracks[:index], job.sources, strict=False)
                if naming.name_key(downloader.file_name(t)) == name
            ]
        by_hand = job.dest is not None
        playlist = job.playlist.name if job.playlist is not None else None  # quem espera a música
        pid = review.track_key(track)
        if pid in ignored and not naming.choose_name(library.all_songs_dir(root), track, outdir)[1]:
            with contextlib.suppress(review.StoreError):  # sem guardar a playlist nela, segue ignorada
                review.still_ignored(root, track, playlist, slots.name(index))
            self._set(job, state, status=IGNORED, review_id=pid, progress=0.0, speed=None)
            return
        rechecked = False  # a pendência só é conferida uma vez: nunca fica num ciclo
        while True:
            ctrl.resumed.wait()
            if ctrl.cancelled:
                self._set(job, state, status=CANCELLED, progress=0.0, speed=None)
                return
            wanted = review.with_choice(track, choices)
            try:
                searched = {}
                if ahead is not None:  # espera a busca sem vaga na mão
                    ahead.wait(index, ctrl.interrupted)
                    while any(s.status not in FINISHED for s in namesakes):
                        if ctrl.interrupted():
                            raise downloader.Cancelled
                        time.sleep(lookahead.POLL)
                    searched["find"] = ahead.finder(index)
                result, name = library.fetch(
                    self._download,
                    wanted,
                    root,
                    None if by_hand else outdir,  # com destino, ela entra na playlist depois, à mão
                    self.bitrate,
                    copy=self.playlist_copies,
                    on_progress=on_progress,
                    should_cancel=ctrl.interrupted,
                    slots=self.slots,
                    kind="playlist",
                    **searched,
                )
            except downloader.Cancelled:
                if ctrl.cancelled:
                    self._set(job, state, status=CANCELLED, progress=0.0, speed=None)
                    return
                self._set(job, state, status=QUEUED, progress=0.0, speed=None)  # pausado: volta pra fila
                continue
            except downloader.NeedsChoice as e:
                # a faixa vira "review" antes de a pendência existir: uma escolha que termine logo
                # em seguida já encontra a faixa esperando
                try:
                    if review.still_ignored(root, track, playlist, slots.name(index)):
                        # ignorada enquanto esta lista baixava: não pergunta de novo
                        self._set(job, state, status=IGNORED, review_id=pid, progress=0.0, speed=None)
                        return
                except review.StoreError:
                    pass  # a pendência, logo abaixo, dá o mesmo erro com a mensagem certa
                self._set(job, state, status=REVIEW, review_id=pid, progress=0.0, speed=None)
                try:
                    review.add(root, track, playlist, slots.name(index), e.options, by_hand=by_hand)
                except Exception as err:  # noqa: BLE001 — a faixa falha com mensagem curta, a lista segue
                    message = MSG_REVIEW_FULL if isinstance(err, review.StoreFull) else MSG_REVIEW_STORE
                    self._set(
                        job, state, status=FAILED, review_id="", error=message, progress=0.0, speed=None
                    )
                    return
                if not rechecked and self._drop_if_downloaded(root, outdir, wanted, ctrl):
                    # a música foi baixada (escolha de outra lista) antes de a pendência ser guardada:
                    # a pendência era velha e saiu; busca de novo para a música entrar também nesta playlist
                    rechecked = True
                    self._set(job, state, status=QUEUED, review_id="", progress=0.0, speed=None)
                    continue
                self.review.notify()
                return
            except matcher.SearchError as e:
                message = MSG_SEARCH_SOUNDCLOUD if e.service == origin.SOUNDCLOUD else MSG_SEARCH
                self._set(job, state, status=FAILED, error=message, progress=0.0, speed=None)
                return
            except downloader.PreviewOnly:  # o áudio escolhido antes virou só a prévia de 30 s
                self._set(job, state, status=FAILED, error=MSG_PREVIEW, progress=0.0, speed=None)
                return
            except Exception as e:  # noqa: BLE001 — uma faixa com erro não derruba a playlist
                self._set(job, state, status=FAILED, error=e.__class__.__name__, progress=0.0, speed=None)
                return
            status = _RESULT.get(result, FAILED)
            wants = status in (DONE, SKIPPED) and by_hand and job.playlist is not None
            if wants and not self._add_by_hand(root, outdir, name):
                self._set(job, state, status=FAILED, error=MSG_REVIEW_PLACE, progress=0.0, speed=None)
                return
            file = ""
            if status in (DONE, SKIPPED):
                # sem link na pasta da playlist (só o .m3u8), o arquivo está em "Todas as músicas"
                for folder in (outdir, library.all_songs_dir(root)):
                    if (folder / f"{name}.mp3").is_file():
                        file = str(folder / f"{name}.mp3")
                        break
                else:
                    file = str(outdir / f"{name}.mp3")
            audio = origin.audio_summary(Path(file)) if file else None
            self._set(
                job, state, status=status, progress=1.0 if file else 0.0, speed=None, file=file, audio=audio
            )
            return


def _outcomes(
    tracks: list[Track], states: list[tuple], outdir: Path, root: Path, before: dict
) -> tuple[list[str], list[dict], list[str]]:
    """O que ficou de cada faixa ao fim do job: (os nomes que estão na pasta, na ordem da lista; as
    falhas para "tentar de novo"; os nomes de cada faixa, olhando o disco). Usa os nomes que o download
    devolveu e `naming.plan_names`, nunca `file_name` sozinho."""
    names: list[str] = []
    failed: list[dict] = []
    current = {p.stem for p in library.members(outdir, root)}  # pasta com links ou só o .m3u8
    # os nomes de verdade, olhando o disco (gravações diferentes com o mesmo nome base)
    planned = naming.plan_names(tracks, library.all_songs_dir(root), outdir)
    for (t, status, file), name in zip(states, planned, strict=True):
        if file:
            names.append(Path(file).stem)
        elif name in current:
            names.append(name)
        elif status in (NOT_FOUND, FAILED):
            # a faixa inteira vai junto: a pessoa pode escolher o áudio dela depois, na Biblioteca
            failed.append(
                {
                    "file": name,
                    "title": t.title,
                    "artist": t.artist,
                    "status": status,
                    "track": review.saved_track(t),
                }
            )
        elif status == CANCELLED and name in before:
            failed.append(before[name])
    return names, failed, planned
