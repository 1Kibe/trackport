"""Download de ponta a ponta sem internet: um áudio gerado pelo ffmpeg entra no lugar do YouTube
e passa pelo pós-processamento real do yt-dlp (conversão pra MP3) e pelas tags."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest
import yt_dlp

import fakes
from conftest import FakeResponse
from trackport import downloader, matcher, ytdlp
from trackport.models import Track

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 100


def test_js_runtimes_order():
    o = ytdlp.options(quiet=True)
    assert list(o["js_runtimes"]) == ["deno", "node", "bun"] and o["quiet"] is True


def make_source(tmp_path: Path) -> Path:
    src = tmp_path / "src.webm"
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=3",
            "-c:a",
            "libopus",
            str(src),
        ],
        check=True,
    )
    return src


def fake_ydl(src: Path):
    class FakeYDL(yt_dlp.YoutubeDL):
        def download(self, urls):  # usa o arquivo local e roda o pós-processamento de verdade
            for hook in self._progress_hooks:
                hook({"status": "downloading", "downloaded_bytes": 50, "total_bytes": 100, "speed": 1000.0})
            info = {"id": "x", "ext": "webm", "title": "t", "url": src.as_uri(), "filepath": None}
            out = self.prepare_filename(info)
            Path(out).write_bytes(src.read_bytes())
            info["filepath"], info["__files_to_move"] = out, {}
            self.post_process(out, info)

    return FakeYDL


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="precisa do ffmpeg no PATH")
def test_download_converts_tags_and_reports_progress(tmp_path: Path, monkeypatch, fake_get):
    from mutagen.id3 import ID3
    from mutagen.mp3 import MP3

    monkeypatch.setattr(matcher, "find", fakes.sure())
    monkeypatch.setattr(yt_dlp, "YoutubeDL", fake_ydl(make_source(tmp_path)))
    fake_get({"https://capa": FakeResponse(content=PNG)})

    t = Track(
        "Teste", ["Artista Teste"], album="Album X", track_no=3, cover_url="https://capa", isrc="BR0001"
    )
    out = tmp_path / "out"
    out.mkdir()
    stages: list[tuple] = []
    status, name = downloader.download(t, out, "0", on_progress=lambda *a: stages.append(a))
    mp3 = out / f"{name}.mp3"
    assert status == downloader.OK and mp3.exists()

    kinds = [s[0] for s in stages]
    assert kinds[0] == downloader.SEARCHING and kinds[-1] == downloader.TAGGING
    assert (downloader.DOWNLOADING, 0.5, 1000.0) in stages and downloader.CONVERTING in kinds

    tags = ID3(mp3)
    assert str(tags["TIT2"]) == "Teste" and str(tags["TPE1"]) == "Artista Teste"
    assert str(tags["TALB"]) == "Album X" and str(tags["TRCK"]) == "3" and str(tags["TSRC"]) == "BR0001"
    assert tags.getall("APIC")[0].mime == "image/png"
    assert MP3(mp3).info.length == pytest.approx(3, abs=0.2)

    assert downloader.download(t, out, "0")[0] == downloader.SKIPPED


def test_cancel_mid_download_cleans_partials(tmp_path: Path, monkeypatch):
    class PartialYDL(yt_dlp.YoutubeDL):
        def download(self, urls):
            # o yt-dlp trabalha na pasta temporária do download, que o outtmpl aponta
            work = Path(self.params["outtmpl"]["default"]).parent
            (work / "audio.webm.part").write_bytes(b"meio")
            for hook in self._progress_hooks:
                hook({"status": "downloading", "downloaded_bytes": 10, "total_bytes": 100})

    monkeypatch.setattr(matcher, "find", fakes.sure())
    monkeypatch.setattr(yt_dlp, "YoutubeDL", PartialYDL)
    calls = iter([False, False, True])  # antes da busca, depois da busca, no hook de progresso
    with pytest.raises(downloader.Cancelled):
        downloader.download(Track("X", ["Y"]), tmp_path, "0", should_cancel=lambda: next(calls, True))
    assert not list(tmp_path.iterdir())


def test_cancel_before_search(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(matcher, "find", lambda t: pytest.fail("não devia buscar"))
    with pytest.raises(downloader.Cancelled):
        downloader.download(Track("X", ["Y"]), tmp_path, "0", should_cancel=lambda: True)


def test_not_found(tmp_path, monkeypatch):
    monkeypatch.setattr(matcher, "find", fakes.nothing())
    assert downloader.download(Track("X", ["Y"]), tmp_path, "0") == (downloader.NOT_FOUND, "Y - X")


def test_outtmpl_keeps_percent_literal(tmp_path: Path):
    """Um título com % não pode virar campo de formatação do yt-dlp."""
    out = tmp_path / "Top 100% Hits"
    ydl = yt_dlp.YoutubeDL({"outtmpl": downloader.outtmpl(out, "DJ - 50% Off (%(title)s)")})
    name = ydl.prepare_filename({"id": "x", "ext": "webm", "title": "IGNORAR"})
    assert name == str(out / "DJ - 50% Off (%(title)s).webm")


def test_needs_choice_raises_before_creating_anything(tmp_path, monkeypatch):
    monkeypatch.setattr(matcher, "find", fakes.needs_choice("aaaaaaaaaaa", "bbbbbbbbbbb"))
    out = tmp_path / "ainda-nao-existe"
    with pytest.raises(downloader.NeedsChoice) as e:
        downloader.download(Track("X", ["Y"]), out, "0")
    assert [o.video_id for o in e.value.options] == ["aaaaaaaaaaa", "bbbbbbbbbbb"]
    assert not out.exists()


def test_search_error_propagates_as_failure_not_as_not_found(tmp_path, monkeypatch):
    def broken(t):
        raise matcher.SearchError("sem resposta")

    monkeypatch.setattr(matcher, "find", broken)
    with pytest.raises(matcher.SearchError):
        downloader.download(Track("X", ["Y"]), tmp_path, "0")


def test_a_missing_fragment_stops_the_download(tmp_path, monkeypatch):
    """Por padrão, o yt-dlp pula o pedaço que falhou e o MP3 sai cortado: aqui, isso é erro."""
    seen: dict = {}

    class FakeYDL:
        def __init__(self, opts):
            seen.update(opts)

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def download(self, urls):
            return 0

    monkeypatch.setattr(yt_dlp, "YoutubeDL", FakeYDL)
    t = Track("T", ["A"])
    assert downloader.fetch_audio(t, "dQw4w9WgXcQ", tmp_path, "0", lambda *a: None, lambda: False) == (
        None,
        {},
    )
    assert seen["skip_unavailable_fragments"] is False and seen["fragment_retries"] >= 3


class _RecordingYDL:
    """YoutubeDL falso que anota as opções de cada tentativa e faz o que `plan` manda, na ordem: "mp3" grava
    o MP3 pronto, "erro" levanta DownloadError depois de deixar um pedaço na pasta, "cancela" chama o gancho
    de progresso (que cancela)."""

    def __init__(self, attempts: list[dict], plan: list[str]):
        self.attempts, self.plan = attempts, plan

    def __call__(self, opts):
        self.opts = opts
        self.attempts.append(opts)
        return self

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def download(self, urls):
        from yt_dlp.utils import DownloadError

        work = Path(self.opts["outtmpl"]).parent
        step = self.plan[len(self.attempts) - 1]
        if step == "erro":
            (work / "audio.webm.part").write_bytes(b"meio")
            raise DownloadError("ERROR: [youtube] x: Requested format is not available")
        if step == "cancela":
            for hook in self.opts["progress_hooks"]:
                hook({"status": "downloading", "downloaded_bytes": 10, "total_bytes": 100})
        (work / "audio.mp3").write_bytes(b"mp3")
        return 0


def _clients(opts: dict) -> list[str] | None:
    return opts.get("extractor_args", {}).get("youtube", {}).get("player_client")


def test_youtube_audio_first_tries_the_client_without_javascript(tmp_path, monkeypatch):
    """O áudio do YouTube vem primeiro pelo cliente que não pede o desafio JavaScript (no celular, o QuickJS
    levava 16 a 19 s por música), e só no formato que o padrão escolheria (251, opus)."""
    attempts: list[dict] = []
    monkeypatch.setattr(yt_dlp, "YoutubeDL", _RecordingYDL(attempts, ["mp3"]))
    mp3, _ = downloader.fetch_audio(
        Track("T", ["A"]), "dQw4w9WgXcQ", tmp_path, "0", lambda *a: None, lambda: False
    )
    assert mp3 == tmp_path / "audio.mp3"
    assert len(attempts) == 1
    assert _clients(attempts[0]) == list(ytdlp.NO_JS_CLIENTS) and attempts[0]["format"] == ytdlp.NO_JS_FORMAT


def test_youtube_audio_falls_back_to_the_default_clients(tmp_path, monkeypatch):
    """Se o cliente sem JavaScript não serve (formato faltando, vídeo recusado), vale o caminho de sempre,
    numa pasta sem as sobras da primeira tentativa."""
    attempts: list[dict] = []
    seen_parts: list[list[str]] = []
    ydl = _RecordingYDL(attempts, ["erro", "mp3"])
    original = ydl.download

    def download(urls):
        seen_parts.append(sorted(p.name for p in tmp_path.iterdir()))
        return original(urls)

    ydl.download = download
    monkeypatch.setattr(yt_dlp, "YoutubeDL", ydl)
    mp3, _ = downloader.fetch_audio(
        Track("T", ["A"]), "dQw4w9WgXcQ", tmp_path, "0", lambda *a: None, lambda: False
    )
    assert mp3 == tmp_path / "audio.mp3"
    assert len(attempts) == 2
    assert _clients(attempts[1]) is None and attempts[1]["format"] == "bestaudio/best"
    assert seen_parts[1] == []  # o pedaço da primeira tentativa saiu antes da segunda


def test_youtube_audio_fallback_failure_still_raises(tmp_path, monkeypatch):
    from yt_dlp.utils import DownloadError

    attempts: list[dict] = []
    monkeypatch.setattr(yt_dlp, "YoutubeDL", _RecordingYDL(attempts, ["erro", "erro"]))
    with pytest.raises(DownloadError):
        downloader.fetch_audio(
            Track("T", ["A"]), "dQw4w9WgXcQ", tmp_path, "0", lambda *a: None, lambda: False
        )
    assert len(attempts) == 2


def test_cancel_in_the_first_attempt_does_not_try_again(tmp_path, monkeypatch):
    attempts: list[dict] = []
    monkeypatch.setattr(yt_dlp, "YoutubeDL", _RecordingYDL(attempts, ["cancela", "mp3"]))
    with pytest.raises(downloader.Cancelled):
        downloader.fetch_audio(Track("T", ["A"]), "dQw4w9WgXcQ", tmp_path, "0", lambda *a: None, lambda: True)
    assert len(attempts) == 1


def test_error_after_cancel_does_not_try_again(tmp_path, monkeypatch):
    """Cancelado enquanto a primeira tentativa falhava: nada de segunda tentativa."""
    attempts: list[dict] = []
    monkeypatch.setattr(yt_dlp, "YoutubeDL", _RecordingYDL(attempts, ["erro", "mp3"]))
    with pytest.raises(downloader.Cancelled):
        downloader.fetch_audio(Track("T", ["A"]), "dQw4w9WgXcQ", tmp_path, "0", lambda *a: None, lambda: True)
    assert len(attempts) == 1
