"""O processo que baixa a prévia: opções do yt-dlp, limites antes e durante, e só o código de saída.
Nenhum teste acessa a rede: o yt-dlp é falso, ou o de verdade com uma resposta HTTP falsa."""

from __future__ import annotations

import errno
import io
import json
import os
import subprocess
import sys
import threading
from pathlib import Path

import pytest
import yt_dlp
from yt_dlp.networking.exceptions import TransportError
from yt_dlp.utils import DownloadError, ExtractorError

from trackport.preview import errors, fetch, worker

VID = "dQw4w9WgXcQ"
NAME = "0123456789abcdef0123456789abcdef.audio"
MAX_BYTES = 40_000
MAX_SECONDS = 1200


def request(**kw) -> dict:
    return {"video": VID, "name": NAME, "seconds": MAX_SECONDS, "bytes": MAX_BYTES, "deadline": 60, **kw}


def info(**kw) -> dict:
    base = {
        "_type": "video",
        "id": VID,
        "duration": 200,
        "ext": "m4a",
        "acodec": "mp4a.40.2",
        "vcodec": "none",
        "protocol": "https",
        "format_id": "140",
        "url": "https://rr1---sn-x.googlevideo.com/videoplayback",
        "filesize": 3_000,
        "live_status": "not_live",
    }
    return {**base, **kw}


class FakeYDL:
    """O yt-dlp de mentira: devolve `found` e, no download, chama os hooks com `chunks` (bytes por vez)."""

    def __init__(self, found: dict | Exception, chunks=(1000, 1000), total=None, fail=None):
        self.found, self.chunks, self.total, self.fail = found, chunks, total, fail

    def __call__(self, opts):
        self.opts = opts
        return self

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def extract_info(self, url, download=True):
        self.url, self.download_flag = url, download
        if isinstance(self.found, Exception):
            raise self.found
        return dict(self.found)

    def process_info(self, got):
        self.processed = got
        if self.fail:
            raise self.fail
        done = 0
        with open(self.opts["outtmpl"]["default"], "wb") as f:
            for n in self.chunks:
                f.write(b"\0" * n)
                done += n
                for hook in self.opts["progress_hooks"]:
                    hook({"status": "downloading", "downloaded_bytes": done, "total_bytes": self.total})


@pytest.fixture
def here(tmp_path, monkeypatch):
    folder = tmp_path / "Prévias"
    folder.mkdir()
    monkeypatch.chdir(folder)
    return folder


# ───────────── opções ─────────────


def test_options_never_read_cookies_config_or_write_elsewhere():
    opts = worker.options(NAME, MAX_BYTES, hook=lambda d: None)
    assert opts["outtmpl"] == {"default": NAME}
    assert "paths" not in opts
    assert opts["cachedir"] is False
    for key in ("cookiefile", "cookiesfrombrowser", "netrc_cmd", "download_archive", "username", "password"):
        assert opts.get(key) is None, key
    assert opts["usenetrc"] is False
    for key in (
        "writesubtitles",
        "writeautomaticsub",
        "writethumbnail",
        "writeinfojson",
        "writedescription",
        "writelink",
        "getcomments",
        "allow_unplayable_formats",
        "live_from_start",
    ):
        assert not opts.get(key), key
    assert opts["postprocessors"] == []
    assert opts["fixup"] == "never"  # sem ffmpeg: formato original, sem conversão
    assert opts["nopart"] is True  # um arquivo só, com o nome exato
    assert opts["noplaylist"] is True
    assert opts["allowed_extractors"] == ["youtube"]
    assert opts["max_filesize"] == MAX_BYTES
    assert opts["buffersize"] <= 64 * 1024 and opts["noresizebuffer"] is True
    assert opts["js_runtimes"]  # as mesmas do resto do TrackPort
    assert opts["external_downloader"] is None


def test_format_prefers_m4a_then_webm_opus_and_only_plain_https_audio():
    first, second = worker.FORMAT.split("/")
    assert first.startswith("bestaudio[ext=m4a]") and "[acodec^=mp4a]" in first
    assert second.startswith("bestaudio[ext=webm]") and "[acodec=opus]" in second
    for part in (first, second):
        assert "[protocol=https]" in part and "[vcodec=none]" in part
    assert "best/" not in worker.FORMAT and "+" not in worker.FORMAT


# ───────────── antes de baixar ─────────────


def test_success_downloads_the_exact_file_and_exits_zero(here):
    fake = FakeYDL(info())
    assert worker.run(request(), fake) == 0
    assert fake.url == f"https://music.youtube.com/watch?v={VID}" and fake.download_flag is False
    assert [p.name for p in here.iterdir()] == [NAME]


@pytest.mark.parametrize(
    ("found", "code"),
    [
        (info(duration=1201), errors.TOO_LONG),
        (info(filesize=MAX_BYTES + 1), errors.TOO_LARGE),
        (info(filesize=None, filesize_approx=MAX_BYTES * 2), errors.TOO_LARGE),
        (info(is_live=True), errors.UNSUPPORTED),
        (info(live_status="is_upcoming"), errors.UNSUPPORTED),
        (info(live_status="post_live"), errors.UNSUPPORTED),
        (info(_type="playlist"), errors.UNSUPPORTED),
        (info(id="otherxxxxxx"), errors.UNSUPPORTED),
        (info(requested_formats=[{}, {}]), errors.UNSUPPORTED),
        (info(protocol="m3u8_native"), errors.UNSUPPORTED),
        (info(ext="mp4", vcodec="avc1"), errors.UNSUPPORTED),
        (info(ext="mp3"), errors.UNSUPPORTED),
    ],
)
def test_refused_before_downloading_anything(here, found, code):
    fake = FakeYDL(found)
    assert worker.run(request(), fake) == errors.exit_code(code)
    assert not hasattr(fake, "processed")
    assert list(here.iterdir()) == []


def test_missing_duration_and_size_do_not_stop_it_before(here):
    # o servidor não informou nada: a conferência é feita durante e depois
    assert worker.run(request(), FakeYDL(info(duration=None, filesize=None))) == 0


# ───────────── durante ─────────────


def test_growing_past_the_limit_stops_even_when_the_size_was_hidden(here):
    fake = FakeYDL(info(filesize=None), chunks=[10_000] * 10)
    assert worker.run(request(), fake) == errors.exit_code(errors.TOO_LARGE)
    assert (here / NAME).stat().st_size <= MAX_BYTES + 10_000


def test_wrong_announced_size_stops_it_as_soon_as_it_is_known(here):
    fake = FakeYDL(info(filesize=1000), chunks=[100] * 5, total=MAX_BYTES * 10)
    assert worker.run(request(), fake) == errors.exit_code(errors.TOO_LARGE)
    assert (here / NAME).stat().st_size == 100


def test_file_on_disk_bigger_than_reported_also_stops(here, monkeypatch):
    class Liar(FakeYDL):
        def process_info(self, got):
            with open(self.opts["outtmpl"]["default"], "wb") as f:
                f.write(b"\0" * (MAX_BYTES + 1))
            for hook in self.opts["progress_hooks"]:
                hook({"status": "downloading", "downloaded_bytes": 10, "total_bytes": 10})

    assert worker.run(request(), Liar(info())) == errors.exit_code(errors.TOO_LARGE)


# ───────────── erros ─────────────


def _wrapped(exc: Exception) -> DownloadError:
    try:
        raise exc
    except Exception:
        import sys

        return DownloadError("ERROR: falhou em C:\\Users\\alguem", sys.exc_info())


@pytest.mark.parametrize(
    ("error", "code"),
    [
        (_wrapped(TransportError("getaddrinfo failed")), errors.NETWORK),
        (_wrapped(ExtractorError("Unable to download", cause=TransportError("timed out"))), errors.NETWORK),
        (_wrapped(OSError(errno.ENOSPC, "No space left on device")), errors.NO_SPACE),
        (_wrapped(ExtractorError("Requested format is not available.", expected=True)), errors.UNSUPPORTED),
        (_wrapped(ExtractorError("Video unavailable", expected=True)), errors.FAILED),
        (RuntimeError("bug"), errors.FAILED),
    ],
)
def test_errors_are_only_an_exit_code(here, error, code):
    assert worker.run(request(), FakeYDL(error)) == errors.exit_code(code)
    assert worker.run(request(), FakeYDL(info(), fail=error)) == errors.exit_code(code)


@pytest.mark.parametrize(
    "bad",
    [
        {"video": "../../etc/x"},
        {"video": "https://youtu.be/dQw4w9WgXcQ"},
        {"name": "../fora.audio"},
        {"name": "C:\\fora.audio"},
        {"name": "x.audio"},
        {"bytes": -1},
        {"seconds": "1200"},
        {"deadline": 0},
    ],
)
def test_invalid_requests_do_nothing(here, bad):
    fake = FakeYDL(info())
    assert worker.run(request(**bad), fake) == errors.exit_code(errors.FAILED)
    assert not hasattr(fake, "url")


# ───────────── o yt-dlp de verdade, com resposta falsa (sem rede) ─────────────


class FakeResponse(io.RawIOBase):
    def __init__(self, data: bytes, length: int | None):
        self._data = io.BytesIO(data)
        self.headers = {} if length is None else {"Content-Length": str(length)}
        self.status = 200
        self.url = "https://rr1---sn-x.googlevideo.com/videoplayback"

    def readable(self):
        return True

    def read(self, n=-1):
        return self._data.read(n)


@pytest.mark.parametrize("length", [None, 1000])  # sem tamanho, ou um tamanho falso
def test_real_downloader_writes_one_exact_file_and_stops_at_the_limit(here, length):
    stop = {}

    def hook(d):
        worker.check_progress(d, NAME, MAX_BYTES)

    opts = worker.options(NAME, MAX_BYTES, hook=hook)
    with yt_dlp.YoutubeDL(opts) as ydl:
        ydl.urlopen = lambda req: FakeResponse(b"\0" * (MAX_BYTES * 3), length)
        with pytest.raises(worker.Limit) as e:
            ydl.process_info(
                info(
                    title="t",
                    extractor="youtube",
                    extractor_key="Youtube",
                    webpage_url=f"https://www.youtube.com/watch?v={VID}",
                    http_headers={},
                    filesize=None,
                )
            )
        stop["code"] = e.value.code
    assert stop["code"] == errors.TOO_LARGE
    assert [p.name for p in here.iterdir()] == [NAME]
    assert (here / NAME).stat().st_size <= MAX_BYTES + opts["buffersize"]


def test_real_downloader_finishes_a_small_file(here):
    opts = worker.options(NAME, MAX_BYTES, hook=lambda d: worker.check_progress(d, NAME, MAX_BYTES))
    with yt_dlp.YoutubeDL(opts) as ydl:
        ydl.urlopen = lambda req: FakeResponse(b"\1" * 5000, 5000)
        ydl.process_info(
            info(
                title="t",
                extractor="youtube",
                extractor_key="Youtube",
                webpage_url=f"https://www.youtube.com/watch?v={VID}",
                http_headers={},
                downloader_options={"http_chunk_size": 0},
            )
        )
    assert [p.name for p in here.iterdir()] == [NAME]
    assert (here / NAME).read_bytes() == b"\1" * 5000


# ───────────── fim do servidor ─────────────


def test_closing_stdin_ends_the_process():
    died = threading.Event()
    reader, writer = os.pipe()
    t = threading.Thread(target=worker.watch_parent, args=(os.fdopen(reader, "rb"), died.set), daemon=True)
    t.start()
    assert not died.wait(0.05)
    os.close(writer)  # o servidor fechou (ou caiu)
    assert died.wait(5)
    t.join(5)
    assert not t.is_alive()


def test_process_exits_with_its_code_while_the_server_keeps_stdin_open(tmp_path, monkeypatch):
    # como no servidor: a entrada padrão continua aberta e a vigia continua lendo dela quando o pedido
    # termina. A saída não pode abortar o Python: o servidor receberia um código desconhecido e mostraria
    # "falhou" mesmo com o áudio pronto. Só o yt-dlp é trocado; o resto é o processo de verdade.
    monkeypatch.delattr(sys, "frozen", raising=False)
    stub = (
        "import sys; sys.path.insert(0, sys.argv[1]); from trackport.preview import worker; "
        "worker.run = lambda req: 74; "
    )
    command = [*fetch.default_command()[:3], "-c", stub + fetch._BOOT, str(fetch._ROOT)]
    kw = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}
    proc = subprocess.Popen(
        command,
        stdin=subprocess.PIPE,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        cwd=tmp_path,
        env=fetch.child_env(tmp_path / "s"),
        **kw,
    )
    try:
        proc.stdin.write(json.dumps(request()).encode() + b"\n")
        proc.stdin.flush()
        status = proc.wait(60)
    finally:
        proc.kill()
        proc.stdin.close()
    err = proc.stderr.read().decode(errors="replace")
    proc.stderr.close()
    assert "Fatal Python error" not in err
    assert status == errors.exit_code(errors.NETWORK)


def test_main_reads_one_json_line_and_runs(here, monkeypatch):
    seen = {}
    monkeypatch.setattr(worker, "run", lambda req: seen.setdefault("req", req) and 0)
    monkeypatch.setattr(worker, "_start_guards", lambda stdin, limit: seen.setdefault("deadline", limit))
    stdin = io.BytesIO(json.dumps(request()).encode() + b"\n")
    assert worker.main(stdin) == 0
    assert seen["req"]["video"] == VID and seen["deadline"] == 60
    assert worker.main(io.BytesIO(b"{nada")) == errors.exit_code(errors.FAILED)
    assert worker.main(io.BytesIO(b"x" * 10_000)) == errors.exit_code(errors.FAILED)


def test_plugins_are_turned_off_only_inside_the_worker_process(monkeypatch):
    monkeypatch.delenv("YTDLP_NO_PLUGINS", raising=False)
    assert "YTDLP_NO_PLUGINS" not in os.environ  # importar o módulo não muda o servidor
    seen = {}
    monkeypatch.setattr(worker, "run", lambda req: seen.setdefault("env", os.environ.get("YTDLP_NO_PLUGINS")))
    monkeypatch.setattr(worker, "_start_guards", lambda stdin, deadline: None)
    worker.main(io.BytesIO(json.dumps(request()).encode() + b"\n"))
    assert seen["env"] == "1"


def _exit_for_test(code: int):
    raise SystemExit(code)  # no lugar de os._exit, que encerraria o próprio teste


def test_run_if_requested_only_with_the_flag(monkeypatch):
    called = []
    monkeypatch.setattr(worker, "main", lambda stdin=None: called.append(1) or 0)
    monkeypatch.setattr(os, "_exit", _exit_for_test)
    worker.run_if_requested(["TrackPort.exe", "--app"])
    assert called == []
    with pytest.raises(SystemExit) as e:
        worker.run_if_requested(["TrackPort.exe", worker.FLAG])
    assert e.value.code == 0 and called == [1]


def test_serve_exits_with_failed_if_main_breaks(monkeypatch):
    def broken(stdin=None):
        raise KeyboardInterrupt

    monkeypatch.setattr(worker, "main", broken)
    monkeypatch.setattr(os, "_exit", _exit_for_test)
    with pytest.raises(SystemExit) as e:
        worker.serve()
    assert e.value.code == errors.exit_code(errors.FAILED)


def test_check_progress_reads_the_file_on_disk(here):
    Path(NAME).write_bytes(b"\0" * 10)
    worker.check_progress({"downloaded_bytes": 5}, NAME, 20)
    with pytest.raises(worker.Limit):
        worker.check_progress({"downloaded_bytes": 5}, NAME, 9)


# ───────────── SoundCloud ─────────────

SC_PATH = "tv-fm/teku-ising-shirako-takamoto-tributo"


def sc_request(**kw) -> dict:
    return request(service="soundcloud", video=SC_PATH, **kw)


def sc_info(**kw) -> dict:
    base = {
        "_type": "video",
        "id": "123456789",
        "extractor_key": "Soundcloud",
        "webpage_url": f"https://soundcloud.com/{SC_PATH}",
        "duration": 173.979,
        "ext": "m4a",
        "acodec": "mp4a.40.2",
        "vcodec": "none",
        "protocol": "m3u8_native",
        "format_id": "hls_aac_160k",
        "url": "https://playback.media-streaming.soundcloud.cloud/x/aac_160k/playlist.m3u8",
        "live_status": "not_live",
    }
    return {**base, **kw}


def test_soundcloud_options_use_only_its_extractor_and_the_aac_audio():
    opts = worker.options(NAME, MAX_BYTES, hook=lambda d: None, service="soundcloud")
    assert opts["allowed_extractors"] == ["soundcloud"] and opts["format"] == worker.SOUNDCLOUD_FORMAT
    assert "[ext=m4a]" in worker.SOUNDCLOUD_FORMAT and "[format_id!*=preview]" in worker.SOUNDCLOUD_FORMAT
    assert "+" not in worker.SOUNDCLOUD_FORMAT and "/" not in worker.SOUNDCLOUD_FORMAT
    for key in ("cookiefile", "cookiesfrombrowser", "netrc_cmd"):
        assert opts.get(key) is None, key
    assert opts["usenetrc"] is False and opts["noplaylist"] is True


def test_soundcloud_preview_downloads_from_the_address_built_with_the_path(here):
    fake = FakeYDL(sc_info())
    assert worker.run(sc_request(), fake) == 0
    assert fake.url == f"https://soundcloud.com/{SC_PATH}" and fake.download_flag is False
    assert fake.opts["allowed_extractors"] == ["soundcloud"]
    assert [p.name for p in here.iterdir()] == [NAME]


@pytest.mark.parametrize(
    "found",
    [
        sc_info(format_id="hls_aac_preview"),  # só a prévia de 30 s
        sc_info(protocol="http_dash_segments"),
        sc_info(ext="mp3", acodec="mp3"),
        sc_info(url="http://playback.media-streaming.soundcloud.cloud/x.m3u8"),
        sc_info(extractor_key="Youtube"),
        sc_info(webpage_url="https://soundcloud.com/tv-fm/sets/lista"),
        sc_info(webpage_url="https://evil.com/tv-fm/x"),
        sc_info(_type="playlist"),
        sc_info(vcodec="avc1"),
    ],
)
def test_soundcloud_refused_before_downloading_anything(here, found):
    fake = FakeYDL(found)
    assert worker.run(sc_request(), fake) == errors.exit_code(errors.UNSUPPORTED)
    assert not hasattr(fake, "processed") and list(here.iterdir()) == []


def test_soundcloud_too_long_is_refused_like_youtube(here):
    assert worker.run(sc_request(), FakeYDL(sc_info(duration=1201))) == errors.exit_code(errors.TOO_LONG)


@pytest.mark.parametrize(
    "bad",
    [
        {"service": "soundcloud", "video": VID},
        {"service": "soundcloud", "video": "tv-fm/sets"},
        {"service": "soundcloud", "video": f"https://soundcloud.com/{SC_PATH}"},
        {"service": "youtube_music", "video": SC_PATH},
        {"service": "tidal", "video": VID},
        {"video": SC_PATH},  # sem serviço: YouTube Music
    ],
)
def test_soundcloud_requests_with_the_wrong_id_do_nothing(here, bad):
    fake = FakeYDL(sc_info())
    assert worker.run(request(**bad), fake) == errors.exit_code(errors.FAILED)
    assert not hasattr(fake, "url")


def test_old_requests_without_the_service_are_youtube_music(here):
    fake = FakeYDL(info())
    req = request()
    req.pop("service", None)
    assert worker.run(req, fake) == 0 and fake.url == f"https://music.youtube.com/watch?v={VID}"
