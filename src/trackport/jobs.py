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

from trackport import downloader, library, matcher, naming, origin, review, songlock, swap
from trackport.models import Collection, Track
from trackport.sources import resolve, spotify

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
ACTIVE = {SEARCHING, DOWNLOADING, CONVERTING, TAGGING}
FINISHED = {DONE, SKIPPED, NOT_FOUND, FAILED, CANCELLED, REVIEW}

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
MSG_REVIEW_STORE = "Não consegui guardar essa música para conferir"
MSG_REVIEW_FULL = "Há músicas demais esperando a sua escolha"
MSG_REVIEW_PLACE = "A música foi baixada, mas não entrou nessa playlist"
_EMIT_INTERVAL = 0.25  # segundos entre eventos de progresso da mesma faixa
_COVER_WORKERS = 6  # capas buscadas ao mesmo tempo quando a lista não traz (embed do Spotify)

Listener = Callable[[str, dict], None]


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
        size = 0
        for t in self.tracks:
            if t.file:
                with contextlib.suppress(OSError):
                    size += Path(t.file).stat().st_size
        return {
            "total": total,
            "done": counts[DONE] + counts[SKIPPED],
            "not_found": counts[NOT_FOUND],
            "review": counts[REVIEW],
            "failed": counts[FAILED],
            "cancelled": counts[CANCELLED],
            "active": sum(counts[s] for s in ACTIVE),
            "queued": counts[QUEUED],
            # faixas canceladas não contam como avanço: um job cancelado mostra quanto foi baixado
            "progress": (finished - counts[CANCELLED] + partial) / total if total else 0.0,
            "elapsed": elapsed,
            "eta": eta,
            "speed": sum(t.speed or 0 for t in self.tracks if t.status == DOWNLOADING),
            "size": size,
        }

    def to_dict(self, tracks: bool = True) -> dict:
        data = {
            "id": self.id,
            "link": self.link,
            "status": self.status,
            "name": self.name,
            "outdir": self.outdir,
            "error": self.error,
            "created_at": self.created_at,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "removed": self.removed,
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
        spotify_api=None,
        spotify_public=None,
        youtube_browser: str | None = None,
        resolver: Callable[..., Collection] = resolve,
        download: Callable[..., tuple[str, str]] = downloader.download,
        cover: Callable[[str], str] = spotify.cover,
        playlist_copies: bool = True,
        fetch_audio: Callable[..., tuple[Path | None, dict]] = downloader.fetch_audio,
    ) -> None:
        self.out_root = Path(out_root)
        self.bitrate = bitrate
        # False: sem link físico, a faixa entra na playlist só pelo .m3u8 (sem cópia)
        self.playlist_copies = playlist_copies
        self.workers = max(1, workers)
        self.spotify_api = spotify_api
        # API do Spotify sem a sessão do usuário (só Client Credentials, ou None: página pública),
        # para pedidos de fora deste computador: eles não podem ler Curtidas nem playlists privadas
        self.spotify_public = spotify_public
        # navegador de onde ler a sessão do YouTube (curtidas, playlists privadas); None: sem sessão
        self.youtube_browser = youtube_browser
        self._resolve = resolver
        self._download = download
        self._cover = cover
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
        )
        self._jobs: dict[str, Job] = {}
        self._controls: dict[str, _Control] = {}
        self._listeners: list[Listener] = []
        self._lock = threading.RLock()

    def source_options(self, session: bool = True) -> dict:
        """Opções extras de resolve() além da API do Spotify (só as ligadas). session=False: sem a
        sessão do navegador (pedido que veio de fora deste computador)."""
        return {"youtube_browser": self.youtube_browser} if session and self.youtube_browser else {}

    def spotify_for(self, session: bool = True):
        """A API do Spotify para um pedido: com a sessão do usuário só se session=True."""
        if session or not getattr(self.spotify_api, "user_auth", False):
            return self.spotify_api
        return self.spotify_public

    def resolve(self, link: str, session: bool = True) -> Collection:
        return self._resolve(link, self.spotify_for(session), **self.source_options(session))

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
                        if mp3.is_symlink() or not mp3.is_file():  # não chegou à pasta desse job
                            state.status, state.review_id = FAILED, ""
                            state.error = MSG_REVIEW_PLACE
                            state.progress = 0.0
                        else:
                            state.status, state.progress = DONE, 1.0
                            state.file, state.error = str(mp3), ""
                            state.audio = origin.audio_summary(mp3)
                    else:
                        state.status, state.progress = status, 0.0
                    touched.append((job, state))
        for job, state in touched:
            self._emit_track(job, state)
        for job in {id(j): j for j, _ in touched}.values():
            self._emit_job(job)

    def close(self) -> None:
        """Para a fila de escolhas de forma limpa (as pendências continuam guardadas)."""
        self.review.close()

    def recover(self) -> list[str]:
        """Na abertura: desfaz uma troca de áudio interrompida no meio (só nas cópias que ainda têm exatamente
        o áudio novo daquela troca; nunca recria uma música apagada) e termina a limpeza do áudio antigo que
        parou no meio, se tudo ainda conferir."""
        return swap.recover_now(self.out_root)

    def publish(self, event: str, data: dict) -> None:
        """Publica um evento que não é de download (ex.: mudou a configuração do Spotify)."""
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
        session: bool = True,
    ) -> Job:
        """collection: lista já lida (a conferência da playlist acabou de ler, não precisa de novo).
        remove_missing: tira da pasta da playlist as faixas que saíram dela na origem.
        session: pode usar a sessão do navegador para ler a lista (só pedidos deste computador)."""
        job = Job(id=uuid.uuid4().hex[:12], link=link)
        ctrl = _Control()
        with self._lock:
            self._jobs[job.id] = job
            self._controls[job.id] = ctrl
        ctrl.thread = threading.Thread(
            target=self._run,
            args=(job, ctrl, collection, remove_missing, session),
            name=f"job-{job.id}",
            daemon=True,
        )
        self._emit_job(job)
        ctrl.thread.start()
        return job

    def pause(self, job_id: str) -> bool:
        with self._lock:
            job, ctrl = self._jobs.get(job_id), self._controls.get(job_id)
            if not job or not ctrl or job.status != RUNNING:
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
            job.status = RUNNING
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

    # ───────────── execução ─────────────

    def _run(
        self,
        job: Job,
        ctrl: _Control,
        collection: Collection | None = None,
        remove_missing: bool = False,
        session: bool = True,
    ) -> None:
        try:
            col = collection or self.resolve(job.link, session)
        except Exception as e:  # noqa: BLE001 — erro de link/rede vira estado do job
            with self._lock:
                job.status, job.error, job.finished_at = FAILED, str(e) or e.__class__.__name__, time.time()
            self._emit_job(job)
            return
        root = Path(self.out_root)  # a pasta pode mudar pela interface; o job segue na de quando começou
        swap.ensure_recovered(root)  # uma troca de áudio interrompida é desfeita antes de qualquer download
        outdir = library.playlist_dir(root, col.name)
        with self._lock:
            job.name = col.name
            job.outdir = str(outdir)
            job.tracks = [
                TrackState(i, t.title, t.artist, t.album, t.duration, t.cover_url)
                for i, t in enumerate(col.tracks)
            ]
            job.started_at = time.time()
            if job.status == RESOLVING:
                job.status = PAUSED if ctrl.paused else RUNNING
        self._emit_job(job, tracks=True)
        threading.Thread(
            target=self._fill_covers, args=(job, ctrl, col.tracks), name=f"covers-{job.id}", daemon=True
        ).start()
        if not ctrl.cancelled:
            try:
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
            library.cleanup_temp(root)  # sobras de downloads interrompidos há mais de um dia
            if remove_missing:
                gone = library.compare(outdir, col, root)["removed"]
                # pega a trava da playlist: nunca com a dos jobs (a ordem é playlist, depois jobs)
                removed = library.remove_from_playlist(outdir, root, gone)
                with self._lock:
                    job.removed = removed
                self._emit_job(job)
            choices = review.choices(root)
            slots = _Slots(col.tracks, library.all_songs_dir(root), outdir)
            with cf.ThreadPoolExecutor(max_workers=self.workers, thread_name_prefix=f"dl-{job.id}") as pool:
                futures = [
                    pool.submit(self._run_track, job, ctrl, t, i, outdir, root, choices, slots)
                    for i, t in enumerate(col.tracks)
                ]
                cf.wait(futures)
        with self._lock:
            for state in job.tracks:
                if state.status not in FINISHED:
                    state.status = CANCELLED
            job.status = CANCELLED if ctrl.cancelled else DONE
            job.finished_at = time.time()
        if outdir.is_dir():
            # com a trava da playlist: uma escolha que termina enquanto isto roda entra antes (e é vista
            # aqui) ou depois (e se insere na lista que gravamos), nunca no meio
            with library.playlist_lock(outdir):
                self._write_playlist_files(job, col, outdir, root)
        self._emit_job(job, tracks=True)

    def _write_playlist_files(self, job: Job, col: Collection, outdir: Path, root: Path) -> None:
        """Grava a lista .m3u8 e o .trackport.json da playlist. Chamado com a trava da pasta."""
        with self._lock:
            states = [(t, s.status, s.file) for t, s in zip(col.tracks, job.tracks, strict=False)]
        # cancelado no meio: as faixas que nem foram vistas continuam na lista se já estão na
        # pasta, e as que tinham falhado antes continuam marcadas para "tentar de novo"
        before = {
            f.get("file"): f for f in library.read_meta(outdir).get("failed", []) if isinstance(f, dict)
        }
        current = {p.stem for p in library.members(outdir, root)}  # pasta com links ou só o .m3u8
        names, failed = [], []
        # os nomes de verdade, olhando o disco (gravações diferentes com o mesmo nome base)
        planned = naming.plan_names(col.tracks, library.all_songs_dir(root), outdir)
        for (t, status, file), name in zip(states, planned, strict=True):
            if file:
                names.append(Path(file).stem)
            elif name in current:
                names.append(name)
            elif status in (NOT_FOUND, FAILED):
                failed.append({"file": name, "title": t.title, "artist": t.artist, "status": status})
            elif status == CANCELLED and name in before:
                failed.append(before[name])
        # a lista em ordem e o link de origem são um extra: sem eles, os MP3 continuam lá
        with contextlib.suppress(OSError):
            library.write_playlist(outdir, names, root)
        with contextlib.suppress(OSError):
            library.write_meta(
                outdir,
                source=job.link,
                name=col.name,
                files=names,
                failed=failed,
                truncated=col.truncated,
                order=planned,
            )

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

    def _fill_covers(self, job: Job, ctrl: _Control, tracks: list[Track]) -> None:
        """A embed de playlist do Spotify traz só o ID de cada faixa, sem capa. Busca as capas
        (oEmbed) em paralelo, na ordem da lista, para a interface mostrar enquanto baixa; o
        tagger reaproveita a URL em vez de buscar de novo. Não segura os downloads."""
        missing = [i for i, t in enumerate(tracks) if not t.cover_url and t.spotify_id]

        def fetch(i: int) -> None:
            if ctrl.cancelled:
                return
            url = self._cover(tracks[i].spotify_id)
            if url and not ctrl.cancelled:
                tracks[i].cover_url = url
                self._set(job, job.tracks[i], cover_url=url)

        if missing:
            with cf.ThreadPoolExecutor(_COVER_WORKERS, thread_name_prefix=f"cover-{job.id}") as pool:
                list(pool.map(fetch, missing))

    def _set(self, job: Job, state: TrackState, **changes) -> None:
        with self._lock:
            for k, v in changes.items():
                setattr(state, k, v)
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

        rechecked = False  # a pendência só é conferida uma vez: nunca fica num ciclo
        while True:
            ctrl.resumed.wait()
            if ctrl.cancelled:
                self._set(job, state, status=CANCELLED, progress=0.0, speed=None)
                return
            wanted = review.with_choice(track, choices)
            try:
                result, name = library.fetch(
                    self._download,
                    wanted,
                    root,
                    outdir,
                    self.bitrate,
                    copy=self.playlist_copies,
                    on_progress=on_progress,
                    should_cancel=ctrl.interrupted,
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
                self._set(
                    job, state, status=REVIEW, review_id=review.track_key(track), progress=0.0, speed=None
                )
                try:
                    review.add(root, track, outdir.name, slots.name(index), e.options)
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
            except matcher.SearchError:
                self._set(job, state, status=FAILED, error=MSG_SEARCH, progress=0.0, speed=None)
                return
            except Exception as e:  # noqa: BLE001 — uma faixa com erro não derruba a playlist
                self._set(job, state, status=FAILED, error=e.__class__.__name__, progress=0.0, speed=None)
                return
            status = _RESULT.get(result, FAILED)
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
