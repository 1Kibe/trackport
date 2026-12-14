import json
import os
import socket
import threading
import urllib.error
import urllib.request

import pytest

from trackport import android, ytdlp


def get(url, token=None):
    req = urllib.request.Request(url)
    if token:
        req.add_header("Cookie", f"trackport_token={token}")
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, None


def test_link_executables_creates_named_links(tmp_path):
    native = tmp_path / "native"
    native.mkdir()
    (native / "libffmpeg.so").write_bytes(b"x")
    (native / "libqjs.so").write_bytes(b"y")
    bin_dir = tmp_path / "bin"
    try:
        created = android.link_executables(native, bin_dir)
    except (OSError, NotImplementedError):
        pytest.skip("sem permissão para criar links simbólicos")
    assert set(created) == {"ffmpeg", "qjs"}
    assert (bin_dir / "ffmpeg").resolve() == (native / "libffmpeg.so").resolve()
    # refazer não falha quando o link já existe
    assert set(android.link_executables(native, bin_dir)) == {"ffmpeg", "qjs"}


def test_link_executables_skips_missing(tmp_path):
    native = tmp_path / "native"
    native.mkdir()
    assert android.link_executables(native, tmp_path / "bin") == {}


def test_start_serves_with_token(tmp_path, monkeypatch):
    monkeypatch.setenv("PATH", os.environ["PATH"])
    monkeypatch.setenv("TMPDIR", os.environ.get("TMPDIR", ""))
    monkeypatch.setenv("TRACKPORT_CACHE", str(tmp_path / "fora"))
    monkeypatch.setattr(ytdlp, "_quickjs_path", None)
    dirs = {n: tmp_path / n for n in ("music", "data", "native", "cache")}
    for d in dirs.values():
        d.mkdir()
    token = "t0ken-de-teste"
    port = android.start(
        str(dirs["music"]), str(dirs["data"]), str(dirs["native"]), str(dirs["cache"]), token
    )
    url = f"http://127.0.0.1:{port}/api/health"
    status, body = get(url, token)
    assert status == 200
    assert body["android"] is True
    assert get(url)[0] == 403
    assert os.environ["TMPDIR"] == str(dirs["cache"])
    assert os.environ["PATH"].split(os.pathsep)[0] == str(dirs["data"] / "bin")


def test_start_removes_old_spotify_files(tmp_path, monkeypatch):
    monkeypatch.setenv("PATH", os.environ["PATH"])
    monkeypatch.setenv("TMPDIR", os.environ.get("TMPDIR", ""))
    monkeypatch.setenv("TRACKPORT_CACHE", str(tmp_path / "fora"))
    monkeypatch.setattr(ytdlp, "_quickjs_path", None)
    dirs = {n: tmp_path / n for n in ("music", "data", "native", "cache")}
    for d in dirs.values():
        d.mkdir()
    for name in ("spotify_app.json", "spotify_token.json", "settings.json"):
        (dirs["data"] / name).write_text("{}", encoding="utf-8")
    android.start(str(dirs["music"]), str(dirs["data"]), str(dirs["native"]), str(dirs["cache"]), "tk")
    assert not (dirs["data"] / "spotify_app.json").exists()
    assert not (dirs["data"] / "spotify_token.json").exists()
    assert (dirs["data"] / "settings.json").exists()  # só os dois arquivos do Spotify saem


def test_start_keeps_app_files_in_data_dir(tmp_path, monkeypatch):
    """As prévias do Ouvir e o leitor da lista colada usam a pasta de dados sem recebê-la: no celular
    ela é a área do app, nunca a ~/.cache do processo."""
    monkeypatch.setenv("PATH", os.environ["PATH"])
    monkeypatch.setenv("TMPDIR", os.environ.get("TMPDIR", ""))
    monkeypatch.setenv("TRACKPORT_CACHE", str(tmp_path / "fora"))
    monkeypatch.setattr(ytdlp, "_quickjs_path", None)
    dirs = {n: tmp_path / n for n in ("music", "data", "native", "cache")}
    for d in dirs.values():
        d.mkdir()
    android.start(str(dirs["music"]), str(dirs["data"]), str(dirs["native"]), str(dirs["cache"]), "tk")
    assert (dirs["data"] / "previas").is_dir()  # criada ao abrir o servidor
    assert not (tmp_path / "fora").exists()


def test_start_reports_the_app_version(tmp_path, monkeypatch):
    """No celular o pacote não é instalado (sem metadados): a casca passa a versão do APK."""
    import trackport

    monkeypatch.setenv("PATH", os.environ["PATH"])
    monkeypatch.setenv("TMPDIR", os.environ.get("TMPDIR", ""))
    monkeypatch.setenv("TRACKPORT_CACHE", str(tmp_path / "fora"))
    monkeypatch.setattr(ytdlp, "_quickjs_path", None)
    monkeypatch.setattr(trackport, "__version__", "0.0.0")
    dirs = {n: tmp_path / n for n in ("music", "data", "native", "cache")}
    for d in dirs.values():
        d.mkdir()
    token = "t0ken-de-teste"
    port = android.start(
        str(dirs["music"]), str(dirs["data"]), str(dirs["native"]), str(dirs["cache"]), token, "1.2.3"
    )
    status, body = get(f"http://127.0.0.1:{port}/api/health", token)
    assert status == 200 and body["version"] == "1.2.3"


def _dirs(tmp_path, monkeypatch):
    monkeypatch.setenv("PATH", os.environ["PATH"])
    monkeypatch.setenv("TMPDIR", os.environ.get("TMPDIR", ""))
    monkeypatch.setenv("TRACKPORT_CACHE", str(tmp_path / "fora"))
    monkeypatch.setattr(ytdlp, "_quickjs_path", None)
    dirs = {n: tmp_path / n for n in ("music", "data", "native", "cache")}
    for d in dirs.values():
        d.mkdir()
    return [str(dirs[n]) for n in ("music", "data", "native", "cache")]


def test_start_keeps_the_port_from_the_first_bind(tmp_path, monkeypatch):
    """A porta escolhida nunca fica solta: outro processo não consegue prendê-la antes do servidor, e a
    espera não manda o token por HTTP (ele iria para quem estivesse na porta)."""

    def no_http(*a, **k):
        raise AssertionError("a espera não pode fazer pedido HTTP")

    monkeypatch.setattr(urllib.request, "urlopen", no_http)
    port = android.start(*_dirs(tmp_path, monkeypatch), "tk")
    monkeypatch.undo()
    intruder = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        with pytest.raises(OSError):
            intruder.bind(("127.0.0.1", port))
    finally:
        intruder.close()
    assert get(f"http://127.0.0.1:{port}/api/health", "tk")[0] == 200


def test_start_thread_keeps_the_port_for_the_kotlin_shell(tmp_path, monkeypatch):
    """TrackPortService.leftoverServer lê a porta em _kwargs["port"] da thread "trackport-server"."""
    port = android.start(*_dirs(tmp_path, monkeypatch), "tk")
    threads = [t for t in threading.enumerate() if t.name == "trackport-server" and t.is_alive()]
    assert any(getattr(t, "_kwargs", {}).get("port") == port for t in threads)


@pytest.mark.filterwarnings("ignore::pytest.PytestUnhandledThreadExceptionWarning")
def test_start_fails_fast_when_the_server_dies(tmp_path, monkeypatch):
    import uvicorn

    def broken(self, sockets=None):
        raise OSError("falhou")

    monkeypatch.setattr(uvicorn.Server, "run", broken)
    with pytest.raises(RuntimeError, match="não subiu"):
        android.start(*_dirs(tmp_path, monkeypatch), "tk")


def test_watch_downloads_reports_only_changes():
    states = iter([False, True, True, True, False, False, True])
    seen: list[bool] = []
    done = threading.Event()
    stop = threading.Event()

    def busy():
        try:
            return next(states)
        except StopIteration:
            done.set()
            return True

    android.watch_downloads(busy, seen.append, poll=0.001, stop=stop)
    assert done.wait(5)
    stop.set()
    # começa em "sem download", o mesmo que a casca supõe: o primeiro False não vira relato
    assert seen == [True, False, True]


def test_watch_downloads_retries_a_report_that_failed():
    calls: list[bool] = []
    stop = threading.Event()

    def report(busy):
        calls.append(busy)
        if len(calls) == 1:
            raise RuntimeError("a casca ainda não respondeu")
        stop.set()

    thread = android.watch_downloads(lambda: True, report, poll=0.001, stop=stop)
    thread.join(5)
    assert not thread.is_alive()
    assert calls == [True, True]


def test_watch_downloads_survives_a_failing_check():
    seen: list[bool] = []
    stop = threading.Event()
    answers = iter([RuntimeError("travou"), True])

    def busy():
        answer = next(answers, True)
        if isinstance(answer, Exception):
            raise answer
        return answer

    def report(value):
        seen.append(value)
        stop.set()

    thread = android.watch_downloads(busy, report, poll=0.001, stop=stop)
    thread.join(5)
    assert seen == [True]
