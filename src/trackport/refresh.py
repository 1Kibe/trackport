"""Atualizar tudo: lê as playlists com link, uma por vez, sem baixar nada; a pessoa confirma depois.

A leitura roda numa thread própria, com uma única leitura no servidor por vez (mesmo que o pedido de
"tentar de novo" ou de baixar leia outra playlist ao mesmo tempo). Só depois da confirmação cada playlist
vira um download normal, na pasta que já existe, sem remover música, trocar áudio nem criar playlist.

Ordem das travas do servidor: música, `library.playlist_lock`, pendências, fila. Aqui nenhuma trava de
playlist é esperada com `JobManager._lock` ou `_mu` presas."""

from __future__ import annotations

import contextlib
import logging
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from pathlib import Path

from trackport import library, naming
from trackport.errors import CodedError
from trackport.jobs import JOB_FINISHED, JobManager
from trackport.models import Collection
from trackport.sources import check_saved_source

log = logging.getLogger("trackport.refresh")

IDLE, READING, DONE, CANCELLED = "idle", "reading", "done", "cancelled"
LINK, NO_LINK, PASTED_LIST, UNREADABLE = "link", "no_link", "pasted_list", "unreadable"
WAITING, OK, ERROR = "waiting", "ok", "error"
READ_FAILED = "read_failed"
CLOSE_WAIT = 2.0  # segundos que o fechamento espera uma leitura em andamento


class RefreshError(Exception):
    """Pedido que não pode ser atendido agora: `status` HTTP e o texto para a pessoa."""

    def __init__(self, status: int, detail: str) -> None:
        super().__init__(detail)
        self.status, self.detail = status, detail


@dataclass
class _Entry:
    name: str  # nome da pasta (nunca o caminho)
    kind: str
    folder: Path = field(repr=False)
    link: str = field(default="", repr=False)
    state: str = WAITING
    summary: dict | None = None  # o resumo da conferência da playlist (a mesma da rota de hoje)
    col: Collection | None = field(default=None, repr=False)  # a lista lida, para o download
    read_at: float = 0.0
    code: str = ""
    message: str = ""
    started: bool = False  # o download desta playlist já começou: o resumo antigo não vale mais


@dataclass
class _Run:
    root: Path
    entries: list[_Entry]
    state: str = READING
    token: int = (
        0  # muda a cada nova thread e a cada cancelamento: o resultado de uma thread velha é descartado
    )


def _kind(source: str) -> str:
    if not source:
        return NO_LINK
    try:
        check_saved_source(source)  # Curtidas e lista colada não se leem de novo pelo link guardado
    except CodedError:
        return PASTED_LIST
    return LINK


def _wanted(summary: dict | None) -> list[tuple[str, str]]:
    """O que o download pediria: as novas e as que falharam da outra vez."""
    s = summary or {}
    return [(t["title"], t["artist"]) for t in (*s.get("added", []), *s.get("retry", []))]


def _describe(error: Exception, root: Path) -> tuple[str, str]:
    """Código e texto do erro de leitura. Só o tipo de um erro desconhecido sai: o texto pode ter caminhos."""
    if isinstance(error, CodedError):
        code, text = error.code, str(error)
    elif isinstance(error, ValueError):
        code, text = READ_FAILED, str(error)
    else:
        return READ_FAILED, f"não consegui ler o link: {error.__class__.__name__}"
    for full in {str(root), str(root.resolve())}:
        text = text.replace(full, root.name)
    return code, text


class Refresh:
    def __init__(
        self,
        manager: JobManager,
        read: Callable[[str], Collection],
        summarize: Callable[[Path, str, Collection], dict],
        publish: Callable[[str, dict], None],
        *,
        ttl: float = 120,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        """read(link): lê a lista na origem. summarize(pasta, link, lista): a conferência da playlist."""
        self._manager = manager
        self._read = read
        self._summarize = summarize
        self._publish = publish
        self._ttl = ttl
        self._clock = clock
        self._mu = threading.Lock()  # o estado; nunca presa durante leitura, disco ou evento
        self._read_lock = threading.Lock()  # uma leitura no servidor por vez
        self._pub = threading.Lock()  # os eventos saem na ordem em que o estado mudou
        self._idle = threading.Condition()
        self._active = 0
        self._run: _Run | None = None
        self._closed = False
        # número de cada estado devolvido: só cresce. Começa no relógio para não voltar atrás se o
        # servidor reiniciar enquanto a tela está aberta.
        self._seq = time.time_ns() // 1000
        self._unsubscribe = manager.subscribe(self._on_job)

    def _on_job(self, event: str, data: dict) -> None:
        """Um download terminou: quem estava marcada como "atualizando" volta a mostrar `busy` falso."""
        if event != "job" or data.get("status") not in JOB_FINISHED:
            return
        with self._mu:
            relevant = self._run is not None and any(e.started for e in self._run.entries)
        if relevant:
            self._emit()

    # ───────────── estado ─────────────

    def _public(self, entry: _Entry) -> dict:
        """Chamado com `_mu`. `busy` é preenchido fora dela."""
        base = {"name": entry.name, "kind": entry.kind}
        if entry.kind != LINK:
            return base
        s = entry.summary or {}
        return {
            **base,
            "state": entry.state,
            "added": list(s.get("added", [])),
            "retry": list(s.get("retry", [])),
            "removed": list(s.get("removed", [])),
            "review": list(s.get("review", [])),
            "suspects": list(s.get("suspects", [])),
            "truncated": bool(s.get("truncated", False)),
            "limit": s.get("limit") or 0,
            "busy": False,
            "started": entry.started,
            "code": entry.code,
            "message": entry.message,
        }

    def snapshot(self) -> dict:
        pending: list[tuple[dict, Path, str]] = []
        with self._mu:
            self._seq += 1
            seq = self._seq
            run = self._run
            if run is None or run.root != Path(self._manager.out_root):  # a pasta mudou: a leitura é de outra
                return {"state": IDLE, "done": 0, "total": 0, "playlists": [], "seq": seq}
            links = [e for e in run.entries if e.kind == LINK]
            out = {
                "seq": seq,
                "state": run.state,
                "done": sum(e.state in (OK, ERROR) for e in links),
                "total": len(links),
                "playlists": [self._public(e) for e in run.entries],
            }
            for item, entry in zip(out["playlists"], run.entries, strict=True):
                if entry.kind == LINK:
                    pending.append((item, entry.folder, entry.link))
        for item, folder, link in pending:  # a trava dos jobs fica fora de `_mu`
            item["busy"] = self._manager.playlist_busy(folder, link)
        return out

    def _emit(self) -> None:
        with self._pub:
            snap = self.snapshot()
            with contextlib.suppress(Exception):  # um ouvinte com defeito não derruba a leitura
                self._publish("refresh", snap)

    def _live(self, run: _Run, token: int) -> bool:
        """Chamado com `_mu`: esta thread ainda é a que vale (não foi cancelada nem trocada)."""
        return self._run is run and run.token == token and run.state == READING and not self._closed

    # ───────────── leitura ─────────────

    def _discover(self, root: Path) -> list[_Entry]:
        found = []
        for folder in library.playlist_dirs(root):
            try:
                source = str(library.load_meta(folder).data.get("source", "")).strip()
            except OSError:  # o arquivo existe e não deu para ler: não é o mesmo que "sem link guardado"
                found.append(_Entry(folder.name, UNREADABLE, folder))
                continue
            found.append(_Entry(folder.name, _kind(source), folder, source))
        return found

    def start(self) -> dict:
        """Começa a ler todas as playlists com link. RefreshError 409 se já está lendo."""
        root = Path(self._manager.out_root)
        entries = self._discover(root)
        with self._mu:
            self._check_free()
            self._run = run = _Run(root, entries)
            self._spawn(run, None)
        self._emit()
        return self.snapshot()

    def retry(self, name: str) -> dict:
        """Lê só essa playlist de novo. 409 se está lendo; 404 se não é playlist com link da leitura."""
        with self._mu:
            self._check_free()
            run = self._run
            if run is not None and run.root != Path(self._manager.out_root):  # a leitura é de outra pasta
                run = None
            entry = next((e for e in run.entries if e.name == name and e.kind == LINK), None) if run else None
            if run is None or entry is None:
                raise RefreshError(404, "playlist não encontrada")
            entry.state, entry.summary, entry.col = WAITING, None, None
            entry.code = entry.message = ""
            entry.started = False
            run.state = READING
            self._spawn(run, name)
        self._emit()
        return self.snapshot()

    def _check_free(self) -> None:
        """Chamado com `_mu`."""
        if self._closed:
            raise RefreshError(409, "o TrackPort está fechando")
        if self._run is not None and self._run.state == READING:
            raise RefreshError(409, "já estou conferindo as playlists")

    def _spawn(self, run: _Run, only: str | None) -> None:
        """Chamado com `_mu`."""
        run.token += 1
        token = run.token
        with self._idle:
            self._active += 1
        thread = threading.Thread(target=self._work, args=(run, token, only), name="refresh", daemon=True)
        try:
            thread.start()
        except RuntimeError:  # o sistema não deu outra thread
            with self._idle:
                self._active -= 1
                self._idle.notify_all()
            run.state = DONE
            raise RefreshError(503, "não consegui começar a conferência") from None

    def _work(self, run: _Run, token: int, only: str | None) -> None:
        try:
            for entry in list(run.entries):
                if entry.kind != LINK or (only is not None and entry.name != only):
                    continue
                with self._mu:
                    if not self._live(run, token):
                        return
                    entry.state = "reading"
                self._emit()
                outcome = self._read_one(run, token, entry)
                if outcome is None:  # cancelado: o resultado, se houve, é descartado
                    return
                with self._mu:
                    if not self._live(run, token):
                        return
                    entry.state = OK if outcome[0] is None else ERROR
                    if outcome[0] is None:
                        entry.col, entry.summary, entry.read_at = outcome[1], outcome[2], outcome[3]
                    else:
                        entry.code, entry.message = outcome[0]
                self._emit()
        finally:
            finished = False
            with self._mu:
                if self._live(run, token):
                    waiting = any(e.kind == LINK and e.state == WAITING for e in run.entries)
                    run.state = CANCELLED if waiting else DONE
                    finished = True
            if finished:
                self._emit()
            with self._idle:
                self._active -= 1
                self._idle.notify_all()

    def _read_one(self, run: _Run, token: int, entry: _Entry):
        """(None, lista, resumo, hora) se leu, ((código, texto),) se falhou, None se foi cancelada antes."""
        with self._read_lock:
            with self._mu:
                if not self._live(run, token):
                    return None
            try:
                col = self._read(entry.link)
                summary = self._summarize(entry.folder, entry.link, col)
            except Exception as e:  # noqa: BLE001 — a falha de uma playlist não para as outras
                return (_describe(e, run.root),)
            return None, col, summary, self._clock()

    def cancel(self) -> dict:
        """Para entre uma playlist e outra: a leitura em andamento termina, mas o resultado é descartado."""
        with self._mu:
            run = self._run
            if run is not None and run.state == READING:
                run.state = CANCELLED
                run.token += 1
                for entry in run.entries:
                    if entry.state == "reading":
                        entry.state, entry.summary, entry.col = WAITING, None, None
                changed = True
            else:
                changed = False
        if changed:
            self._emit()
        return self.snapshot()

    # ───────────── confirmar ─────────────

    def _result(self, name: str, status: str, reason: str = "", **extra) -> dict:
        return {
            "name": name,
            "status": status,
            "reason": reason,
            "job_id": "",
            "changed": False,
            "playlist": None,
            "code": "",
            "message": "",
            **extra,
        }

    def download(self, names: list[str]) -> dict:
        """Para cada playlist confirmada: um download normal e separado. Se a leitura passou do prazo, lê de
        novo; se o que seria baixado mudou, não começa e devolve o resumo novo (`changed`)."""
        with self._mu:
            self._check_free()
            run = self._run
            if run is not None and run.root != Path(self._manager.out_root):
                run = None
            entries = {e.name: e for e in run.entries} if run else {}
        results = [self._download_one(run, entries.get(name), name) for name in dict.fromkeys(names)]
        return {"changed": any(r["changed"] for r in results), "results": results}

    def _download_one(self, run: _Run | None, entry: _Entry | None, name: str) -> dict:
        if entry is None or run is None:
            return self._result(name, "skipped", "not_found")
        if entry.kind == UNREADABLE:
            return self._result(name, "skipped", "unreadable")
        if entry.kind != LINK:
            return self._result(name, "skipped", "not_link")
        if entry.state != OK:
            return self._result(name, "skipped", "not_read")
        # o job calcula a pasta pelo nome da lista (`safe_name`): se esse nome não cai na pasta que existe
        # (dois pontos, interrogação, nome longo), o download criaria uma playlist nova: fica de fora
        if naming.name_key(library.playlist_dir(run.root, entry.folder.name).name) != naming.name_key(
            entry.folder.name
        ):
            return self._result(name, "skipped", "folder_name")
        manager = self._manager
        if manager.playlist_busy(entry.folder, entry.link):
            return self._result(name, "busy")
        # a playlist saiu (foi para a Lixeira) depois da leitura: baixar a recriaria
        if not entry.folder.is_dir() or entry.folder.is_symlink():
            return self._result(name, "skipped", "not_found")
        with self._mu:
            col, summary, read_at = entry.col, entry.summary, entry.read_at
        if col is None or self._clock() - read_at >= self._ttl:
            try:
                with self._read_lock:
                    col = self._read(entry.link)
                    fresh = self._summarize(entry.folder, entry.link, col)
            except Exception as e:  # noqa: BLE001
                code, message = _describe(e, run.root)
                return self._result(name, "error", code=code, message=message)
            differs = _wanted(fresh) != _wanted(summary)
            with self._mu:
                if self._run is run:
                    entry.col, entry.summary, entry.read_at = col, fresh, self._clock()
                    entry.started = False
                public = self._public(entry)
            summary = fresh
            if differs:
                self._emit()
                public["busy"] = manager.playlist_busy(entry.folder, entry.link)
                return self._result(name, "changed", changed=True, playlist=public)
        if not _wanted(summary):
            return self._result(name, "skipped", "nothing")
        # o nome da pasta que já existe: se o nome mudou na origem, nunca nasce outra pasta; sem remover nada
        job = manager.create_unless_busy(
            entry.link, entry.folder, replace(col, name=entry.folder.name), remove_missing=False, session=True
        )
        if job is None:
            return self._result(name, "busy")
        with self._mu:
            # a lista foi usada e o resumo já foi atendido: outra confirmação lê de novo
            entry.col, entry.summary, entry.started = None, None, True
        self._emit()
        return self._result(name, "started", job_id=job.id)

    # ───────────── espera e fechamento ─────────────

    def wait_idle(self, timeout: float | None = None) -> bool:
        """Espera as threads de leitura terminarem (para testes e para o fechamento)."""
        deadline = None if timeout is None else time.monotonic() + timeout
        with self._idle:
            while self._active:
                left = None if deadline is None else deadline - time.monotonic()
                if left is not None and left <= 0:
                    return False
                self._idle.wait(left)
            return True

    def close(self) -> None:
        """Para a leitura: não começa outra playlist. Uma leitura em andamento (que não dá para interromper)
        é esperada por pouco tempo e depois descartada."""
        self._unsubscribe()
        with self._mu:
            self._closed = True
            if self._run is not None and self._run.state == READING:
                self._run.state = CANCELLED
            if self._run is not None:
                self._run.token += 1
        if not self.wait_idle(CLOSE_WAIT):
            log.warning("Uma leitura de playlist ainda não terminou ao fechar")
