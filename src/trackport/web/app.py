"""API local do TrackPort.

Só escuta em 127.0.0.1 por padrão. Como qualquer página aberta no navegador consegue
mandar requisições para localhost, a API se protege de duas formas:

* Host permitido (TrustedHostMiddleware): barra ataques de DNS rebinding;
* origem: requisições que mudam estado (POST/DELETE) vindas de outro site são recusadas.

No Android, qualquer outro app instalado alcança 127.0.0.1: lá todo pedido precisa também do
token gerado a cada abertura (TokenMiddleware).

A pasta de saída é decidida pelo servidor, nunca pelo pedido.
"""

from __future__ import annotations

import asyncio
import contextlib
import hmac
import json
import logging
import os
import re
import shutil
import threading
import time
from collections.abc import Callable
from dataclasses import asdict, replace
from pathlib import Path
from typing import Literal
from urllib.parse import urlparse

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, StrictStr

try:
    from pydantic import field_validator as validates
except ImportError:  # pydantic 1: o do Android, onde não existe pydantic-core
    from pydantic import validator as validates  # type: ignore[no-redef]
from starlette.background import BackgroundTask
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.requests import HTTPConnection
from starlette.types import ASGIApp, Receive, Scope, Send

import trackport
from trackport import (
    datadir,
    deletion,
    edges,
    library,
    listjob,
    loudness,
    matcher,
    notice,
    origin,
    preview,
    review,
    songlock,
    swap,
    trash,
    userdata,
    ytdlp,
)
from trackport import folders as fold
from trackport.errors import (
    LIST_EMPTY,
    LIST_PAGE_TEXT,
    LIST_TOO_LONG,
    PLAYLIST_BUSY,
    PLAYLIST_DELETING,
    PLAYLIST_EXISTS,
    CodedError,
)
from trackport.folders import FolderSettings
from trackport.jobs import Dest, JobManager
from trackport.lyrics import LyricsStore, SourceError, saved_unknown
from trackport.lyrics_saver import LyricsSaver, Pending
from trackport.models import Collection
from trackport.refresh import Refresh, RefreshError
from trackport.sources import check_saved_source, resolve, spotify_list
from trackport.uiprefs import MAX_KEYS as MAX_UI_PREFS
from trackport.uiprefs import MAX_TOTAL as UI_PREFS_TOTAL
from trackport.uiprefs import UiPrefs
from trackport.web import opener

FORWARDED_HEADERS = ("forwarded", "x-forwarded-for", "x-forwarded-host", "x-real-ip")

STATIC_DIR = Path(__file__).parent / "static"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: https:; font-src 'self'; connect-src 'self'; "
    "frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
)
KEEPALIVE_SECONDS = 15
MANUAL_QUERIES = 2  # buscas manuais (texto ou link) ao mesmo tempo
SUSPECT_SECONDS = 3  # diferença de duração (origem x áudio) acima da qual a música é conferida
SUSPECT_MAX = 50
CHECK_TTL = 120  # segundos que a lista conferida vale para o download
TOKEN_COOKIE = "trackport_token"
TOKEN_HEADER = "x-trackport-token"


class TokenMiddleware:
    """Recusa todo pedido sem o token desta abertura: API, página, estáticos, eventos e áudio.

    Vale o cookie ou o cabeçalho, nunca a query string (ela vaza para históricos e registros).
    Fica por fora de todos os outros middlewares, então nada roda antes dele."""

    def __init__(self, app: ASGIApp, token: str) -> None:
        self.app = app
        self._token = token.encode()

    def _allowed(self, scope: Scope) -> bool:
        conn = HTTPConnection(scope)
        given = (conn.cookies.get(TOKEN_COOKIE), conn.headers.get(TOKEN_HEADER))
        # em bytes: compare_digest recusa str com caracteres fora do ASCII (viraria erro 500)
        return any(
            value is not None and hmac.compare_digest(value.encode("utf-8", "replace"), self._token)
            for value in given
        )

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] not in ("http", "websocket") or self._allowed(scope):
            await self.app(scope, receive, send)
        elif scope["type"] == "http":
            await JSONResponse({"detail": "token ausente ou inválido"}, status_code=403)(scope, receive, send)
        else:
            await send({"type": "websocket.close", "code": 1008})  # violação de política


LIST_NAME_MAX = 120  # caracteres do nome de uma playlist de lista colada
# corpo do pedido da lista colada: o texto (até 1 MB) dentro de um JSON, com folga para os escapes
LIST_BODY_MAX = 2 * spotify_list.MAX_BYTES + 4096
# o JSON pode escrever um caractere com até 6 bytes (um caractere de controle vira \u e 4 dígitos):
# cabe qualquer conjunto que UiPrefs aceita
UI_PREFS_BODY_MAX = 6 * UI_PREFS_TOTAL + 4096
BAD_REQUEST = "Pedido inválido"
# excluir playlist: o que impede agora (a tela mostra o texto e escolhe pelo código)
BUSY_DOWNLOADS, BUSY_REVIEW, BUSY_LOUDNESS = "busy_downloads", "busy_review", "busy_loudness"
MSG_BUSY_DOWNLOADS = "Há downloads rodando. Espere terminarem (ou cancele) e tente de novo."
MSG_BUSY_REVIEW = "Há escolhas ou trocas de áudio na fila. Espere terminarem e tente de novo."
MSG_BUSY_LOUDNESS = "A medição de volume está rodando. Espere terminar e tente de novo."
MSG_DELETING_LOUDNESS = "Uma playlist está sendo excluída. Tente de novo em instantes."
MSG_INVALID_AUDIO = "áudio inválido"
MSG_NAME_TAKEN = "Já existe uma playlist com esse nome. Escolha outro nome."
MSG_SONG_BUSY = "Essa música está em uso agora. Tente de novo em instantes."
MSG_DELETING_ADD = "Essa playlist está sendo excluída."
# no Android a troca de áudio e a análise de volume (arquivos que a pasta Música recusa) ainda não existem
ANDROID_UNSUPPORTED = "android_unsupported"
MSG_ANDROID_SWAP = "Trocar o áudio de uma música ainda não está disponível no Android."
MSG_ANDROID_LOUDNESS = "Analisar o volume ainda não está disponível no Android."


class UiPrefsIn(BaseModel):
    # None apaga a chave; o tamanho de cada valor e o total são conferidos em UiPrefs. O limite de
    # chaves fica no validador, e não em Field(max_length), que o pydantic 1 (Android) não aceita
    changes: dict[str, StrictStr | None]  # Strict: o pydantic 1 faria de 3 o texto "3"

    @validates("changes")
    @classmethod
    def _few_changes(cls, changes: dict[str, str | None]) -> dict[str, str | None]:
        if len(changes) > MAX_UI_PREFS:
            raise ValueError("preferências demais")
        return changes


class LinkIn(BaseModel):
    link: str = Field(min_length=1, max_length=2048)


class JobIn(LinkIn):
    remove_missing: bool = False  # tirar da playlist as faixas que saíram dela na origem
    # onde guardar, só para link de uma música (um dos três; sem nenhum, a playlist com o nome do link)
    loose: bool = False  # só em "Todas as músicas"
    playlist: str | None = Field(default=None, max_length=255)  # a pasta de uma playlist que existe
    new_playlist: str | None = Field(default=None, max_length=255)


class SongToPlaylistIn(BaseModel):
    song_id: str = Field(min_length=1, max_length=64)
    playlist: str | None = Field(default=None, max_length=255)  # a pasta de uma playlist que existe
    new_playlist: str | None = Field(default=None, max_length=255)  # ou o nome de uma nova


class SongFromPlaylistIn(BaseModel):
    song_id: str = Field(min_length=1, max_length=64)
    playlist: str = Field(min_length=1, max_length=255)


class CheckIn(BaseModel):
    link: str | None = Field(default=None, max_length=2048)
    playlist: str | None = Field(default=None, max_length=255)  # pasta da biblioteca (usa o link guardado)


class ChooseIn(BaseModel):
    # o id do áudio: o vídeo do YouTube ou `artista/faixa` do SoundCloud; a rota confere com o serviço
    video_id: str = Field(min_length=1, max_length=255)
    service: str | None = Field(default=None, max_length=32)  # sem ele, YouTube Music


class ManualSearchIn(BaseModel):
    query: str = Field(min_length=1, max_length=200)


class ReviewLinkIn(BaseModel):
    link: str = Field(min_length=1, max_length=500)


class OutputDirIn(BaseModel):
    path: str | None = Field(default=None, max_length=1024)  # None: volta para Músicas/TrackPort


class PreviewIn(BaseModel):
    kind: str
    id: str
    video_id: str
    service: str | None = None  # sem ele, YouTube Music


class FailedChooseIn(BaseModel):
    playlist: str = Field(min_length=1, max_length=255)  # nome da pasta, como a Biblioteca lista
    file: str = Field(min_length=1, max_length=255)  # o nome planejado da faixa, como o aviso lista


class FolderIn(BaseModel):
    playlist: str | None = Field(default=None, max_length=255)  # None: "Todas as músicas"


class DeletePreviewIn(BaseModel):
    playlist: str = Field(min_length=1, max_length=255)  # nome da pasta, como a Biblioteca lista


class DismissFailedIn(BaseModel):
    playlist: str = Field(min_length=1, max_length=255)  # nome da pasta, como a Biblioteca lista


class DeleteIn(DeletePreviewIn):
    mode: Literal["playlist", "songs"]
    stamp: str = Field(min_length=1, max_length=64)  # o plano que a pessoa viu


class RefreshRetryIn(BaseModel):
    name: str = Field(min_length=1, max_length=255)  # nome da pasta da playlist


class RefreshDownloadIn(BaseModel):
    # nomes das pastas; o servidor confere cada um. O limite fica no validador, e não em Field(max_length),
    # que o pydantic 1 (Android) não aceita em lista
    names: list[str]

    @validates("names")
    @classmethod
    def _short_names(cls, names: list[str]) -> list[str]:
        if len(names) > 1000:
            raise ValueError("nomes demais")
        if any(len(n) > 255 for n in names):
            raise ValueError("nome grande demais")
        return names


class PlayedIn(BaseModel):
    id: str = Field(min_length=1, max_length=64)


class LyricsSourceIn(BaseModel):
    source: Literal["lrclib", "youtube_music"]
    replace: bool = False  # confirma a troca de um .lrc sem a fonte gravada (antigo ou feito à mão)


def sse(event: str, data: dict) -> str:
    """Formata uma mensagem Server-Sent Events."""
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


# ───────────── visão de fora deste computador ─────────────
# Na rede ou por um proxy, a API não mostra caminhos do servidor (revelam o usuário do sistema e
# as pastas): só o nome da pasta da playlist e o nome de cada arquivo.


def _clean_text(text: str, root: Path) -> str:
    for full in {str(root), str(root.resolve())}:
        text = text.replace(full, root.name)
    return text.replace(str(Path.home()), "~")


def _outside_track(track: dict, root: Path) -> dict:
    return {
        **track,
        "file": Path(track["file"]).name if track.get("file") else "",
        "error": _clean_text(track.get("error") or "", root),
    }


def outside_job(job: dict, root: Path) -> dict:
    out = {
        **job,
        "outdir": Path(job["outdir"]).name if job.get("outdir") else "",
        "error": _clean_text(job.get("error") or "", root),
    }
    if "tracks" in job:
        out["tracks"] = [_outside_track(t, root) for t in job["tracks"]]
    return out


def outside_event(event: str, data: dict, root: Path) -> dict:
    """O evento como um cliente de fora deste computador deve recebê-lo."""
    if event == "job":
        return outside_job(data, root)
    if event == "track":
        return {**data, "track": _outside_track(data["track"], root)}
    if event == "snapshot":
        return {**data, "jobs": [outside_job(j, root) for j in data.get("jobs", [])]}
    return data


def collection_preview(col: Collection) -> dict:
    return {
        "name": col.name,
        "tracks": [
            {
                "title": t.title,
                "artist": t.artist,
                "album": t.album,
                "duration": t.duration,
                "cover_url": t.cover_url,
            }
            for t in col.tracks
        ],
    }


def dependencies() -> dict:
    runtime = ytdlp.find_js_runtime()
    qjs = ytdlp.quickjs_path()
    if runtime is None and qjs and Path(qjs).is_file():
        runtime = "quickjs"
    return {"ffmpeg": bool(shutil.which("ffmpeg")), "js_runtime": runtime}


def _open_folder(path: Path) -> None:
    opener.open_folder(path)


class ClosingStreamingResponse(StreamingResponse):
    """Resposta em pedaços que fecha o arquivo ao terminar, de qualquer jeito. O `background` do Starlette
    não roda quando o cliente some no meio do envio, então o fechamento fica aqui, num `finally`."""

    def __init__(self, close: Callable[[], None], *args, **kwargs) -> None:
        super().__init__(*args, **kwargs)
        self._close = close

    async def __call__(self, scope, receive, send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            self._close()


# Os arquivos de assets/ têm o hash do conteúdo no nome: o mesmo nome nunca muda de conteúdo.
IMMUTABLE = "public, max-age=31536000, immutable"


class AppFiles(StaticFiles):
    """A interface compilada. O index.html e os arquivos sem hash no nome são conferidos a cada abertura:
    sem isso, depois de uma atualização a janela podia reaproveitar o index.html da versão anterior, que
    aponta para arquivos que já não existem, e a tela ficava só com o fundo."""

    def file_response(self, full_path, stat_result, scope, status_code=200):
        response = super().file_response(full_path, stat_result, scope, status_code)
        hashed = scope["path"].startswith("/assets/")
        response.headers["Cache-Control"] = IMMUTABLE if hashed else "no-cache"
        return response


def create_app(
    manager: JobManager,
    *,
    allowed_hosts: list[str],
    local: bool = True,
    static_dir: Path | None = STATIC_DIR,
    resolver=resolve,
    folders: FolderSettings | None = None,
    out_locked: bool = False,
    token: str | None = None,
    android: bool = False,
    previews: preview.Previews | None = None,
    ui_prefs: UiPrefs | None = None,
    update_check: notice.Checker | None = None,
    trash_bin: Callable[[Path], trash.Trash] | None = None,
    save_lyrics: bool = False,
    window_front: Callable[[], bool] | None = None,
    instance=None,
) -> FastAPI:
    """token: exigido em todo pedido (cookie ou cabeçalho). android: modo do app no celular, sem
    as rotas que só fazem sentido no computador; exige o token. save_lyrics: guarda em segundo plano a
    letra das músicas baixadas, para tocar sem internet (o servidor de verdade liga; os testes, não)."""
    if (android or token is not None) and not token:
        # vazio bateria com um cookie vazio; no Android, sem token, qualquer app usaria o servidor
        raise ValueError("o modo Android exige um token, e ele não pode ser vazio")

    # a Lixeira da biblioteca (os testes passam uma de mentira: nunca a de verdade)
    make_bin = trash_bin or (lambda root: trash.Trash(root))
    # sobras de uma exclusão interrompida, resolvidas na abertura: o aviso fica até a pessoa fechar
    trash_notice: dict = {"value": None}

    def recover_trash(root: Path) -> None:
        try:
            done = deletion.recover(make_bin(root))
        except Exception as e:  # noqa: BLE001 — o app sobe mesmo assim; as sobras ficam para a próxima vez
            log = logging.getLogger("trackport.web")
            log.warning("Não consegui conferir a Lixeira: %s", e.__class__.__name__)
            return
        if done.restored or done.kept:
            trash_notice["value"] = {"restored": done.restored, "kept": done.kept}

    if previews is None:
        # prévia do Ouvir: pasta própria, nunca dentro da biblioteca; o evento só vale para quem está aqui
        previews = preview.Previews(
            datadir.data_dir() / "previas",
            avoid=lambda: [Path(manager.out_root)],
            on_change=lambda snap: manager.publish("preview", snap),
            in_process=android,  # no celular não há outro processo Python para baixar: roda numa thread
        )

    # Atualizar tudo: lê as playlists com link, uma por vez, e só informa; quem baixa é a confirmação
    refresh = Refresh(
        manager,
        resolver,
        lambda folder, link, col: playlist_summary(link, col, folder),
        lambda event, data: manager.publish(event, data),
        ttl=CHECK_TTL,
    )

    @contextlib.asynccontextmanager
    async def lifespan(_app: FastAPI):
        await asyncio.to_thread(manager.recover)  # troca de áudio que parou no meio: volta o que sumiu
        await asyncio.to_thread(recover_trash, Path(manager.out_root))  # exclusão que parou no meio
        try:
            await asyncio.to_thread(previews.open)  # limpa as sobras de quem fechou
        except (preview.PreviewError, OSError) as e:
            # sem pasta de prévias o Ouvir fica indisponível (a rota responde 409), mas o app sobe
            logging.getLogger("trackport.web").warning("Pasta das prévias indisponível: %s", e)
        if saver is not None:
            saver.start()
        yield
        try:
            await asyncio.to_thread(refresh.close)
        except Exception as e:  # noqa: BLE001 — o fechamento segue mesmo assim
            logging.getLogger("trackport.web").warning(
                "Não consegui parar a conferência: %s", e.__class__.__name__
            )
        if saver is not None:
            if stop_saver_events is not None:
                stop_saver_events()
            await asyncio.to_thread(saver.close)
        await asyncio.to_thread(previews.close)
        await asyncio.to_thread(manager.close)  # a fila de escolhas para de forma limpa

    # lida agora, e não na importação: no Android a casca informa a versão ao subir o servidor
    version = trackport.__version__
    # versão nova para quem roda pelo terminal (os testes passam uma busca de mentira: nunca a de verdade)
    checker = update_check or notice.Checker(version)
    app = FastAPI(
        title="TrackPort",
        version=version,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        lifespan=lifespan,
    )
    app.state.manager = manager
    app.state.refresh = refresh
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=allowed_hosts)

    def coded(status: int, code: str, detail: str, headers: dict | None = None) -> JSONResponse:
        """O único lugar que monta uma resposta com código: `detail` é texto, `code` é estável. As rotas
        chamam direto; quem levanta CodedError passa pelo tratador abaixo."""
        return JSONResponse({"detail": detail, "code": code}, status_code=status, headers=headers)

    @app.exception_handler(CodedError)
    async def coded_error(request: Request, exc: CodedError) -> JSONResponse:
        return coded(exc.status, exc.code, str(exc))

    @app.exception_handler(userdata.UserDataError)
    async def userdata_unavailable(_request: Request, exc: userdata.UserDataError) -> JSONResponse:
        return coded(503, "userdata_unavailable", str(exc))

    @app.middleware("http")
    async def guard(request: Request, call_next):
        if request.method not in SAFE_METHODS:
            origin = request.headers.get("origin")
            site = request.headers.get("sec-fetch-site")
            if site == "cross-site" or (origin and urlparse(origin).netloc != request.headers.get("host")):
                return JSONResponse({"detail": "origem não permitida"}, status_code=403)
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Content-Security-Policy", CSP)
        return response

    if token:
        # adicionado por último, roda primeiro: antes do guard, do Host, das rotas e dos estáticos
        app.add_middleware(TokenMiddleware, token=token)

    def android_refusal(message: str) -> JSONResponse | None:
        """No Android: a resposta 409 que recusa a operação, antes de qualquer arquivo; senão None."""
        return coded(409, ANDROID_UNSUPPORTED, message) if android else None

    def desktop_only() -> None:
        """No Android não há gerenciador de arquivos para abrir nem seletor de pastas do sistema:
        a rota não existe."""
        if android:
            raise HTTPException(404, "indisponível no Android")

    def job_or_404(job_id: str, request: Request | None = None) -> dict:
        """request: quem pediu; de fora deste computador, sem os caminhos do servidor."""
        snap = manager.snapshot(job_id)
        if not snap:
            raise HTTPException(404, "job não encontrado")
        if request is not None and not from_here(request):
            return outside_job(snap, Path(manager.out_root))
        return snap

    @app.get("/api/health")
    def health(request: Request) -> dict:
        # "local": a interface mostra abrir pasta, seletor e configurações só para quem está aqui
        here = from_here(request)
        body = {
            "status": "ok",
            "version": version,
            "local": here,
            "dependencies": dependencies(),
            # excluir playlist: só aqui e só com uma Lixeira que o TrackPort sabe usar
            "trash": here and make_bin(Path(manager.out_root)).supported,
        }
        if android:
            body["android"] = True
        if instance is not None and "prova" in request.query_params:
            # a outra abertura do TrackPort confere que este servidor é o dela (instance.py)
            body["prova"] = instance.respond(request.query_params["prova"])
        return body

    def from_here(request: Request) -> bool:
        """Pedido deste computador, sem ninguém de fora no caminho (proxy reverso, mesmo no próprio
        computador, manda cabeçalhos X-Forwarded-*)."""
        return local and not any(h in request.headers for h in FORWARDED_HEADERS)

    def require_local(request: Request) -> None:
        """Ações que mexem em pastas, abrem janelas ou mudam configurações só valem com o TrackPort
        neste computador e sem ninguém de fora no caminho."""
        if not from_here(request):
            raise HTTPException(403, "disponível só quando o TrackPort roda neste computador")

    @app.post("/api/window/front")
    def window_to_front(request: Request) -> dict:
        """Outra abertura do TrackPort neste computador (o ícone, outro terminal) achou este rodando:
        a janela vem para a frente. "window": false quando ele roda no navegador."""
        require_local(request)
        return {"window": bool(window_front and window_front())}

    index = library.LibraryIndex(store=datadir.data_dir() / "library-index.json")
    picking = threading.Lock()
    # duração da origem lida pelo servidor na conferência da playlist (id da música -> segundos): é ela, e
    # nunca um valor do cliente, que vai para as opções de troca das músicas já baixadas
    durations: dict[str, int] = {}

    def settings(session: bool = True) -> dict:
        """session=False: como um pedido de fora vê (sem caminhos nem ações do computador)."""
        here = local and session  # neste computador e sem proxy no caminho
        root = Path(manager.out_root).resolve()
        return {
            # na rede ou por proxy, só o nome da pasta: o caminho completo revelaria o usuário do sistema
            "output_dir": str(root) if here else root.name,
            "output_locked": out_locked,
            # no Android a casca escolhe a pasta a cada abertura: ela é fixa
            "output_editable": here and folders is not None and not out_locked and not android,
            "default_output_dir": str(fold.default_output_dir()) if here and not android else "",
            "all_songs_dir": str(library.all_songs_dir(root)) if here else library.ALL_SONGS,
            "can_pick_folder": here
            and folders is not None
            and not out_locked
            and not android
            and fold.can_pick_folder(),
            "bitrate": manager.bitrate,
            "workers": manager.workers,
        }

    @app.get("/api/settings")
    def get_settings(request: Request) -> dict:
        return settings(session=from_here(request))

    # versão nova para quem roda pelo terminal, com a linha que atualiza (ver notice.py). O app do Windows
    # e o APK usam as próprias pontes; no Android a rota nem existe.
    @app.get("/api/update", dependencies=[Depends(desktop_only)])
    def check_update(request: Request) -> dict:
        require_local(request)
        try:
            found = checker.latest()
        except Exception:  # noqa: BLE001 — sem rede, GitHub fora ou resposta estranha: a interface avisa
            raise HTTPException(502, "não deu para consultar as versões no GitHub agora") from None
        if found is None:
            return {"latest": None, "url": None, "install": False, "command": None}
        line = notice.install_line()
        return {"latest": found.version, "url": found.page_url, "install": False, "command": line}

    # preferências da interface: a cópia que sobrevive à troca de porta (ver uiprefs.py). Só deste
    # computador: quem abre de outro aparelho tem o próprio endereço, que não muda.
    @app.get("/api/ui-prefs")
    def get_ui_prefs(request: Request) -> dict:
        require_local(request)
        if ui_prefs is None:
            raise HTTPException(404, "sem preferências guardadas no servidor")
        return {"prefs": ui_prefs.load()}

    @app.put("/api/ui-prefs", status_code=204)
    async def put_ui_prefs(request: Request) -> None:
        """O corpo é lido aqui (read_body, da lista colada), e não pelo FastAPI, para recusar o tamanho
        antes de carregar tudo."""
        require_local(request)
        if ui_prefs is None:
            raise HTTPException(404, "sem preferências guardadas no servidor")
        raw = await read_body(request, UI_PREFS_BODY_MAX)
        if raw is None:
            raise HTTPException(413, "preferências grandes demais")
        try:
            data = json.loads(raw.decode("utf-8"))
            # o pydantic 1 (Android) faria de uma lista um dicionário: o formato é conferido antes
            if not isinstance(data, dict) or not isinstance(data.get("changes"), dict):
                raise ValueError
            body = UiPrefsIn(**data)  # o ValidationError do pydantic 1 e do 2 é um ValueError
        except (UnicodeDecodeError, ValueError, RecursionError):
            raise HTTPException(422, "preferências inválidas") from None
        try:
            await asyncio.to_thread(ui_prefs.update, body.changes)
        except ValueError as e:
            raise HTTPException(422, str(e)) from None
        except OSError as e:
            raise HTTPException(500, f"não consegui gravar as preferências: {e}") from None

    def sync_library(path: Path) -> None:
        swap.recover_now(path)  # desfaz uma troca de áudio interrompida antes de mexer na biblioteca
        recover_trash(path)  # e as sobras de uma exclusão interrompida
        library.sync(path)

    @app.put("/api/settings/output-dir", dependencies=[Depends(desktop_only)])
    def set_output_dir(body: OutputDirIn, request: Request) -> dict:
        require_local(request)
        if folders is None or out_locked:
            raise HTTPException(
                409, "a pasta foi definida pelo comando (-o); reinicie sem ele para mudar aqui"
            )
        try:
            path = fold.check_output_dir(body.path) if body.path else fold.default_output_dir()
            if not body.path:
                path.mkdir(parents=True, exist_ok=True)
        except (ValueError, OSError) as e:
            raise HTTPException(400, str(e)) from None
        manager.out_root = path
        previews.forget_all()  # as opções mostradas eram da pasta de antes
        folders.save(path if body.path else None)
        threading.Thread(target=sync_library, args=(path,), name="library-sync", daemon=True).start()
        manager.publish("settings", settings(session=False))  # vai para todos os conectados
        return settings()

    # rotas só do computador: dependência (e não chamada no corpo) para o 404 vir antes da
    # validação do corpo do pedido
    @app.post("/api/settings/pick-folder", dependencies=[Depends(desktop_only)])
    def pick_output_dir(request: Request) -> dict:
        """Abre o seletor de pastas do sistema neste computador e devolve a escolha (sem salvar)."""
        require_local(request)
        if folders is None or out_locked or not fold.can_pick_folder():
            raise HTTPException(501, "seletor de pastas indisponível: digite o caminho")
        if not picking.acquire(blocking=False):
            raise HTTPException(409, "o seletor de pastas já está aberto")
        try:
            return {"path": fold.pick_folder(Path(manager.out_root))}
        except Exception as e:  # noqa: BLE001 — sem Tk/zenity/osascript: o usuário digita o caminho
            raise HTTPException(501, f"seletor de pastas indisponível: {e.__class__.__name__}") from None
        finally:
            picking.release()

    # ───────────── biblioteca ─────────────

    lyrics = LyricsStore()
    analysis = {"running": False, "done": 0, "total": 0}
    analysis_lock = threading.Lock()

    def ids_by_file(data: dict) -> dict[str, str]:
        return {s["file"]: s["id"] for s in data["songs"]}

    def favorite_ids(root: Path, data: dict) -> list[str]:
        ids = ids_by_file(data)
        return [ids[n] for n in userdata.favorites(root) if n in ids]

    def known_song(song_id: str) -> Path:
        """Arquivo da música pelo id listado (nunca um caminho do pedido); 404 se não existir."""
        path = index.path(song_id) if re.fullmatch(r"[0-9a-f]{16}", song_id) else None
        if not path:
            raise HTTPException(404, "música não encontrada")
        return path

    def add_ignored(root: Path, data: dict) -> None:
        """Em cada playlist, as músicas que a pessoa mandou ignorar e que ela ainda pede (`ignored`)."""
        skipped = review.ignored(root)
        for item in data["playlists"]:
            found = []
            names = [(pid, e) for pid, e in skipped.items() if item["name"] in e["playlists"]]
            order = library.read_meta(root / item["name"]).get("order") if names else None
            for pid, entry in names:
                # a que saiu da lista na origem não aparece mais aqui (a posta à mão não está em `order`)
                if order and entry["slots"].get(item["name"]) not in order and not entry.get("by_hand"):
                    continue
                t = review.track_of(entry)
                found.append({"id": pid, "title": t.title, "artist": t.artist})
            item["ignored"] = found

    @app.get("/api/library")
    def get_library(request: Request) -> dict:
        root = Path(manager.out_root)
        data = index.scan(root)
        data["favorites"] = favorite_ids(root, data)
        add_ignored(root, data)
        if from_here(request):
            data["trash_notice"] = trash_notice["value"]
        else:  # na rede ou por proxy, sem caminhos completos do servidor
            data["root"] = Path(data["root"]).name
            data["all_songs_dir"] = library.ALL_SONGS
        return data

    @app.get("/api/library/song/{song_id}")
    def song_details(song_id: str) -> dict:
        """Dados da música e de onde vieram a música e o áudio. `origin` e `audio` são null quando o
        arquivo não tem registro (os de antes: a origem nunca é adivinhada). Sem caminhos do servidor."""
        path = known_song(song_id)
        song = index.song(song_id)
        if not song:
            raise HTTPException(404, "música não encontrada")
        found_origin, found_audio = origin.read(path)
        return {
            "id": song.id,
            "title": song.title,
            "artist": song.artist,
            "album": song.album,
            "duration": song.duration,
            "origin": found_origin,
            "audio": found_audio,
        }

    @app.get("/api/library/cover/{song_id}")
    def library_cover(song_id: str) -> Response:
        if not re.fullmatch(r"[0-9a-f]{16}", song_id):
            raise HTTPException(404, "capa não encontrada")
        found = index.cover(song_id)
        if not found:
            raise HTTPException(404, "capa não encontrada")
        data, mime = found
        if mime not in ("image/jpeg", "image/png", "image/webp", "image/gif"):
            mime = "image/jpeg"
        return Response(data, media_type=mime, headers={"Cache-Control": "private, max-age=86400"})

    @app.get("/api/library/audio/{song_id}")
    def library_audio(song_id: str) -> FileResponse:
        """O MP3 para o player do app, com Range (avançar e voltar sem baixar tudo de novo)."""
        path = index.path(song_id) if re.fullmatch(r"[0-9a-f]{16}", song_id) else None
        if not path:
            raise HTTPException(404, "música não encontrada")
        return FileResponse(path, media_type="audio/mpeg", headers={"Cache-Control": "private, max-age=3600"})

    edge_cache = edges.EdgeCache()

    @app.get("/api/library/edges/{song_id}")
    def library_edges(song_id: str) -> dict:
        """Segundos mudos no começo e no fim da música, para o crossfade (null: não deu para medir)."""
        path = known_song(song_id)
        song = index.song(song_id)
        found = edge_cache.get(song_id, path, song.gain if song else None)
        return {"head": found.head, "tail": found.tail} if found else {"head": None, "tail": None}

    # ───────────── volume, letras, reproduções e favoritas ─────────────

    def run_analysis(root: Path) -> None:
        def progress(done: int, total: int) -> None:
            with analysis_lock:
                analysis.update(done=done, total=total)
            manager.publish("loudness", {"running": True, "done": done, "total": total})

        try:
            lib = library.all_songs_dir(root)
            paths = sorted(lib.glob("*.mp3")) if lib.is_dir() and not lib.is_symlink() else []
            loudness.analyze_missing(paths, progress)
        finally:
            with analysis_lock:
                analysis["running"] = False
                state = dict(analysis)
            manager.publish("loudness", state)

    @app.post("/api/library/loudness", status_code=202)
    def start_loudness(request: Request) -> dict:
        """Mede o volume das músicas que ainda não têm (em segundo plano)."""
        require_local(request)
        if android:
            raise CodedError(ANDROID_UNSUPPORTED, MSG_ANDROID_LOUDNESS, status=409)
        if not shutil.which("ffmpeg"):
            raise HTTPException(501, "o ffmpeg não foi encontrado")
        with analysis_lock:
            if analysis["running"]:
                raise HTTPException(409, "a análise de volume já está rodando")
            # a exclusão que tira músicas confere a análise com esta trava, depois de pôr a marca
            if manager.deleting.wide():
                raise CodedError(deletion.BUSY_DELETING, MSG_DELETING_LOUDNESS, status=409)
            analysis.update(running=True, done=0, total=0)
            state = dict(analysis)
        threading.Thread(
            target=run_analysis, args=(Path(manager.out_root),), name="loudness", daemon=True
        ).start()
        return state

    @app.get("/api/library/loudness")
    def loudness_status() -> dict:
        with analysis_lock:
            return dict(analysis)

    def lyrics_target(song_id: str) -> tuple[library.Song, Path, str | None]:
        """(música, o .lrc dela em "Todas as músicas", o vídeo do YouTube Music de onde o áudio veio).
        O vídeo vem das tags, já conferido; None se o áudio é de outro serviço ou se as tags não dizem."""
        path = known_song(song_id)
        song = index.song(song_id)
        if not song:
            raise HTTPException(404, "música não encontrada")
        lrc = library.all_songs_dir(Path(manager.out_root)) / f"{path.stem}.lrc"
        audio = origin.read(path)[1]
        video = audio["video_id"] if audio and audio["service"] == origin.YOUTUBE_MUSIC else None
        return song, lrc, video

    def lyrics_reply(song_id: str, found, video: str | None) -> dict:
        return {
            "synced": found.synced,
            "instrumental": found.instrumental,
            "source": found.source,
            "origin": found.origin,
            "other": lyrics.other(song_id, found, video),
            "lines": found.lines,
        }

    @app.get("/api/library/lyrics/{song_id}")
    def library_lyrics(song_id: str) -> dict:
        song, lrc, video = lyrics_target(song_id)
        try:
            found = lyrics.get(song, lrc, video)
        except SourceError:
            raise HTTPException(502, "não consegui falar com o serviço de letras") from None
        if not found:
            raise HTTPException(404, "Letra não encontrada")
        return lyrics_reply(song_id, found, video)

    @app.post("/api/library/lyrics/{song_id}/source")
    def library_lyrics_source(song_id: str, body: LyricsSourceIn) -> dict:
        """Busca a letra só na fonte pedida e, se achar, troca o .lrc. Vale de outro aparelho da rede, como
        o GET (que também grava o .lrc): nada do pedido vira caminho ou endereço."""
        song, lrc, video = lyrics_target(song_id)
        if not body.replace and saved_unknown(lrc):
            raise HTTPException(409, "A letra salva será substituída.")
        try:
            found = lyrics.switch(song, lrc, body.source, video)
        except SourceError:
            raise HTTPException(502, "não consegui falar com o serviço de letras") from None
        if not found:
            raise HTTPException(404, "Esta fonte não tem a letra.")
        return lyrics_reply(song_id, found, video)

    # ───────────── letras guardadas para tocar sem internet ─────────────

    def lyrics_pending() -> list[Pending]:
        """As músicas da biblioteca sem .lrc, das mais novas para as mais antigas, inclusive as que nenhuma
        fonte tem: a rodada guarda a anotação só das que aparecem aqui. Nada enquanto músicas saem da
        biblioteca: a rodada seguinte confere."""
        if manager.deleting.wide():
            return []
        root = Path(manager.out_root)
        lib = library.all_songs_dir(root)
        if not lib.is_dir() or lib.is_symlink():
            return []
        out = []
        for s in index.scan(root)["songs"]:
            path = index.path(s["id"])
            if path is None:
                continue
            lrc = lib / f"{path.stem}.lrc"
            if not (lrc.exists() or lrc.is_symlink()):
                out.append(Pending(str(path), s["id"]))
        return out

    def lyrics_fetch(song_id: str) -> bool | None:
        """Busca e guarda a letra (a mesma busca da tela da letra). True: o .lrc existe agora."""
        if manager.deleting.wide():
            return None
        try:
            song, lrc, video = lyrics_target(song_id)
        except HTTPException:
            return None  # saiu da biblioteca
        had = lrc.exists()
        lyrics.get(song, lrc, video)
        if index.path(song_id) is None:  # a música saiu enquanto a letra era buscada: a letra sai junto
            if not had:
                with contextlib.suppress(OSError):
                    if lrc.is_file() and not lrc.is_symlink():
                        lrc.unlink()
            return None
        return lrc.is_file()

    saver = LyricsSaver(lyrics_pending, lyrics_fetch) if save_lyrics else None
    app.state.lyrics_saver = saver

    def kick_saver(event: str, data: dict) -> None:
        """Música nova na biblioteca (download de playlist ou escolha que terminou): rodada logo."""
        track = data.get("track") if event == "track" else None
        if saver is not None and (
            (isinstance(track, dict) and track.get("status") == "done") or event == "review"
        ):
            saver.kick()

    stop_saver_events = manager.subscribe(kick_saver) if saver is not None else None

    @app.post("/api/library/played")
    def library_played(body: PlayedIn) -> dict:
        path = known_song(body.id)
        userdata.record_play(Path(manager.out_root), path.name)
        return {"ok": True}

    @app.get("/api/library/stats")
    def library_stats() -> dict:
        root = Path(manager.out_root)
        ids = ids_by_file(index.scan(root))
        data = userdata.stats(root)
        recent = [ids[n] for n in data["recent"] if n in ids][: userdata.LIST_MAX]
        counted = [(ids[n], e["count"]) for n, e in data["plays"].items() if n in ids and isinstance(e, dict)]
        counted.sort(key=lambda x: -x[1])
        return {"recent": recent, "top": [{"id": i, "count": c} for i, c in counted[: userdata.LIST_MAX]]}

    def set_favorite(song_id: str, on: bool) -> dict:
        path = known_song(song_id)
        root = Path(manager.out_root)
        userdata.set_favorite(root, path.name, on)
        return {"favorites": favorite_ids(root, index.scan(root))}

    @app.put("/api/library/favorites/{song_id}")
    def add_favorite(song_id: str) -> dict:
        return set_favorite(song_id, True)

    @app.delete("/api/library/favorites/{song_id}")
    def remove_favorite(song_id: str) -> dict:
        return set_favorite(song_id, False)

    @app.post("/api/library/open", dependencies=[Depends(desktop_only)])
    def open_library_folder(body: FolderIn, request: Request) -> dict:
        require_local(request)
        folder = index.folder(Path(manager.out_root), body.playlist)
        if not folder or not folder.is_dir():
            raise HTTPException(404, "pasta não encontrada")
        _open_folder(folder.resolve())
        return {"ok": True}

    # ───────────── músicas e playlists à mão ─────────────

    def new_playlist_folder(root: Path, name: str) -> Path:
        """A pasta para uma playlist nova com esse nome. 422 se o nome não serve; 409 se ela já existe. Uma
        feita à mão que ficou sem nada (e por isso não aparece na Biblioteca) dá lugar à nova."""
        name = playlist_name(name)
        found = library.find_playlist(root, name)
        if found is not None and not library.drop_if_empty(found):
            raise CodedError(PLAYLIST_EXISTS, MSG_NAME_TAKEN, status=409)
        # o nome já vem limpo (`safe_name`); o caminho pronto é conferido de novo antes de criar a pasta
        base = os.path.join(os.path.abspath(root), "")
        path = os.path.normpath(os.path.join(base, library.playlist_dir(root, name).name))
        if not path.startswith(base):
            raise HTTPException(422, BAD_REQUEST)
        return root / path[len(base) :]

    @app.post("/api/playlists/add")
    def add_to_playlist(body: SongToPlaylistIn):
        """Põe uma música da biblioteca numa playlist que existe (`playlist`) ou numa nova
        (`new_playlist`). `added` falso: ela já estava lá. As atualizações da playlist não a tiram."""
        root = Path(manager.out_root)
        if (body.playlist is None) == (body.new_playlist is None):
            raise HTTPException(422, BAD_REQUEST)
        src = known_song(body.song_id)
        created = body.new_playlist is not None
        if created:
            folder = new_playlist_folder(root, body.new_playlist)
        else:
            folder = playlist_to_delete(root, body.playlist)
        if manager.deleting.blocks(folder):
            raise CodedError(PLAYLIST_DELETING, MSG_DELETING_ADD, status=409)
        try:
            if created and not library.create_playlist(folder):
                raise CodedError(PLAYLIST_EXISTS, MSG_NAME_TAKEN, status=409)
            added = library.add_song(root, folder, src, copy=manager.playlist_copies)
        except songlock.Busy:
            if created:
                library.drop_if_empty(folder)
            return coded(409, "in_use", MSG_SONG_BUSY)
        except OSError:
            if created:
                library.drop_if_empty(folder)
            return coded(500, "save_failed", "não consegui pôr a música na playlist")
        return {"playlist": folder.name, "added": added, "created": created}

    @app.post("/api/playlists/remove")
    def remove_from_playlist(body: SongFromPlaylistIn):
        """Tira da playlist uma música que a pessoa pôs à mão (ela continua em "Todas as músicas"). As da
        origem não saem por aqui: voltariam na próxima atualização. Sem nada dentro, uma playlist feita à
        mão deixa de existir."""
        root = Path(manager.out_root)
        src = known_song(body.song_id)
        folder = playlist_to_delete(root, body.playlist)
        try:
            removed = listjob.remove_mine(folder, root, src.stem)
        except OSError:
            return coded(500, "save_failed", "não consegui tirar a música da playlist")
        if removed is None:
            return coded(409, "not_mine", "só dá para tirar daqui as músicas que você adicionou")
        if not removed:
            return coded(409, "in_use", MSG_SONG_BUSY)
        gone = False
        with contextlib.suppress(review.StoreError):
            if not review.in_playlist(root, folder.name):  # uma música pode estar esperando a escolha nela
                gone = library.drop_if_empty(folder)
        return {"ok": True, "gone": gone}

    # ───────────── excluir playlist ─────────────

    def playlist_to_delete(root: Path, name: str) -> Path:
        """A pasta de uma das playlists listadas, pelo nome exato (nunca um caminho do pedido)."""
        folder = index.folder(root, name)
        if folder is None or not deletion.is_playlist(root, folder):
            raise HTTPException(404, deletion.MSG_NOT_FOUND)
        return folder

    def deletion_busy(root: Path, folder: Path, wide: bool) -> deletion.DeleteError | None:
        """O que impede a exclusão agora. Chamado com a marca já posta: o que começar depois espera ou
        recusa."""
        if manager.deletion_busy(folder, wide=wide):
            return deletion.DeleteError(BUSY_DOWNLOADS, MSG_BUSY_DOWNLOADS)
        if manager.review.deletion_busy(root, wide=wide):
            return deletion.DeleteError(BUSY_REVIEW, MSG_BUSY_REVIEW)
        if wide:
            with analysis_lock:
                if analysis["running"]:
                    return deletion.DeleteError(BUSY_LOUDNESS, MSG_BUSY_LOUDNESS)
        return None

    @app.post("/api/playlists/delete/preview")
    def delete_preview(body: DeletePreviewIn, request: Request) -> dict:
        """O que a exclusão faria: números e nomes das músicas, sem caminhos. Nada é mudado."""
        require_local(request)
        root = Path(manager.out_root)
        folder = playlist_to_delete(root, body.playlist)
        try:
            plan = deletion.plan(root, folder)
        except OSError:
            raise HTTPException(404, deletion.MSG_NOT_FOUND) from None
        try:
            make_bin(root).check([folder])
            plan["trash"] = {"ok": True, "code": "", "message": ""}
        except trash.TrashError as e:
            plan["trash"] = {"ok": False, "code": e.code, "message": e.message}
        return plan

    @app.post("/api/playlists/delete")
    def delete_playlist(body: DeleteIn, request: Request):
        """Manda a playlist (e, na opção "songs", as músicas que só estão nela) para a Lixeira, se o plano
        ainda é o que a pessoa viu. Se mudou, 409 com o código plan_changed e o plano novo."""
        require_local(request)
        root = Path(manager.out_root)
        folder = playlist_to_delete(root, body.playlist)
        try:
            result = deletion.delete(
                root,
                folder,
                body.mode,
                body.stamp,
                bin=make_bin(root),
                marks=manager.deleting,
                busy=lambda wide: deletion_busy(root, folder, wide),
                queue=manager.review,
            )
        except deletion.DeleteError as e:
            content: dict = {"detail": e.message, "code": e.code}
            if e.plan is not None:
                content["plan"] = e.plan
            return JSONResponse(content, status_code=e.status)
        manager.review_left(root, folder, set(result["pending_gone"]))
        return result

    @app.post("/api/library/dismiss-failed")
    def dismiss_failed(body: DismissFailedIn) -> dict:
        """Fecha o aviso "faixa não foi encontrada" da playlist: grava nos dados dela, e não volta ao
        recarregar. Um novo erro de download escreve o aviso de novo."""
        root = Path(manager.out_root)
        folder = playlist_to_delete(root, body.playlist)
        try:
            library.dismiss_failed(folder)
        except OSError:
            return coded(500, "save_failed", "não consegui guardar o fechamento do aviso")
        return {"ok": True}

    @app.delete("/api/library/trash-notice")
    def dismiss_trash_notice(request: Request) -> dict:
        require_local(request)
        trash_notice["value"] = None
        return {"ok": True}

    @app.post("/api/library/open-trash-safety", dependencies=[Depends(desktop_only)])
    def open_trash_safety(request: Request):
        """Abre, neste computador, a pasta de segurança da Lixeira (o que não pôde voltar sozinho)."""
        require_local(request)
        folder = Path(manager.out_root) / trash.SAFETY_DIR
        if folder.is_symlink() or not folder.is_dir():
            return coded(404, "not_found", "não há nada guardado na pasta de segurança")
        _open_folder(folder.resolve())
        return {"ok": True}

    @app.post("/api/library/open-old-audios", dependencies=[Depends(desktop_only)])
    def open_old_audios(request: Request):
        """Abre, neste computador, a pasta dos áudios antigos guardados (só o que não pôde ser apagado com
        segurança). Sem caminho vindo do cliente."""
        require_local(request)
        folder = swap.old_audios_dir(Path(manager.out_root))
        if folder.is_symlink() or not folder.is_dir():
            return coded(404, "not_found", "ainda não há áudios antigos guardados")
        _open_folder(folder.resolve())
        return {"ok": True}

    def read_link(link: str) -> Collection:
        """Lê a lista do link. CodedError segue com o código; o texto de um erro desconhecido nunca sai."""
        try:
            return resolver(link)
        except CodedError:
            raise
        except ValueError as e:
            raise HTTPException(400, str(e)) from None
        except Exception as e:  # noqa: BLE001 — erro do serviço vira resposta legível
            raise HTTPException(502, f"não consegui ler o link: {e.__class__.__name__}") from None

    @app.post("/api/resolve")
    def resolve_link(body: LinkIn, request: Request) -> dict:
        return collection_preview(read_link(body.link.strip()))

    @app.get("/api/jobs")
    def list_jobs(request: Request) -> list[dict]:
        jobs = manager.list_jobs()
        if from_here(request):
            return jobs
        return [outside_job(j, Path(manager.out_root)) for j in jobs]

    # lista lida pela conferência, reaproveitada pelo download logo em seguida (não lê duas vezes)
    checked: dict[str, tuple[float, Collection]] = {}

    def take_checked(link: str) -> Collection | None:
        hit = checked.pop(link, None)
        return hit[1] if hit and time.monotonic() - hit[0] < CHECK_TTL else None

    def job_dest(body: JobIn) -> Dest | None:
        """Onde guardar a música de um link de uma música só, ou None (a playlist com o nome do link)."""
        root = Path(manager.out_root)
        if sum((body.loose, body.playlist is not None, body.new_playlist is not None)) > 1:
            raise HTTPException(422, BAD_REQUEST)
        if body.loose:
            return Dest()
        if body.new_playlist is not None:
            return Dest(new_playlist_folder(root, body.new_playlist), new=True)
        if body.playlist is not None:
            return Dest(playlist_to_delete(root, body.playlist))
        return None

    @app.post("/api/jobs", status_code=201)
    def create_job(body: JobIn, request: Request) -> dict:
        link = body.link.strip()
        check_saved_source(link)
        job = manager.create_unless_busy(
            link,
            None,
            take_checked(link),
            body.remove_missing,
            check_link=True,
            dest=job_dest(body),
        )
        if job is None:  # a mesma playlist já está atualizando (inclusive pelo Atualizar tudo)
            raise CodedError(PLAYLIST_BUSY, status=409)
        return job_or_404(job.id, request)

    # ───────────── lista colada ─────────────

    async def read_body(request: Request, limit: int) -> bytes | None:
        """O corpo do pedido, ou None assim que passar de `limit` bytes (o resto nem é lido)."""
        declared = request.headers.get("content-length", "")
        if declared.isdigit() and int(declared) > limit:
            return None
        data = bytearray()
        async for chunk in request.stream():
            data += chunk
            if len(data) > limit:
                return None
        return bytes(data)

    def list_request(raw: bytes) -> tuple[str, str, bool]:
        """Nome, texto e `update` do pedido. Os erros são 422 com um texto fixo: nunca devolvem a entrada
        (o 422 padrão do FastAPI devolveria o texto colado)."""
        try:
            body = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError, RecursionError):
            raise HTTPException(422, BAD_REQUEST) from None
        if not isinstance(body, dict):
            raise HTTPException(422, BAD_REQUEST)
        name, text, update = body.get("name"), body.get("text"), body.get("update", False)
        if not isinstance(name, str) or not isinstance(text, str) or not isinstance(update, bool):
            raise HTTPException(422, BAD_REQUEST)
        return playlist_name(name), text, update

    def playlist_name(name: str) -> str:
        """O nome de uma playlist nova, conferido. 422 com um texto fixo se não serve."""
        name = name.strip()
        if not name:
            raise HTTPException(422, "Dê um nome para a playlist.")
        if len(name) > LIST_NAME_MAX:
            raise HTTPException(422, f"O nome da playlist pode ter até {LIST_NAME_MAX} caracteres.")
        try:
            name.encode("utf-8")
        except UnicodeEncodeError:
            raise HTTPException(422, BAD_REQUEST) from None
        # pasta escondida: some da Biblioteca e pode ser uma das pastas internas do TrackPort
        if name.startswith(".") or library.playlist_dir(manager.out_root, name).name.startswith("."):
            raise HTTPException(422, "O nome da playlist não pode começar com ponto.")
        return name

    @app.post("/api/lists", status_code=201)
    async def create_list(request: Request) -> dict:
        """Lista colada: só os ids das músicas saem do texto, e o texto nunca volta numa resposta. O corpo
        é lido aqui, e não pelo FastAPI, para recusar o tamanho antes de carregar tudo."""
        raw = await read_body(request, LIST_BODY_MAX)
        if raw is None:
            raise CodedError(LIST_TOO_LONG, status=413)
        name, text, update = list_request(raw)
        try:
            parsed = await asyncio.to_thread(spotify_list.parse_list, text, spotify_list.MAX_TRACKS)
        except spotify_list.ListTooLong:
            raise CodedError(LIST_TOO_LONG, status=413) from None
        if not parsed.ids:
            page = await asyncio.to_thread(spotify_list.looks_like_page_text, text)
            raise CodedError(LIST_PAGE_TEXT if page else LIST_EMPTY)
        ignored = {"duplicates": parsed.duplicates, "invalid": len(parsed.invalid)}
        job = await asyncio.to_thread(manager.create_list, name, parsed.ids, ignored=ignored, update=update)
        return job_or_404(job.id, request)

    @app.post("/api/jobs/{job_id}/retry", status_code=201)
    def retry_list(job_id: str, request: Request) -> dict:
        """Outro job com a mesma lista colada, para as músicas que não deu para ler."""
        job_or_404(job_id)
        job = manager.retry(job_id)
        if job is None:
            raise HTTPException(409, "Não há músicas desta lista para tentar de novo")
        return job_or_404(job.id, request)

    @app.post("/api/jobs/{job_id}/remove-missing")
    def remove_missing(job_id: str, request: Request) -> dict:
        """Tira da pasta da playlist as músicas que saíram da lista colada (continuam em "Todas as
        músicas"). Mexe em arquivos: só deste computador."""
        job_or_404(job_id)
        require_local(request)
        removed = manager.remove_missing(job_id)
        if removed is None:
            raise HTTPException(409, "Só dá para tirar músicas de uma lista colada que terminou")
        return {"removed": removed, "job": job_or_404(job_id, request)}

    def find_suspects(root: Path, folder: Path, present: list) -> list[dict]:
        """Músicas que já estão na pasta e cuja duração difere mais de SUSPECT_SECONDS da origem (as duas
        conhecidas), sem escolha, troca nem confirmação da pessoa. Até SUSPECT_MAX, as mais longe primeiro.
        A duração da origem é a que o servidor acabou de ler na lista e fica guardada para as opções de
        troca."""
        if not present:
            return []
        lib = library.all_songs_dir(root)
        chosen = review.choices(root)
        confirmed = userdata.audio_confirmed(root)
        found = []
        for t, name in present:
            if t.duration <= 0 or review.track_key(t) in chosen:
                continue
            path = lib / f"{name}.mp3"
            if path.is_symlink() or not path.is_file():
                path = folder / f"{name}.mp3"
            if path.is_symlink() or not path.is_file():
                continue
            try:
                song = index.song_at(path)
                signature = library.audio_signature(path)
            except OSError:
                continue
            if song.duration <= 0 or abs(song.duration - t.duration) <= SUSPECT_SECONDS:
                continue
            if confirmed.get(path.name) == signature or (origin.read(path)[1] or {}).get("chosen"):
                continue
            found.append((abs(song.duration - t.duration), song, t))
        found.sort(key=lambda x: -x[0])
        if len(durations) > 5000:
            durations.clear()
        out = []
        for _, song, t in found[:SUSPECT_MAX]:
            durations[song.id] = t.duration
            out.append(
                {
                    "song_id": song.id,
                    "title": t.title,
                    "artist": t.artist,
                    "source_duration": t.duration,
                    "file_duration": song.duration,
                }
            )
        return out

    def playlist_summary(link: str, col: Collection, folder: Path | None = None) -> dict:
        """A conferência de uma lista já lida contra a pasta da playlist: faixas novas, as que falharam da
        outra vez, as que saíram, as que esperam escolha e as de duração diferente. Sem `folder`, usa a
        pasta do nome da lista; o Atualizar tudo passa a pasta que já existe."""
        root = Path(manager.out_root)
        folder = folder or library.playlist_dir(root, col.name)
        # trava da playlist e depois as pendências: a mesma ordem de quem grava
        with library.playlist_lock(folder):
            waiting = {e["id"] for e in review.entries(root)}
            skipped = review.ignored(root)
            diff = library.compare(
                folder,
                col,
                pending=lambda t: review.track_key(t) in waiting,
                ignored=lambda t: review.track_key(t) in skipped,
            )
        brief = [{"title": t.title, "artist": t.artist} for t in diff["added"]]
        suspects = find_suspects(root, folder, diff["present"])
        return {
            "link": link,
            "name": col.name,
            "exists": diff["exists"],
            "total": len(col.tracks),
            "added": brief,
            "retry": [{"title": t.title, "artist": t.artist} for t in diff["retry"]],
            "removed": diff["removed"],
            # esperam a escolha da pessoa: não são novas, nem falhas, nem removidas
            "review": [
                {"id": review.track_key(t), "title": t.title, "artist": t.artist} for t in diff["review"]
            ],
            # a pessoa mandou ignorar: também à parte
            "ignored": [
                {"id": review.track_key(t), "title": t.title, "artist": t.artist} for t in diff["ignored"]
            ],
            # link de uma música: a pessoa escolhe onde guardar antes de baixar
            "single": col.single,
            "duration": col.tracks[0].duration if col.single else 0,
            "cover_url": col.tracks[0].cover_url if col.single else "",
            "title": col.tracks[0].title if col.single else "",
            "artist": col.tracks[0].artist if col.single else "",
            "kept": diff["kept"],
            "truncated": diff["truncated"],
            # já baixadas, mas com a duração do áudio diferente da da origem (a pessoa decide)
            "suspects": suspects,
            "limit": col.page_limit,
        }

    @app.post("/api/playlists/check")
    def check_playlist(body: CheckIn, request: Request) -> dict:
        """Lê a lista na origem e compara com a pasta: faixas novas, as que falharam da outra vez e
        as que saíram. Por link (Início) ou pelo nome da playlist na biblioteca (link guardado)."""
        root = Path(manager.out_root)
        link = (body.link or "").strip()
        if body.playlist:
            folder = index.folder(root, body.playlist)
            if not folder or not folder.is_dir():
                raise HTTPException(404, "playlist não encontrada")
            link = str(library.read_meta(folder).get("source", ""))
            if not link:
                raise HTTPException(409, "Essa playlist não guarda o link de origem: cole o link em Início")
        if not link:
            raise HTTPException(400, "informe o link")
        check_saved_source(link)  # Curtidas e lista colada não se leem de novo pelo link guardado
        col = read_link(link)
        now = time.monotonic()
        for k in [k for k, (t, _) in checked.items() if now - t > CHECK_TTL]:
            del checked[k]
        checked[link] = (now, col)
        return playlist_summary(link, col)

    # ───────────── atualizar tudo ─────────────

    def refresh_call(call, *args):
        try:
            return call(*args)
        except RefreshError as e:
            raise HTTPException(e.status, e.detail) from None

    @app.post("/api/refresh", status_code=202)
    def refresh_start(request: Request) -> dict:
        require_local(request)
        return refresh_call(refresh.start)

    @app.get("/api/refresh")
    def refresh_state(request: Request) -> dict:
        require_local(request)
        return refresh.snapshot()

    @app.post("/api/refresh/cancel")
    def refresh_cancel(request: Request) -> dict:
        require_local(request)
        return refresh.cancel()

    @app.post("/api/refresh/retry", status_code=202)
    def refresh_retry(body: RefreshRetryIn, request: Request) -> dict:
        require_local(request)
        return refresh_call(refresh.retry, body.name)

    @app.post("/api/refresh/download")
    def refresh_download(body: RefreshDownloadIn, request: Request) -> dict:
        require_local(request)
        return refresh_call(refresh.download, body.names)

    @app.get("/api/jobs/{job_id}")
    def get_job(job_id: str, request: Request) -> dict:
        return job_or_404(job_id, request)

    @app.post("/api/jobs/{job_id}/pause")
    def pause(job_id: str, request: Request) -> dict:
        job_or_404(job_id)
        if not manager.pause(job_id):
            raise HTTPException(409, "o job não está baixando")
        return job_or_404(job_id, request)

    @app.post("/api/jobs/{job_id}/resume")
    def resume(job_id: str, request: Request) -> dict:
        job_or_404(job_id)
        if not manager.resume(job_id):
            raise HTTPException(409, "o job não está pausado")
        return job_or_404(job_id, request)

    @app.post("/api/jobs/{job_id}/cancel")
    def cancel(job_id: str) -> dict:
        job_or_404(job_id)
        if not manager.cancel(job_id):
            raise HTTPException(409, "o job já terminou")
        return {"ok": True}

    @app.delete("/api/jobs/{job_id}", status_code=204)
    def remove(job_id: str) -> None:
        job_or_404(job_id)
        if not manager.remove(job_id):
            raise HTTPException(409, "cancele o job antes de removê-lo")

    @app.post("/api/jobs/{job_id}/open-folder", dependencies=[Depends(desktop_only)])
    def open_folder(job_id: str, request: Request) -> dict:
        snap = job_or_404(job_id)
        require_local(request)
        folder = Path(snap["outdir"]).resolve() if snap["outdir"] else None
        root = manager.out_root.resolve()
        if not folder or not folder.is_dir() or not folder.is_relative_to(root):
            raise HTTPException(404, "pasta não encontrada")
        _open_folder(folder)
        return {"ok": True}

    # ───────────── músicas que esperam a escolha da pessoa ─────────────

    manual = threading.BoundedSemaphore(MANUAL_QUERIES)

    def pending_track(pid: str):
        """A faixa da pendência (nunca por caminho); None se o id não é de uma pendência."""
        return manager.review.track(pid) if re.fullmatch(r"[0-9a-f]{16}", pid) else None

    @app.get("/api/review")
    def list_review() -> dict:
        return {"items": manager.review.items()}

    @app.post("/api/review/cancel-queued")
    def review_cancel_queued(request: Request):
        """Cancela as escolhas e trocas que ainda não começaram a baixar (as que começaram seguem)."""
        require_local(request)
        return {"cancelled": manager.review.cancel_queued()}

    @app.post("/api/review/clear")
    def review_clear(request: Request):
        """Tira da lista as trocas concluídas e canceladas. Nenhum arquivo é apagado."""
        require_local(request)
        return {"cleared": manager.review.clear_finished()}

    @app.post("/api/review/{pid}/retry", status_code=202)
    def review_retry(request: Request, pid: str):
        """Põe de volta na fila, com o mesmo áudio escolhido, uma troca ou escolha que deu erro."""
        require_local(request)
        if not re.fullmatch(r"[0-9a-f]{16}", pid):
            return coded(404, "not_found", "música não encontrada")
        if manager.review.has_swap(pid) and (refused := android_refusal(MSG_ANDROID_SWAP)):
            return refused
        try:
            state = manager.review.retry(pid)
        except review.Unknown:
            return coded(404, "not_found", "música não encontrada")
        except review.Conflict as e:
            return coded(409, "conflict", str(e))
        state = next((i["state"] for i in manager.review.items() if i["id"] == pid), state)
        return {"id": pid, "state": state}

    @app.post("/api/review/{pid}/choose", status_code=202)
    def review_choose(pid: str, body: ChooseIn):
        if manager.review.has_swap(pid) and (refused := android_refusal(MSG_ANDROID_SWAP)):
            return refused  # escolher o áudio de uma pendência (que baixa) continua valendo
        if pending_track(pid) is None:
            return coded(404, "not_found", "música não encontrada")
        if not origin.valid_audio(body.service, body.video_id):
            return coded(400, "invalid_video_id", MSG_INVALID_AUDIO)
        try:
            result = manager.review.choose(pid, body.video_id)
        except review.Unknown:
            return coded(404, "not_found", "música não encontrada")
        except review.Conflict as e:
            return coded(409, "conflict", str(e))
        state = next((i["state"] for i in manager.review.items() if i["id"] == pid), result)
        return {"id": pid, "state": state}

    @app.delete("/api/review/{pid}", status_code=204)
    def review_discard(pid: str):
        if re.fullmatch(r"[0-9a-f]{16}", pid) and manager.review.has_swap(pid):  # troca de áudio
            try:
                manager.review.discard(pid)
            except review.Conflict as e:
                return coded(409, "conflict", str(e))
            return Response(status_code=204)
        if pending_track(pid) is None:
            return coded(404, "not_found", "música não encontrada")
        try:
            manager.review.discard(pid)
        except review.Conflict as e:
            return coded(409, "conflict", str(e))
        return Response(status_code=204)

    @app.post("/api/review/{pid}/ignore")
    def review_ignore(pid: str):
        """A pessoa desistiu desta música: o aviso sai e nenhum download pergunta por ela de novo."""
        if pending_track(pid) is None:
            return coded(404, "not_found", "música não encontrada")
        try:
            manager.review.ignore(pid)
        except review.Conflict as e:
            return coded(409, "conflict", str(e))
        except review.StoreError:
            return coded(500, "save_failed", "não consegui guardar que essa música foi ignorada")
        return {"id": pid}

    @app.post("/api/review/{pid}/restore")
    def review_restore(pid: str):
        """Volta atrás: a música ignorada espera a escolha do áudio de novo."""
        if not re.fullmatch(r"[0-9a-f]{16}", pid):
            return coded(404, "not_found", "música não encontrada")
        try:
            restored = manager.review.restore(pid)
        except review.StoreError as e:
            return review_store_error(e)
        if not restored and pending_track(pid) is None:
            return coded(404, "not_found", "música não encontrada")
        return {"id": pid}

    def manual_lookup(pid: str, lookup):
        """Consulta manual (busca ou link): a faixa pela pendência, no máximo 2 consultas ao mesmo tempo."""
        track = pending_track(pid)
        if track is None:
            return coded(404, "not_found", "música não encontrada")
        return lookup_track(track, lookup)

    def lookup_track(track, lookup):
        if not manual.acquire(blocking=False):
            return coded(429, "busy", "muitas buscas ao mesmo tempo; tente de novo", {"Retry-After": "2"})
        try:
            return lookup(track)
        except matcher.InvalidLink:
            return coded(
                400, "invalid_link", "esse não é um link de vídeo do YouTube nem de uma faixa do SoundCloud"
            )
        except matcher.NotFound:
            return coded(404, "not_found", "não encontrei esse áudio")
        except matcher.SearchError as e:
            where = "no SoundCloud" if e.service == origin.SOUNDCLOUD else "no YouTube Music"
            return coded(502, "search_failed", f"não consegui buscar {where} agora")
        finally:
            manual.release()

    @app.post("/api/review/{pid}/search")
    def review_search(request: Request, pid: str, body: ManualSearchIn):
        query = body.query.strip()
        if not query:
            return coded(400, "invalid_query", "digite o que buscar")
        out = manual_lookup(pid, lambda t: {"candidates": [asdict(c) for c in matcher.search(query, t)]})
        if not isinstance(out, JSONResponse) and from_here(request):  # de fora não se ouve nem se registra
            previews.add(f"review:{pid}", [c["video_id"] for c in out["candidates"]])
        return out

    @app.post("/api/review/{pid}/link")
    def review_link(request: Request, pid: str, body: ReviewLinkIn):
        out = manual_lookup(pid, lambda t: {"candidate": asdict(matcher.from_link(body.link, t))})
        if not isinstance(out, JSONResponse) and from_here(request):
            previews.add(f"review:{pid}", [out["candidate"]["video_id"]])
        return out

    def review_store_error(e: review.StoreError) -> JSONResponse:
        if isinstance(e, review.StoreFull):
            return coded(409, "review_full", "há músicas demais esperando a sua escolha")
        return coded(500, "save_failed", "não consegui guardar essa música para conferir")

    @app.post("/api/jobs/{job_id}/tracks/{index}/choose")
    def job_track_choose(job_id: str, index: int):
        """ "Escolher o áudio" de uma faixa não encontrada do download: ela vira uma pendência sem opções
        (a pessoa busca ou cola um link na janela de sempre). Devolve o id da pendência."""
        job_or_404(job_id)
        try:
            pid = manager.choose_not_found(job_id, index)
        except review.StoreError as e:
            return review_store_error(e)
        if pid is None:
            return coded(409, "not_not_found", "essa música não está como não encontrada")
        return {"id": pid}

    @app.post("/api/library/failed/choose")
    def failed_choose(body: FailedChooseIn):
        """ "Escolher o áudio" de uma música não encontrada do aviso da playlist: ela vira uma pendência sem
        opções, nesta playlist. Devolve o id da pendência. A música é achada pelo nome planejado (nunca por
        um caminho do pedido)."""
        root = Path(manager.out_root)
        folder = playlist_to_delete(root, body.playlist)
        found = next(
            (
                f
                for f in library.read_meta(folder).get("failed", [])
                if isinstance(f, dict) and f.get("file") == body.file
            ),
            None,
        )
        name = found.get("file") if found is not None else None  # o nome guardado, nunca o do pedido
        if not isinstance(name, str) or not name or Path(name).name != name or name.startswith("."):
            return coded(404, "not_found", "música não encontrada")
        if found.get("status") != "not_found":
            return coded(409, "not_not_found", "essa música não está como não encontrada")
        if os.path.lexists(folder / f"{name}.mp3"):
            return coded(409, "already_there", "essa música já está na playlist")
        try:
            pid = review.add(root, review.failed_track(found), folder.name, name, None)
        except review.StoreError as e:
            return review_store_error(e)
        manager.review.notify()
        return {"id": pid}

    # ───────────── trocar o áudio de uma música da biblioteca ─────────────

    def swap_target(song_id: str):
        """(caminho, faixa pelas tags) de uma música de "Todas as músicas" pelo id listado (nunca por
        caminho do pedido); ou a resposta de erro. A duração da origem vem do servidor, nunca do cliente."""
        if refused := android_refusal(MSG_ANDROID_SWAP):
            return refused
        try:
            path = known_song(song_id)
        except HTTPException:
            return coded(404, "not_found", "música não encontrada")
        lib = library.all_songs_dir(Path(manager.out_root))
        try:
            in_library = path.parent.resolve() == lib.resolve()
        except OSError:
            in_library = False
        if not in_library or path.suffix.lower() != ".mp3":
            return coded(409, "not_in_library", "essa música não está em Todas as músicas")
        track = swap.track_from_file(path)
        return path, replace(track, duration=durations.get(song_id) or track.duration)

    @app.get("/api/library/song/{song_id}/audio")
    def song_audio(request: Request, song_id: str):
        """A música (pelas tags), o áudio de hoje e as opções de troca. Não baixa nada. A troca apaga o áudio
        antigo de vez: tudo dela só vale neste computador (a API não tem senha)."""
        require_local(request)
        got = swap_target(song_id)
        if isinstance(got, JSONResponse):
            return got
        path, track = got
        song = index.song(song_id)
        current = origin.read(path)[1]

        def options(t):
            found = matcher.find(replace(t, video_id="", audio_id=""))  # busca de verdade, sem vídeo fixo
            return {
                "options": [
                    {**asdict(c), "current": bool(current) and c.video_id == current["video_id"]}
                    for c in found.options
                ]
            }

        out = lookup_track(track, options)
        if isinstance(out, JSONResponse):
            return out
        previews.allow(f"swap:{song_id}", [o["video_id"] for o in out["options"]])
        return {
            "song": {
                "id": song_id,
                "title": track.title,
                "artist": track.artist,
                "album": track.album,
                "duration": song.duration if song else 0,
                "source_duration": track.duration,
            },
            "current": current,
            **out,
        }

    @app.post("/api/library/song/{song_id}/audio/search")
    def song_audio_search(request: Request, song_id: str, body: ManualSearchIn):
        require_local(request)
        got = swap_target(song_id)
        if isinstance(got, JSONResponse):
            return got
        query = body.query.strip()
        if not query:
            return coded(400, "invalid_query", "digite o que buscar")
        out = lookup_track(
            got[1],
            lambda t: {"candidates": [asdict(c) for c in matcher.search(query, replace(t, video_id=""))]},
        )
        if not isinstance(out, JSONResponse):
            previews.add(f"swap:{song_id}", [c["video_id"] for c in out["candidates"]])
        return out

    @app.post("/api/library/song/{song_id}/audio/link")
    def song_audio_link(request: Request, song_id: str, body: ReviewLinkIn):
        require_local(request)
        got = swap_target(song_id)
        if isinstance(got, JSONResponse):
            return got
        out = lookup_track(got[1], lambda t: {"candidate": asdict(matcher.from_link(body.link, t))})
        if not isinstance(out, JSONResponse):
            previews.add(f"swap:{song_id}", [out["candidate"]["video_id"]])
        return out

    @app.post("/api/library/song/{song_id}/audio/choose", status_code=202)
    def song_audio_choose(request: Request, song_id: str, body: ChooseIn):
        require_local(request)
        got = swap_target(song_id)
        if isinstance(got, JSONResponse):
            return got
        path, track = got
        if not origin.valid_audio(body.service, body.video_id):
            return coded(400, "invalid_video_id", MSG_INVALID_AUDIO)
        current = origin.read(path)[1]
        if current and current["video_id"] == body.video_id:
            return coded(409, "same_audio", "essa música já usa esse áudio")
        try:
            result = manager.review.choose_swap(song_id, path.name, track, body.video_id)
        except review.Conflict as e:
            return coded(409, "conflict", str(e))
        state = next(
            (i["state"] for i in manager.review.items() if i["id"] == song_id and i["type"] == "swap"), result
        )
        return {"id": song_id, "state": state}

    @app.post("/api/library/song/{song_id}/audio/confirm")
    def song_audio_confirm(song_id: str):
        """A pessoa diz que o áudio está certo: não avisar de novo para esse áudio (se o arquivo mudar,
        avisa de novo). Nunca troca nada."""
        try:
            path = known_song(song_id)
            signature = library.audio_signature(path)
        except HTTPException:
            return coded(404, "not_found", "música não encontrada")
        except OSError:
            return coded(404, "not_found", "música não encontrada")
        userdata.confirm_audio(Path(manager.out_root), path.name, signature)
        durations.pop(song_id, None)
        return {"ok": True}

    # ───────────── prévia do Ouvir (áudio temporário, só neste computador) ─────────────

    @app.post("/api/preview")
    def preview_start(request: Request, body: PreviewIn):
        require_local(request)
        if body.kind not in ("swap", "review"):
            return coded(400, "invalid_kind", "tipo inválido")
        if not re.fullmatch(r"[0-9a-f]{16}", body.id):
            return coded(400, "invalid_id", "música inválida")
        if not origin.valid_audio(body.service, body.video_id):
            return coded(400, "invalid_video_id", MSG_INVALID_AUDIO)
        key = f"{body.kind}:{body.id}"
        if body.kind == "review":
            # as opções guardadas da pendência já foram mostradas pelo evento `review`
            entry = review.get(Path(manager.out_root), body.id)
            ids = [o.get("video_id") for o in (entry or {}).get("options", []) if isinstance(o, dict)]
            previews.add(key, [i for i in ids if isinstance(i, str)])  # soma: não apaga busca e link
        try:
            return previews.start(key, body.video_id)
        except preview.PreviewError as e:
            return coded(403 if e.code == preview.errors.NOT_ALLOWED else 409, e.code, e.message)

    @app.get("/api/preview")
    def preview_current(request: Request):
        require_local(request)
        return previews.current()

    # o código do áudio vai no caminho, nunca na query (não fica em log nem em histórico)
    @app.get("/api/preview/audio/{token}")
    def preview_audio(request: Request, token: str):
        require_local(request)
        try:
            f = previews.open_audio(token)
        except preview.PreviewError as e:
            return coded(404, e.code, e.message)
        try:
            try:
                r = preview.byte_range(request.headers.get("range"), f.size)
            except preview.RangeNotSatisfiable:
                return Response(
                    status_code=416,
                    headers={"Content-Range": f"bytes */{f.size}", "X-Content-Type-Options": "nosniff"},
                    background=BackgroundTask(f.close),
                )
            headers = {**preview.range_headers(r, f.size), "X-Content-Type-Options": "nosniff"}
            return ClosingStreamingResponse(
                f.close,
                f.stream(r.start, r.end),
                status_code=206 if r.partial else 200,
                media_type=f.media_type,
                headers=headers,
            )
        except BaseException:
            f.close()  # nada foi devolvido: quem fecharia é a própria resposta
            raise

    @app.get("/api/preview/{preview_id}")
    def preview_status(request: Request, preview_id: str):
        require_local(request)
        try:
            return previews.status(preview_id)
        except preview.PreviewError as e:
            return coded(404, e.code, e.message)

    @app.delete("/api/preview/{preview_id}")
    def preview_cancel(request: Request, preview_id: str) -> dict:
        require_local(request)
        return {"cancelled": previews.cancel(preview_id)}

    @app.get("/api/events")
    async def events(request: Request) -> StreamingResponse:
        queue: asyncio.Queue[tuple[str, dict]] = asyncio.Queue(maxsize=2000)
        loop = asyncio.get_running_loop()

        def push(item: tuple[str, dict]) -> None:
            with contextlib.suppress(asyncio.QueueFull):
                queue.put_nowait(item)

        def listener(event: str, data: dict) -> None:
            loop.call_soon_threadsafe(push, (event, data))

        unsubscribe = manager.subscribe(listener)
        here = from_here(request)

        def view(event: str, data: dict) -> dict:
            return data if here else outside_event(event, data, Path(manager.out_root))

        async def stream():
            try:
                yield "retry: 2000\n\n"
                snapshot = {"jobs": [manager.snapshot(j["id"]) for j in manager.list_jobs()]}
                yield sse("snapshot", view("snapshot", snapshot))
                yield sse("review", manager.review.payload())
                while not await request.is_disconnected():
                    try:
                        event, data = await asyncio.wait_for(queue.get(), timeout=KEEPALIVE_SECONDS)
                    except asyncio.TimeoutError:
                        yield ": keep-alive\n\n"
                        continue
                    if event in ("preview", "refresh") and not here:
                        continue  # a prévia e o Atualizar tudo são só de quem está neste computador
                    yield sse(event, view(event, data))
            finally:
                unsubscribe()

        headers = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
        return StreamingResponse(stream(), media_type="text/event-stream", headers=headers)

    if static_dir and (static_dir / "index.html").is_file():
        app.mount("/", AppFiles(directory=static_dir, html=True), name="app")
    else:

        @app.get("/", response_class=HTMLResponse)
        def placeholder() -> str:
            return PLACEHOLDER

    return app


PLACEHOLDER = """<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>TrackPort</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0B0D2E;color:#F4F3F8;
font:16px/1.6 system-ui,sans-serif}main{max-width:560px;padding:32px}h1{margin:0 0 8px;font-size:28px}
code{background:rgba(255,255,255,.1);padding:2px 6px;border-radius:6px}a{color:#FFC94D}</style></head>
<body><main><h1>TrackPort está rodando</h1>
<p>A API está no ar, mas a interface ainda não foi compilada nesta cópia.
Para gerar: <code>cd web &amp;&amp; npm install &amp;&amp; npm run build</code>.</p>
<p>Enquanto isso, a linha de comando funciona: <code>uv run trackport "&lt;link&gt;"</code>.</p>
<p><a href="/api/health">Ver status da API</a></p></main></body></html>"""
