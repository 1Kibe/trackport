"""Downloads repetidos: a mesma música nunca é baixada duas vezes ao mesmo tempo, o nome final só
aparece com o MP3 pronto e gravações diferentes não viram o mesmo arquivo.

O yt-dlp é trocado por um falso que escreve o áudio onde o `outtmpl` manda, na mesma ordem do
real (fonte .webm, depois o .mp3), e que deixa o teste segurar o download no meio."""

from __future__ import annotations

import os
import threading
from pathlib import Path

import pytest
import yt_dlp
from mutagen.id3 import ID3, TIT2, TPE1

import fakes
from trackport import downloader, identity, library, loudness, matcher, naming, tagger
from trackport.jobs import JobManager
from trackport.models import Collection, Track
from trackport.utils import safe_name

WAIT = 5.0  # limite de toda espera: um teste travado falha em vez de pendurar


def track(title="T", artist="A", sid="", dur=0, isrc="", vid="") -> Track:
    return Track(title, [artist], duration=dur, spotify_id=sid, isrc=isrc, video_id=vid)


def old_mp3(path: Path, title: str = "", artist: str = "", audio: bytes = b"") -> Path:
    """MP3 de antes desta versão: sem as tags de identidade (só título e artista, se vierem)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(audio)
    if title or artist:
        tags = ID3()
        tags.add(TIT2(encoding=3, text=title))
        tags.add(TPE1(encoding=3, text=artist))
        tags.save(path)
    return path


class Studio:
    """O YouTube de mentira: guarda os downloads reais e deixa o teste segurar cada um."""

    def __init__(self) -> None:
        self.calls: list[str] = []  # um item por download real (o link do vídeo)
        self.second = threading.Event()  # um segundo download real começou
        self.hold = None  # hold(n, alvo_mp3): chamado com o download já começado (n = 1, 2...)
        self.missing: set[str] = set()  # ids de faixas que o YouTube "não acha"


@pytest.fixture(params=["link", "copy"])
def studio(request, monkeypatch, no_network) -> Studio:
    """Roda cada teste com link físico e sem ele (a playlist vira cópia)."""
    st = Studio()

    class FakeYDL:
        def __init__(self, opts):
            self.opts = opts

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def hooks(self):
            for hook in self.opts["progress_hooks"]:
                hook({"status": "downloading", "downloaded_bytes": 1, "total_bytes": 2})

        def download(self, urls):
            st.calls.append(urls[0].rsplit("=", 1)[1])
            n = len(st.calls)
            if n == 2:
                st.second.set()
            base = self.opts["outtmpl"].replace("%%", "%").removesuffix(".%(ext)s")
            source, target = Path(base + ".webm"), Path(base + ".mp3")
            source.write_bytes(b"AUDIO")
            self.hooks()
            if st.hold:
                st.hold(n, target)
            self.hooks()  # o yt-dlp avisa o progresso de novo: é aqui que o cancelamento chega
            data = source.read_bytes()  # se outro download apagou a fonte, falha como o real
            target.write_bytes(b"MP3" + data)
            source.unlink()

    def find(t):
        if t.spotify_id in st.missing:
            return matcher.Result()
        return fakes.sure(f"vid-{t.spotify_id or t.title}")(t)

    monkeypatch.setattr(yt_dlp, "YoutubeDL", FakeYDL)
    monkeypatch.setattr(matcher, "find", find)
    monkeypatch.setattr(tagger, "fetch_cover", lambda t, *a: None)
    monkeypatch.setattr(loudness, "measure", lambda path: None)
    if request.param == "copy":

        def no_link(src, dst):
            raise OSError("sem link físico")

        monkeypatch.setattr(os, "link", no_link)
    return st


def spawn(fn, *args, **kw):
    box: dict = {}

    def run():
        try:
            box["ok"] = fn(*args, **kw)
        except BaseException as e:  # o teste confere o erro
            box["err"] = e

    th = threading.Thread(target=run, daemon=True)
    th.start()
    return th, box


def join(th: threading.Thread) -> None:
    th.join(WAIT)
    assert not th.is_alive(), "a thread não terminou"


def fetch(t, root, playlist, **kw):
    return library.fetch(downloader.download, t, root, playlist, "0", **kw)


def leftovers(folder: Path) -> list[str]:
    return [p.name for p in folder.iterdir() if p.name.startswith(".trackport-tmp-")]


# ───────────── a: a mesma música ao mesmo tempo ─────────────


def test_two_threads_same_song_download_once(tmp_path, studio):
    gate, inside = threading.Event(), threading.Event()

    def hold(n, target):
        inside.set()
        assert gate.wait(WAIT)

    studio.hold = hold
    t = track(sid="s1", dur=200)
    pl_a, pl_b = library.playlist_dir(tmp_path, "A"), library.playlist_dir(tmp_path, "B")
    one, r1 = spawn(fetch, t, tmp_path, pl_a)
    assert inside.wait(WAIT)
    two, r2 = spawn(fetch, t, tmp_path, pl_b)
    assert not studio.second.wait(0.2), "o segundo job baixou a mesma música ao mesmo tempo"
    gate.set()
    join(one), join(two)
    assert sorted([r1["ok"][0], r2["ok"][0]]) == [downloader.OK, downloader.SKIPPED]
    assert len(studio.calls) == 1
    lib = library.all_songs_dir(tmp_path)
    whole = (lib / "A - T.mp3").read_bytes()
    assert whole.endswith(b"MP3AUDIO") and (pl_a / "A - T.mp3").read_bytes() == whole
    assert (pl_b / "A - T.mp3").read_bytes() == whole
    assert leftovers(lib) == []


def test_repeated_track_in_one_list_downloads_once(tmp_path, studio):
    t = track(sid="s1", dur=200)
    col = Collection("Lista", [t, t, track("Outra", sid="s2", dur=90)])
    m = JobManager(
        tmp_path,
        resolver=lambda link: col,
        download=downloader.download,
        workers=3,
        cover=lambda sid: "",
    )
    job = m.create("x")
    assert m.wait(job.id, WAIT)
    assert sorted(studio.calls) == ["vid-s1", "vid-s2"]
    pl = tmp_path / "Lista"
    assert (pl / "Lista.m3u8").read_text(encoding="utf-8").splitlines()[1:] == [
        "A - T.mp3",
        "A - T.mp3",
        "A - Outra.mp3",
    ]


# ───────────── b: um download não atrapalha outro ─────────────


def test_failure_of_first_lets_waiter_retry(tmp_path, studio):
    gate, inside = threading.Event(), threading.Event()

    def hold(n, target):
        if n == 1:
            inside.set()
            assert gate.wait(WAIT)
            raise RuntimeError("falhou")

    studio.hold = hold
    t = track(sid="s1", dur=200)
    one, r1 = spawn(fetch, t, tmp_path, tmp_path / "A")
    assert inside.wait(WAIT)
    two, r2 = spawn(fetch, t, tmp_path, tmp_path / "B")
    assert not studio.second.wait(0.2)
    gate.set()
    join(one), join(two)
    assert isinstance(r1["err"], RuntimeError)
    assert r2["ok"] == (downloader.OK, "A - T") and len(studio.calls) == 2
    assert (tmp_path / "B" / "A - T.mp3").read_bytes().endswith(b"MP3AUDIO")
    assert leftovers(library.all_songs_dir(tmp_path)) == []


def test_cancelling_first_does_not_touch_the_other(tmp_path, studio):
    gate, inside = threading.Event(), threading.Event()
    stop = threading.Event()

    def hold(n, target):
        if n == 1:
            inside.set()
            assert gate.wait(WAIT)

    studio.hold = hold
    t = track(sid="s1", dur=200)
    one, r1 = spawn(fetch, t, tmp_path, tmp_path / "A", should_cancel=stop.is_set)
    assert inside.wait(WAIT)
    two, r2 = spawn(fetch, t, tmp_path, tmp_path / "B")
    assert not studio.second.wait(0.2)
    stop.set()
    gate.set()
    join(one), join(two)
    assert isinstance(r1["err"], downloader.Cancelled)
    assert r2["ok"] == (downloader.OK, "A - T")
    assert (tmp_path / "B" / "A - T.mp3").read_bytes().endswith(b"MP3AUDIO")
    assert leftovers(library.all_songs_dir(tmp_path)) == []


def test_waiter_can_be_cancelled_while_waiting(tmp_path, studio):
    gate, inside = threading.Event(), threading.Event()

    def hold(n, target):
        inside.set()
        assert gate.wait(WAIT)

    studio.hold = hold
    t = track(sid="s1", dur=200)
    one, r1 = spawn(fetch, t, tmp_path, tmp_path / "A")
    assert inside.wait(WAIT)
    stop = threading.Event()
    two, r2 = spawn(fetch, t, tmp_path, tmp_path / "B", should_cancel=stop.is_set)
    assert not studio.second.wait(0.2)
    stop.set()
    join(two)  # sai sem esperar o primeiro terminar
    assert isinstance(r2["err"], downloader.Cancelled) and one.is_alive()
    gate.set()
    join(one)
    assert r1["ok"][0] == downloader.OK and len(studio.calls) == 1


# ───────────── c: o nome final só aparece com o MP3 pronto ─────────────


def test_final_name_absent_while_downloading(tmp_path, studio):
    gate, inside = threading.Event(), threading.Event()
    lib = library.all_songs_dir(tmp_path)

    def hold(n, target):
        target.write_bytes(b"MP3-pela-metade")  # o conversor já começou a gravar
        inside.set()
        assert gate.wait(WAIT)

    studio.hold = hold
    pl = tmp_path / "Lista"
    one, _ = spawn(fetch, track(sid="s1", dur=200), tmp_path, pl)
    assert inside.wait(WAIT)
    assert [p.name for p in lib.glob("*.mp3")] == []
    assert not pl.exists() or not list(pl.glob("*.mp3"))
    gate.set()
    join(one)
    assert (lib / "A - T.mp3").read_bytes().endswith(b"MP3AUDIO") and (pl / "A - T.mp3").exists()
    assert (pl / "A - T.mp3").read_bytes() == (lib / "A - T.mp3").read_bytes()


def test_final_name_appears_only_after_tags_and_loudness(tmp_path, studio, monkeypatch):
    lib = library.all_songs_dir(tmp_path)
    seen: dict[str, bool] = {}
    real_tag = tagger.tag_mp3

    def tag(path, t, audio=None, thumb=""):
        seen["tag"] = (lib / "A - T.mp3").exists()
        real_tag(path, t, audio, thumb)

    def measure(path):
        seen["loud"] = (lib / "A - T.mp3").exists()
        return -3.0, 0.5

    monkeypatch.setattr(tagger, "tag_mp3", tag)
    monkeypatch.setattr(loudness, "measure", measure)
    assert fetch(track(sid="s1", dur=200), tmp_path, tmp_path / "L")[0] == downloader.OK
    assert seen == {"tag": False, "loud": False}
    tags = ID3(lib / "A - T.mp3")
    assert str(tags["TIT2"]) == "T" and loudness.read_gain(tags)[0] == pytest.approx(-3.0)


def test_final_name_created_by_someone_else_is_never_overwritten(tmp_path, studio):
    lib = library.all_songs_dir(tmp_path)

    def hold(n, target):  # outro processo termina a mesma música enquanto este baixa
        (lib / "A - T.mp3").write_bytes(b"DE-OUTRO")

    studio.hold = hold
    status, name = fetch(track(sid="s1", dur=200), tmp_path, tmp_path / "L")
    assert (status, name) == (downloader.SKIPPED, "A - T")
    assert (lib / "A - T.mp3").read_bytes() == b"DE-OUTRO" and leftovers(lib) == []


def test_temp_folder_removed_on_error_and_cancel(tmp_path, studio):
    lib = library.all_songs_dir(tmp_path)
    flag = {"stop": False}

    def hold(n, target):
        if n == 1:
            raise RuntimeError("quebrou")
        flag["stop"] = True

    studio.hold = hold
    with pytest.raises(RuntimeError):
        fetch(track(sid="s1", dur=200), tmp_path, tmp_path / "L")
    assert leftovers(lib) == []
    with pytest.raises(downloader.Cancelled):
        fetch(track(sid="s1", dur=200), tmp_path, tmp_path / "L", should_cancel=lambda: flag["stop"])
    assert leftovers(lib) == [] and not list(lib.glob("*.mp3"))


# ───────────── d: mesma música com durações diferentes ─────────────


def test_same_name_different_duration_are_two_files(tmp_path, studio):
    pl = tmp_path / "L"
    a = fetch(track(sid="a", dur=252), tmp_path, pl)
    b = fetch(track(sid="b", dur=330), tmp_path, pl)
    assert a == (downloader.OK, "A - T") and b == (downloader.OK, "A - T (5m30s)")
    assert sorted(p.name for p in library.all_songs_dir(tmp_path).glob("*.mp3")) == [
        "A - T (5m30s).mp3",
        "A - T.mp3",
    ]
    assert len(studio.calls) == 2
    # de novo, em outra ordem: nada muda e nada é baixado
    assert fetch(track(sid="b", dur=330), tmp_path, pl) == (downloader.SKIPPED, "A - T (5m30s)")
    assert fetch(track(sid="a", dur=252), tmp_path, pl) == (downloader.SKIPPED, "A - T")
    assert len(studio.calls) == 2


def test_same_recording_with_different_ids_is_one_file(tmp_path, studio):
    pl = tmp_path / "L"
    assert fetch(track(sid="single", dur=252, isrc="X1"), tmp_path, pl)[0] == downloader.OK
    assert fetch(track(sid="album", dur=254, isrc="X1"), tmp_path, pl) == (downloader.SKIPPED, "A - T")
    assert fetch(track(sid="other", dur=250), tmp_path, pl) == (downloader.SKIPPED, "A - T")
    assert len(studio.calls) == 1


# ───────────── e: nomes longos ─────────────

ARTIST = "Ludwig van Beethoven"


def movement(n: str) -> Track:
    return track(("Sinfonia " * 14) + n, ARTIST, sid=f"m{n}", dur=600)


def test_long_names_that_differ_after_the_cut_are_two_files(tmp_path, studio):
    pl = tmp_path / "L"
    a = fetch(movement("I. Allegro"), tmp_path, pl)
    b = fetch(movement("II. Adagio"), tmp_path, pl)
    assert a[0] == b[0] == downloader.OK and a[1] != b[1]
    assert len(a[1]) <= 120 and len(b[1]) <= 120
    assert len(list(library.all_songs_dir(tmp_path).glob("*.mp3"))) == 2
    assert fetch(movement("I. Allegro"), tmp_path, pl) == (downloader.SKIPPED, a[1])
    assert len(studio.calls) == 2


def test_old_cut_name_is_reused_only_for_the_same_song(tmp_path, studio):
    first, second = movement("I. Allegro"), movement("II. Adagio")
    cut = safe_name(f"{first.artist} - {first.title}")  # o nome de antes: cortado em 120
    assert cut == safe_name(f"{second.artist} - {second.title}") and len(cut) == 120
    lib = library.all_songs_dir(tmp_path)
    old_mp3(lib / f"{cut}.mp3", first.title, first.artist)
    pl = tmp_path / "L"
    assert fetch(first, tmp_path, pl) == (downloader.SKIPPED, cut)  # a mesma: reaproveita
    assert studio.calls == []
    status, name = fetch(second, tmp_path, pl)  # outro movimento: baixa
    assert status == downloader.OK and name != cut and len(studio.calls) == 1
    assert not (lib / f"{cut}.mp3").read_bytes().endswith(b"AUDIO")  # o arquivo antigo ficou como estava


# ───────────── f: arquivos de antes ─────────────


def test_old_files_without_new_tags_are_reused_whatever_their_length(tmp_path, studio):
    lib = library.all_songs_dir(tmp_path)
    old_mp3(lib / "A - T.mp3", "T", "A", audio=b"")  # sem áudio válido: a duração nem se lê
    old_mp3(lib / "A - U.mp3")  # sem tag nenhuma
    pl = tmp_path / "L"
    assert fetch(track("T", sid="s1", dur=252), tmp_path, pl) == (downloader.SKIPPED, "A - T")
    assert fetch(track("U", sid="s2", dur=999), tmp_path, pl) == (downloader.SKIPPED, "A - U")
    assert studio.calls == [] and (pl / "A - T.mp3").exists()


# ───────────── g: rodar a mesma lista de novo ─────────────


def two_recordings() -> list[Track]:
    r1, r2 = track(sid="a", dur=252), track(sid="b", dur=330)
    return [r1, r2, r1, track("Outra", "B", sid="c", dur=100)]


def run_list(root: Path, tracks: list[Track]) -> tuple[JobManager, dict]:
    col = Collection("Lista", tracks)
    m = JobManager(
        root, resolver=lambda link: col, download=downloader.download, workers=2, cover=lambda sid: ""
    )
    job = m.create("x")
    assert m.wait(job.id, WAIT)
    return m, m.snapshot(job.id)


def test_running_the_same_list_again_changes_nothing(tmp_path, studio):
    tracks = two_recordings()
    _, snap = run_list(tmp_path, tracks)
    names = [Path(t["file"]).stem for t in snap["tracks"]]
    assert names[0] == names[2] and len({names[0], names[1], names[3]}) == 3
    assert len(studio.calls) == 3
    by_id = {"a": names[0], "b": names[1], "c": names[3]}
    lib, pl = library.all_songs_dir(tmp_path), tmp_path / "Lista"
    before = sorted(p.name for p in lib.glob("*.mp3"))
    m3u = pl / "Lista.m3u8"
    assert m3u.read_text(encoding="utf-8").splitlines()[1:] == [f"{n}.mp3" for n in names]

    for order in (tracks, list(reversed(tracks))):  # mesma ordem e invertida
        _, again = run_list(tmp_path, order)
        assert [Path(t["file"]).stem for t in again["tracks"]] == [by_id[t.spotify_id] for t in order]
        assert len(studio.calls) == 3
        assert sorted(p.name for p in lib.glob("*.mp3")) == before
        assert sorted(p.name for p in pl.glob("*.mp3")) == before

    col = Collection("Lista", tracks)
    diff = library.compare(pl, col)
    assert (diff["added"], diff["retry"], diff["removed"], diff["kept"]) == ([], [], [], 3)


def test_failure_is_recorded_with_the_right_name_and_compare_retries_it(tmp_path, studio):
    studio.missing = {"b"}
    tracks = two_recordings()
    run_list(tmp_path, tracks)
    pl = tmp_path / "Lista"
    failed = library.read_meta(pl)["failed"]
    assert [f["file"] for f in failed] == ["A - T (5m30s)"]
    diff = library.compare(pl, Collection("Lista", tracks))
    assert [t.spotify_id for t in diff["retry"]] == ["b"] and diff["added"] == []
    assert diff["removed"] == [] and diff["kept"] == 2
    studio.missing = set()
    _, snap = run_list(tmp_path, tracks)
    assert Path(snap["tracks"][1]["file"]).stem == "A - T (5m30s)"
    assert library.compare(pl, Collection("Lista", tracks))["retry"] == []


# ───────────── revisão: o que a pessoa já tem nunca é baixado de novo ─────────────


def test_old_file_with_edited_tags_is_reused(tmp_path, studio):
    lib = library.all_songs_dir(tmp_path)
    old_mp3(lib / "A - T.mp3", "Título corrigido à mão", "Outro Nome")  # tags editadas, nome igual
    t = track(sid="s1", dur=252)
    pl = library.playlist_dir(tmp_path, "L")
    assert fetch(t, tmp_path, pl) == (downloader.SKIPPED, "A - T")
    assert studio.calls == []
    diff = library.compare(pl, Collection("L", [t]))
    assert (len(diff["added"]), diff["removed"], diff["kept"]) == (0, [], 1)


def test_old_file_in_playlist_folder_with_edited_tags_is_adopted(tmp_path, studio):
    pl = library.playlist_dir(tmp_path, "L")
    old_mp3(pl / "A - T.mp3", "Outro título", "Outro")
    assert fetch(track(sid="s1", dur=252), tmp_path, pl) == (downloader.SKIPPED, "A - T")
    assert studio.calls == []


def two_same_name() -> tuple[Track, Track]:
    return track(sid="a", dur=200), track(sid="b", dur=300)


@pytest.mark.parametrize("reverse", [False, True])
def test_untagged_old_file_is_shared_by_every_track_with_that_name(tmp_path, studio, reverse):
    lib = library.all_songs_dir(tmp_path)
    old_mp3(lib / "A - T.mp3", "T", "A")
    tracks = list(two_same_name())
    tracks = tracks[::-1] if reverse else tracks
    pl = library.playlist_dir(tmp_path, "L")
    assert [fetch(t, tmp_path, pl) for t in tracks] == [(downloader.SKIPPED, "A - T")] * 2
    assert studio.calls == []
    col = Collection("L", tracks)
    diff = library.compare(pl, col)
    assert (diff["added"], diff["retry"], diff["removed"], diff["kept"]) == ([], [], [], 1)
    assert naming.plan_names(tracks, lib, pl) == ["A - T", "A - T"]


@pytest.mark.parametrize("reverse", [False, True])
def test_untagged_old_file_with_a_job_changes_nothing_on_rerun(tmp_path, studio, reverse):
    old_mp3(library.all_songs_dir(tmp_path) / "A - T.mp3", "T", "A")
    tracks = list(two_same_name())
    tracks = tracks[::-1] if reverse else tracks
    for _ in range(2):
        _, snap = run_list(tmp_path, tracks)
        assert [Path(t["file"]).stem for t in snap["tracks"]] == ["A - T", "A - T"]
        assert studio.calls == []
    diff = library.compare(tmp_path / "Lista", Collection("Lista", tracks))
    assert (diff["added"], diff["retry"], diff["removed"]) == ([], [], [])


def long_pair() -> list[Track]:
    return [movement("I. Allegro"), movement("II. Adagio")]


def _none(lib, pl, tracks):
    pass


def _untagged(lib, pl, tracks):
    old_mp3(lib / "A - T.mp3", "T", "A")


def _tagged(lib, pl, tracks):
    t = tracks[0]
    old_mp3(lib / f"{naming.base_name(t)}.mp3", t.title, t.artist)
    tags = ID3(lib / f"{naming.base_name(t)}.mp3")
    identity.write_identity(tags, t)
    tags.save(lib / f"{naming.base_name(t)}.mp3")


def _cut_name(lib, pl, tracks):
    first = tracks[0]
    old_mp3(lib / f"{naming.legacy_name(first)}.mp3", first.title, first.artist)


def _playlist_only(lib, pl, tracks):
    old_mp3(pl / "A - T.mp3", "T", "A")


SCENARIOS = {
    "nada": (_none, "same"),
    "antigo sem tags": (_untagged, "same"),
    "com tags": (_tagged, "same"),
    "só na playlist": (_playlist_only, "same"),
    "nome cortado": (_cut_name, "long"),
}


@pytest.mark.parametrize("order", ["ab", "ba", "aba", "abba"])
@pytest.mark.parametrize("scenario", list(SCENARIOS))
def test_fetching_every_track_agrees_with_plan_and_compare(tmp_path, studio, scenario, order):
    make, kind = SCENARIOS[scenario]
    base = list(two_same_name()) if kind == "same" else long_pair()
    lib, pl = library.all_songs_dir(tmp_path), library.playlist_dir(tmp_path, "L")
    make(lib, pl, base)
    tracks = [base["ab".index(c) if c in "ab" else 0] for c in order]
    names = [fetch(t, tmp_path, pl)[1] for t in tracks]
    done = len(studio.calls)
    col = Collection("L", tracks)
    diff = library.compare(pl, col)
    assert (diff["added"], diff["retry"], diff["removed"]) == ([], [], [])
    assert naming.plan_names(tracks, lib, pl) == names
    assert [naming.choose_name(lib, t, pl)[0] for t in tracks] == names
    assert [fetch(t, tmp_path, pl)[0] for t in tracks] == [downloader.SKIPPED] * len(tracks)
    assert len(studio.calls) == done  # a segunda rodada não baixa nada
    assert library.compare(pl, col) == diff


def test_new_tagged_recordings_still_get_separate_files(tmp_path, studio):
    a, b = two_same_name()
    pl = library.playlist_dir(tmp_path, "L")
    assert [fetch(t, tmp_path, pl)[1] for t in (a, b)] == ["A - T", "A - T (5m00s)"]
    assert len(studio.calls) == 2


def test_compare_reads_each_file_only_once(tmp_path, monkeypatch):
    lib, pl = library.all_songs_dir(tmp_path), library.playlist_dir(tmp_path, "L")
    tracks = [track(f"T{i}", sid=f"s{i}", dur=100 + i) for i in range(3)]
    for t in tracks:
        tagged_file = old_mp3(lib / f"{naming.base_name(t)}.mp3", t.title, t.artist)
        tags = ID3(tagged_file)
        identity.write_identity(tags, t)
        tags.save(tagged_file)
    parses: list[Path] = []
    real = identity._parse
    monkeypatch.setattr(identity, "_parse", lambda path: parses.append(path) or real(path))
    col = Collection("L", tracks)
    library.compare(pl, col)
    assert len(parses) == 3
    library.compare(pl, col)
    assert len(parses) == 3  # biblioteca igual: nada é lido de novo
    changed = lib / f"{naming.base_name(tracks[0])}.mp3"
    tags = ID3(changed)
    tags.add(TIT2(encoding=3, text="Mudou"))
    tags.save(changed)
    library.compare(pl, col)
    assert len(parses) == 4 and parses[-1] == changed
    for hit in identity._cache.values():  # só texto e números: nenhuma capa guardada
        assert hit.info is None or not any(isinstance(v, bytes) for v in vars(hit.info).values())


def test_temp_name_must_match_whole_name():
    assert downloader.is_tmp_name(".trackport-tmp-abc_12")
    assert not downloader.is_tmp_name(".trackport-tmp-abc\n")
    assert not downloader.is_tmp_name(".trackport-tmp-")
    assert not downloader.is_tmp_name("x.trackport-tmp-abc")
