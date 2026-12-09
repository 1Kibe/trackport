"""SoundCloud: links aceitos e recusados, a busca (só quando o YouTube Music não tem a certa), o
julgamento com as regras de sempre, a prévia de 30 s das faixas Go+ e o download.

Nada sai para a internet: o yt-dlp é trocado por um falso e as buscas são respostas prontas."""

from __future__ import annotations

import io
from typing import ClassVar

import pytest
import yt_dlp
from mutagen.id3 import ID3
from yt_dlp.networking import Response
from yt_dlp.networking.exceptions import HTTPError
from yt_dlp.utils import DownloadError

from trackport import downloader, loudness, matcher, origin, soundcloud, tagger, ytdlp, ytmusic
from trackport.matcher import SearchError, find, from_link, search
from trackport.models import Track

# as funções de verdade: o conftest troca as duas por versões sem rede em todo teste
REAL_SEARCH, REAL_TRACK = soundcloud.search, soundcloud.track

VID = "dQw4w9WgXcQ"
PATH = "tv-fm/teku-ising-shirako-takamoto-tributo"
TEKU = Track("TEKU-ISING", ["TV-FM"], duration=173)


def yt(vid, title, artist, dur):
    return {"videoId": vid, "title": title, "artists": [{"name": artist}], "duration_seconds": dur}


def sc(path, title, uploader, dur, preview=False):
    return {"id": path, "title": title, "uploader": uploader, "duration": dur, "preview": preview}


class YT:
    """Busca falsa do YouTube Music (por filtro)."""

    def __init__(self, songs=(), videos=(), fail=False):
        self.songs, self.videos, self.fail = list(songs), list(videos), fail
        self.calls: list[tuple[str, str]] = []

    def __call__(self, query, flt):
        self.calls.append((query, flt))
        if self.fail:
            raise RuntimeError("rede caiu")
        return list(self.songs if flt == "songs" else self.videos)


class SC:
    """Busca falsa do SoundCloud."""

    def __init__(self, entries=(), fail=False):
        self.entries, self.fail = list(entries), fail
        self.calls: list[str] = []

    def __call__(self, query):
        self.calls.append(query)
        if self.fail:
            raise DownloadError("rede caiu")
        return list(self.entries)


# o título do Spotify: com o tema e o jogo, o SoundCloud não acha nada
REAL = Track("TEKU-ISING (Shirako Takamoto Theme) [Hot Wheels Acceleracers]", ["TV-FM"], duration=173)


class OnlyShort(SC):
    """O SoundCloud de verdade: com parênteses ou colchetes na busca, não acha a faixa."""

    def __call__(self, query):
        self.calls.append(query)
        if self.fail and "(" not in query:
            raise DownloadError("rede caiu")
        return [] if "(" in query else [sc(PATH, "TEKU-ISING", "TV-FM", 173.979)]


def services(result_or_list):
    options = getattr(result_or_list, "options", result_or_list)
    return {c.video_id: c.service for c in options}


# ───────────── links ─────────────


@pytest.mark.parametrize(
    "link",
    [
        f"https://soundcloud.com/{PATH}",
        f"https://www.soundcloud.com/{PATH}",
        f"https://m.soundcloud.com/{PATH}",
        f"https://soundcloud.com/{PATH}/",
        f"https://soundcloud.com/{PATH}?si=abc123&utm_source=clipboard&utm_medium=text",
        f"https://soundcloud.com/{PATH}#t=1:02",
        f"  https://SoundCloud.com/{PATH}  ",
    ],
)
def test_track_links_give_only_the_checked_path(link):
    assert soundcloud.path_from_link(link) == PATH
    assert matcher.audio_from_link(link) == (origin.SOUNDCLOUD, PATH)


@pytest.mark.parametrize(
    "link",
    [
        f"http://soundcloud.com/{PATH}",  # sem https
        f"https://user:senha@soundcloud.com/{PATH}",  # usuário e senha
        f"https://user@soundcloud.com/{PATH}",
        f"https://soundcloud.com:443/{PATH}",  # porta
        f"https://soundcloud.com:8080/{PATH}",
        "https://on.soundcloud.com/AbCdEf123",  # encurtador
        "https://snd.sc/abc",
        "https://soundcloud.com/tv-fm/sets/minha-lista",  # set (playlist)
        "https://soundcloud.com/tv-fm/sets",
        "https://soundcloud.com/tv-fm",  # perfil
        "https://soundcloud.com/tv-fm/likes",
        "https://soundcloud.com/tv-fm/tracks",
        "https://soundcloud.com/tv-fm/reposts",
        "https://soundcloud.com/discover/sets",  # páginas do site
        "https://soundcloud.com/search/sounds",
        "https://soundcloud.com/you/likes",
        "https://soundcloud.com/",
        "https://soundcloud.com/tv-fm/faixa/outra",  # outros caminhos
        "https://soundcloud.com//faixa",
        "https://soundcloud.com/tv-fm/faixa%2Foutra",
        "https://soundcloud.com/tv%2Dfm/faixa",
        "https://soundcloud.com/../etc/passwd",
    ],
)
def test_soundcloud_links_that_are_not_a_track_are_refused(link, monkeypatch):
    with pytest.raises(soundcloud.BadLink):
        soundcloud.path_from_link(link)
    monkeypatch.setattr(soundcloud, "track", lambda path: pytest.fail("não devia consultar"))
    monkeypatch.setattr(ytmusic, "client", lambda: pytest.fail("não devia consultar"))
    with pytest.raises(matcher.InvalidLink):
        from_link(link, TEKU)


@pytest.mark.parametrize(
    "link",
    [
        f"https://soundcloud.com.evil.com/{PATH}",
        f"https://evilsoundcloud.com/{PATH}",
        "https://api.soundcloud.com/tracks/123",
        "https://api-v2.soundcloud.com/tracks/123",
        f"soundcloud.com/{PATH}",
        f"https://evil.com/soundcloud.com/{PATH}",
        "javascript:alert(1)",
        "",
    ],
)
def test_other_hosts_are_never_soundcloud(link, monkeypatch):
    with pytest.raises(soundcloud.BadLink):
        soundcloud.path_from_link(link)
    monkeypatch.setattr(soundcloud, "track", lambda path: pytest.fail("não devia consultar"))
    monkeypatch.setattr(ytmusic, "client", lambda: pytest.fail("não devia consultar"))
    with pytest.raises(matcher.InvalidLink):
        from_link(link, TEKU)


def test_short_link_says_why():
    with pytest.raises(soundcloud.BadLink, match="encurtado"):
        soundcloud.path_from_link("https://on.soundcloud.com/AbCd")


def test_pasted_link_is_read_only_by_its_checked_path(monkeypatch):
    seen = []

    def track(path):
        seen.append(path)
        return sc(path, "TEKU-ISING", "TV-FM", 173.979)

    monkeypatch.setattr(soundcloud, "track", track)
    c = from_link(f"https://m.soundcloud.com/{PATH}?si=segredo&utm_source=x", TEKU)
    assert seen == [PATH]
    assert (c.video_id, c.service, c.verdict, c.channel, c.official) == (
        PATH,
        "soundcloud",
        "sure",
        "TV-FM",
        False,
    )


def test_pasted_link_missing_is_not_found_and_network_error_is_a_soundcloud_search_error(monkeypatch):
    def missing(path):
        raise soundcloud.Unavailable("faixa não encontrada")

    monkeypatch.setattr(soundcloud, "track", missing)
    with pytest.raises(matcher.NotFound):
        from_link(f"https://soundcloud.com/{PATH}", TEKU)

    def broken(path):
        raise DownloadError("rede caiu")

    monkeypatch.setattr(soundcloud, "track", broken)
    with pytest.raises(SearchError) as e:
        from_link(f"https://soundcloud.com/{PATH}", TEKU)
    assert e.value.service == origin.SOUNDCLOUD


def test_youtube_ids_and_soundcloud_paths_never_mix():
    assert origin.audio_service(VID) == origin.YOUTUBE_MUSIC
    assert origin.audio_service(PATH) == origin.SOUNDCLOUD
    for bad in (
        "",
        "a" * 10,
        "a/b/c",
        "tv-fm/sets",
        "discover/x",
        "../x",
        f"https://soundcloud.com/{PATH}",
        None,
        3,
    ):
        assert origin.audio_service(bad) is None, bad
    assert origin.valid_audio(None, VID) and origin.valid_audio("", VID)  # sem serviço: YouTube Music
    assert origin.valid_audio("soundcloud", PATH) and origin.valid_audio("youtube_music", VID)
    assert not origin.valid_audio(None, PATH)
    assert not origin.valid_audio("youtube_music", PATH) and not origin.valid_audio("soundcloud", VID)
    assert not origin.valid_audio("tidal", VID)
    assert origin.audio_url(PATH) == f"https://soundcloud.com/{PATH}"


# ───────────── a busca e a leitura de uma faixa (yt-dlp falso) ─────────────


class FakeYDL:
    """O yt-dlp de mentira: guarda as opções e o endereço pedidos e devolve a resposta pronta."""

    made: ClassVar[list[FakeYDL]] = []
    answer: ClassVar[object] = None

    def __init__(self, opts):
        self.opts, self.urls, self.kwargs = opts, [], []
        FakeYDL.made.append(self)

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def extract_info(self, url, **kw):
        self.urls.append(url)
        self.kwargs.append(kw)
        if isinstance(FakeYDL.answer, BaseException):
            raise FakeYDL.answer
        return FakeYDL.answer


@pytest.fixture
def ydl(monkeypatch):
    FakeYDL.made, FakeYDL.answer = [], None
    monkeypatch.setattr(yt_dlp, "YoutubeDL", FakeYDL)
    return FakeYDL


def page(path, **extra):
    return {"webpage_url": f"https://soundcloud.com/{path}", "title": "Faixa", "uploader": "Perfil", **extra}


def no_account(opts):
    assert opts["cookiefile"] is None and opts["cookiesfrombrowser"] is None
    assert opts["usenetrc"] is False and opts["netrc_cmd"] is None


def test_search_uses_only_the_soundcloud_search_without_account(ydl):
    preview_formats = [{"format_id": "hls_aac_preview"}, {"format_id": "http_mp3_preview"}]
    ydl.answer = {
        "entries": [
            page(PATH, title="TEKU-ISING", uploader="TV-FM", duration=173.979),
            page(PATH, title="repetida"),
            page("tv-fm/sets/lista"),  # set: fora
            # com parâmetros: fora
            page("tv-fm/outra", webpage_url="https://soundcloud.com/tv-fm/outra?in=x"),
            page("tv-fm/sem-titulo", title=""),
            {"webpage_url": "https://evil.com/tv-fm/x", "title": "Outro site"},
            page("tv-fm/go-plus", duration=30, formats=preview_formats),
            "lixo",
        ]
    }
    out = REAL_SEARCH("TV-FM TEKU-ISING")
    [made] = ydl.made
    assert made.urls == ["scsearch10:TV-FM TEKU-ISING"]
    assert (
        made.opts["allowed_extractors"] == ["soundcloud:search"]
        and made.opts["extract_flat"] == "in_playlist"
    )
    no_account(made.opts)
    assert [e["id"] for e in out] == [PATH, "tv-fm/go-plus"]
    assert out[0] == {
        "id": PATH,
        "title": "TEKU-ISING",
        "uploader": "TV-FM",
        "duration": 173.979,
        "preview": False,
    }
    assert out[1]["preview"] is True


def test_search_error_reaches_the_caller(ydl):
    ydl.answer = DownloadError("rede caiu")
    with pytest.raises(DownloadError):
        REAL_SEARCH("x")


def test_track_is_read_from_the_address_built_with_the_path(ydl):
    ydl.answer = {"_type": "video", **page(PATH, title="TEKU-ISING", uploader="TV-FM", duration=173.979)}
    entry = REAL_TRACK(PATH)
    [made] = ydl.made
    assert made.urls == [f"https://soundcloud.com/{PATH}"] and made.kwargs == [
        {"download": False, "process": False}
    ]
    assert made.opts["allowed_extractors"] == ["soundcloud"] and made.opts["noplaylist"] is True
    no_account(made.opts)
    assert entry["id"] == PATH and entry["duration"] == 173.979 and entry["preview"] is False


def test_track_missing_or_not_a_track_is_unavailable_and_network_error_is_raised(ydl):
    with pytest.raises(soundcloud.Unavailable):
        REAL_TRACK("tv-fm/sets")  # caminho inválido: nem pergunta
    assert ydl.made == []
    gone = HTTPError(
        Response(fp=io.BytesIO(b""), url=f"https://soundcloud.com/{PATH}", headers={}, status=404)
    )
    ydl.answer = DownloadError("HTTP Error 404", exc_info=(HTTPError, gone, None))
    with pytest.raises(soundcloud.Unavailable):
        REAL_TRACK(PATH)
    ydl.answer = {"_type": "playlist", "entries": []}
    with pytest.raises(soundcloud.Unavailable):
        REAL_TRACK(PATH)
    ydl.answer = DownloadError("rede caiu")
    with pytest.raises(DownloadError):
        REAL_TRACK(PATH)


# ───────────── a busca automática: YouTube Music primeiro ─────────────


def test_youtube_music_sure_never_searches_soundcloud():
    sound = SC([sc(PATH, "TEKU-ISING", "TV-FM", 173)])
    res = find(TEKU, searches=YT(songs=[yt(VID, "TEKU-ISING", "TV-FM", 173)]), sound_searches=sound)
    assert res.sure.video_id == VID and res.sure.service == origin.YOUTUBE_MUSIC
    assert sound.calls == []


def test_soundcloud_sure_downloads_alone_when_youtube_music_has_none():
    sound = SC(
        [sc("outro/remix", "TEKU-ISING (Remix)", "Outro", 200), sc(PATH, "TEKU-ISING", "TV-FM", 173.979)]
    )
    res = find(TEKU, searches=YT(), sound_searches=sound)
    assert res.sure is not None and res.sure.video_id == PATH and res.sure.service == origin.SOUNDCLOUD
    assert res.sure.verdict == matcher.SURE and res.sure.diff == 0 and res.sure.channel == "TV-FM"
    assert sound.calls == ["TV-FM TEKU-ISING"]  # parou na primeira busca que achou a certa


def test_soundcloud_doubt_goes_to_review_with_both_services_side_by_side():
    youtube = YT(videos=[yt(VID, "TEKU-ISING", "Fã Clube", 174)])
    sound = SC([sc(PATH, "TEKU-ISING", "Repostador", 173)])
    res = find(TEKU, searches=youtube, sound_searches=sound)
    assert res.sure is None
    assert services(res) == {VID: "youtube_music", PATH: "soundcloud"}
    assert all(c.verdict == matcher.REVIEW for c in res.options)
    assert [c.service for c in res.options] == ["soundcloud", "youtube_music"]  # menor diferença primeiro


def test_soundcloud_rejected_results_are_left_out():
    sound = SC(
        [
            sc("tv-fm/outra", "Outra Música", "TV-FM", 173),  # outro título
            sc("tv-fm/longa", "TEKU-ISING", "TV-FM", 240),  # duração muito diferente
            sc("tv-fm/ao-vivo", "TEKU-ISING (Ao Vivo)", "TV-FM", 173),  # versão
        ]
    )
    res = find(TEKU, searches=YT(), sound_searches=sound)
    assert res.sure is None and res.options == []


def test_thirty_second_preview_is_refused_by_duration_or_by_flag():
    by_duration = SC([sc(PATH, "TEKU-ISING", "TV-FM", 30)])
    assert find(TEKU, searches=YT(), sound_searches=by_duration).options == []
    flagged = SC([sc(PATH, "TEKU-ISING", "TV-FM", 173, preview=True)])
    assert find(TEKU, searches=YT(), sound_searches=flagged).options == []
    # na busca manual ela aparece, recusada e com o motivo
    [c] = search("teku", TEKU, searches=YT(), sound_searches=by_duration)
    assert c.verdict == matcher.REJECTED and "preview" in c.reasons and c.service == "soundcloud"


def test_a_song_that_really_has_thirty_seconds_is_not_a_preview():
    short = Track("Vinheta", ["TV-FM"], duration=30)
    res = find(short, searches=YT(), sound_searches=SC([sc("tv-fm/vinheta", "Vinheta", "TV-FM", 30.4)]))
    assert res.sure.video_id == "tv-fm/vinheta"
    assert matcher.looks_like_preview(30, TEKU) and not matcher.looks_like_preview(30, short)
    assert not matcher.looks_like_preview(173, TEKU)


def test_soundcloud_search_error_keeps_youtube_options_or_is_a_soundcloud_error():
    youtube = YT(videos=[yt(VID, "TEKU-ISING", "Fã Clube", 174)])
    res = find(TEKU, searches=youtube, sound_searches=SC(fail=True))
    assert res.sure is None and services(res) == {VID: "youtube_music"}
    with pytest.raises(SearchError) as e:
        find(TEKU, searches=YT(), sound_searches=SC(fail=True))
    assert e.value.service == origin.SOUNDCLOUD


def test_youtube_music_not_answering_is_an_error_and_soundcloud_is_not_searched():
    sound = SC([sc(PATH, "TEKU-ISING", "TV-FM", 173)])
    with pytest.raises(SearchError) as e:
        find(TEKU, searches=YT(fail=True), sound_searches=sound)
    assert e.value.service == origin.YOUTUBE_MUSIC and sound.calls == []


def test_soundcloud_also_searches_the_title_without_the_subtitle():
    sound = OnlyShort()
    res = find(REAL, searches=YT(), sound_searches=sound)
    assert sound.calls == [
        "TV-FM TEKU-ISING (Shirako Takamoto Theme) [Hot Wheels Acceleracers]",
        "TV-FM TEKU-ISING",
    ]
    # achada pelo título curto; o título não é o mesmo, então a pessoa confere
    assert [(c.video_id, c.service, c.verdict) for c in res.options] == [(PATH, "soundcloud", matcher.REVIEW)]
    assert res.sure is None


def test_youtube_music_answering_only_in_part_keeps_soundcloud_sure_for_the_person():
    class SongsDown(YT):
        def __call__(self, query, flt):
            if flt == "songs":
                raise RuntimeError("rede caiu")
            return super().__call__(query, flt)

    sound = SC([sc(PATH, "TEKU-ISING", "TV-FM", 173)])
    res = find(TEKU, searches=SongsDown(), sound_searches=sound)
    # o áudio oficial pode estar justamente na busca que falhou: a certa do SoundCloud não baixa sozinha
    assert res.sure is None
    assert [(c.video_id, c.verdict) for c in res.options] == [(PATH, matcher.SURE)]


def test_soundcloud_options_keep_their_room_among_the_ten():
    videos = [yt(f"v{i:010d}", "TEKU-ISING", "Fã Clube", 174) for i in range(12)]
    sound = SC([sc(f"perfil/teku-{i}", "TEKU-ISING", "Repostador", 175) for i in range(5)])
    res = find(TEKU, searches=YT(videos=videos), sound_searches=sound)
    assert len(res.options) == matcher.MAX_OPTIONS
    assert sum(c.service == "soundcloud" for c in res.options) == matcher.SOUNDCLOUD_ROOM


def test_manual_search_looks_in_both_services():
    youtube = YT(songs=[yt(VID, "TEKU-ISING", "TV-FM", 173)])
    sound = SC([sc(PATH, "TEKU-ISING", "TV-FM", 173), sc("x/outra", "Outra", "X", 100)])
    out = search("teku ising", TEKU, searches=youtube, sound_searches=sound)
    assert services(out) == {VID: "youtube_music", PATH: "soundcloud", "x/outra": "soundcloud"}
    assert sound.calls == ["teku ising"]
    assert [c.verdict for c in out] == ["sure", "sure", "rejected"]


def test_manual_search_also_tries_soundcloud_without_what_is_in_brackets():
    # a janela começa com "artista título": com o título do Spotify, o SoundCloud não acharia nada
    sound = OnlyShort()
    query = "TV-FM TEKU-ISING (Shirako Takamoto Theme) [Hot Wheels Acceleracers]"
    out = search(query, REAL, searches=YT(), sound_searches=sound)
    assert sound.calls == [query, "TV-FM TEKU-ISING"]
    assert [c.video_id for c in out if c.service == origin.SOUNDCLOUD] == [PATH]
    # sem parênteses, uma busca só; e o " - " de "Artista - Música" não corta o texto
    for typed in ("TEKU-ISING TV-FM", "TV-FM - TEKU-ISING"):
        sound = OnlyShort()
        search(typed, REAL, searches=YT(), sound_searches=sound)
        assert sound.calls == [typed]


def test_manual_search_answers_if_one_soundcloud_search_fails():
    sound = OnlyShort(fail=True)  # a busca curta falha; a longa responde, sem nada
    out = search("TV-FM TEKU-ISING (Tema)", REAL, searches=YT(), sound_searches=sound)
    assert out == [] and len(sound.calls) == 2


def test_manual_search_with_only_soundcloud_failing_still_answers():
    out = search(
        "q", TEKU, searches=YT(songs=[yt(VID, "TEKU-ISING", "TV-FM", 173)]), sound_searches=SC(fail=True)
    )
    assert [c.video_id for c in out] == [VID]
    with pytest.raises(SearchError) as e:
        search("q", TEKU, searches=YT(), sound_searches=SC(fail=True))
    assert e.value.service == origin.SOUNDCLOUD


def test_chosen_audio_goes_straight_to_its_service():
    picked = find(Track("T", ["A"], audio_id=PATH))
    assert (picked.sure.video_id, picked.sure.service) == (PATH, "soundcloud")
    old = find(Track("T", ["A"], audio_id=VID))  # escolha de antes: só o id do YouTube
    assert (old.sure.video_id, old.sure.service) == (VID, "youtube_music")


# ───────────── o download ─────────────


class Studio:
    """O SoundCloud de mentira para o download: o que o yt-dlp responde e o que ele recebeu."""

    def __init__(self) -> None:
        self.info: dict = {}
        self.opts: dict = {}
        self.urls: list[str] = []
        self.processed = 0


@pytest.fixture
def studio(monkeypatch):
    st = Studio()
    st.info = {
        "_type": "video",
        "id": "1234",
        "title": "TEKU-ISING",
        "uploader": "TV-FM",
        "duration": 173.979,
        "webpage_url": f"https://soundcloud.com/{PATH}",
        "formats": [{"format_id": "hls_aac_160k"}, {"format_id": "hls_aac_preview"}],
    }

    class DownloadYDL:
        def __init__(self, opts):
            st.opts = opts

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def extract_info(self, url, download=True, process=True):
            assert download is False and process is False  # primeiro só lê, sem baixar
            st.urls.append(url)
            return dict(st.info)

        def process_ie_result(self, info, download=True):
            st.processed += 1
            for hook in self.opts_hooks():
                hook({"status": "downloading", "downloaded_bytes": 1, "total_bytes": 2, "info_dict": info})
            base = st.opts["outtmpl"].replace("%%", "%").removesuffix(".%(ext)s")
            open(base + ".mp3", "wb").close()
            return info

        def download(self, urls):
            pytest.fail("o SoundCloud nunca é baixado pelo endereço cru")

        def opts_hooks(self):
            return st.opts.get("progress_hooks", [])

    monkeypatch.setattr(yt_dlp, "YoutubeDL", DownloadYDL)
    monkeypatch.setattr(tagger, "fetch_cover", lambda t, *a: None)
    monkeypatch.setattr(loudness, "measure", lambda path: None)
    return st


def sc_candidate(verdict=matcher.SURE, path=PATH, reasons=()):
    return matcher.Candidate(path, "TEKU-ISING", "TV-FM", 174, False, verdict, 1, list(reasons), "soundcloud")


def with_find(monkeypatch, sure, options):
    monkeypatch.setattr(matcher, "find", lambda t: matcher.Result(sure, list(options)))


def leftovers(folder):
    return sorted(p.name for p in folder.iterdir()) if folder.exists() else []


def test_soundcloud_download_builds_the_address_and_records_soundcloud_in_the_tags(
    tmp_path, monkeypatch, studio
):
    cand = sc_candidate()
    with_find(monkeypatch, cand, [cand])
    t = Track(
        "TEKU-ISING",
        ["TV-FM"],
        duration=173,
        spotify_id="x",
        source="spotify",
        source_id="4uLU6hMCjMI75M1A2tKUQC",
    )
    status, name = downloader.download(t, tmp_path, "0")
    assert status == downloader.OK
    assert studio.urls == [f"https://soundcloud.com/{PATH}"] and studio.processed == 1
    assert studio.opts["format"] == downloader.SOUNDCLOUD_FORMAT and "preview" in studio.opts["format"]
    assert studio.opts["allowed_extractors"] == ["soundcloud"] and studio.opts["noplaylist"] is True
    no_account(studio.opts)
    tags = ID3(tmp_path / f"{name}.mp3")
    assert str(tags[f"TXXX:{origin.AUDIO_SERVICE_TAG}"]) == "soundcloud"
    audio = origin.read_audio(tags)
    assert audio["service"] == "soundcloud" and audio["video_id"] == PATH
    assert audio["url"] == f"https://soundcloud.com/{PATH}" and audio["channel"] == "TV-FM"
    assert audio["artist_channel"] is True and audio["chosen"] is False and audio["duration"] == 173
    assert "TXXX:TRACKPORT_VIDEO" not in tags  # o áudio nunca vira código de identidade
    assert origin.read_origin(tags)["service"] == "spotify"


def test_only_the_preview_never_downloads_and_the_other_options_go_to_the_person(
    tmp_path, monkeypatch, studio
):
    studio.info["formats"] = [{"format_id": "hls_aac_preview"}, {"format_id": "http_mp3_preview"}]
    other = matcher.Candidate(VID, "TEKU-ISING", "Fã Clube", 174, False, matcher.REVIEW, 1, ["channel"])
    cand = sc_candidate()
    with_find(monkeypatch, cand, [cand, other])
    with pytest.raises(downloader.NeedsChoice) as e:
        downloader.download(TEKU, tmp_path, "0")
    assert [o.video_id for o in e.value.options] == [VID]
    assert studio.processed == 0 and leftovers(tmp_path) == []


def test_only_the_preview_and_nothing_else_is_not_found(tmp_path, monkeypatch, studio):
    studio.info["formats"] = [{"format_id": "hls_aac_preview"}]
    cand = sc_candidate()
    with_find(monkeypatch, cand, [cand])
    status, _ = downloader.download(TEKU, tmp_path, "0")
    assert status == downloader.NOT_FOUND and studio.processed == 0 and leftovers(tmp_path) == []


def test_chosen_preview_tells_the_person(tmp_path, monkeypatch, studio):
    studio.info["formats"] = [{"format_id": "hls_aac_preview"}]
    t = Track("TEKU-ISING", ["TV-FM"], duration=173, audio_id=PATH)
    with pytest.raises(downloader.PreviewOnly):
        downloader.download(t, tmp_path, "0")
    assert leftovers(tmp_path) == []


class Length:
    """Troca a leitura da duração do MP3 (o arquivo do teste não tem áudio)."""

    def __init__(self, seconds):
        self.info = type("Info", (), {"length": seconds})()


def test_audio_much_shorter_than_the_song_is_the_preview_even_if_nobody_said(tmp_path, monkeypatch, studio):
    import mutagen.mp3

    cand = sc_candidate()
    with_find(monkeypatch, cand, [cand])
    monkeypatch.setattr(mutagen.mp3, "MP3", lambda path: Length(30.0))
    status, _ = downloader.download(TEKU, tmp_path, "0")
    assert status == downloader.NOT_FOUND and leftovers(tmp_path) == []
    monkeypatch.setattr(mutagen.mp3, "MP3", lambda path: Length(173.5))
    status, name = downloader.download(TEKU, tmp_path, "0")
    assert status == downloader.OK and (tmp_path / f"{name}.mp3").is_file()


def test_cut_short_compares_a_choice_only_with_what_soundcloud_announced(tmp_path, monkeypatch):
    import mutagen.mp3

    mp3 = tmp_path / "a.mp3"
    mp3.write_bytes(b"")
    monkeypatch.setattr(mutagen.mp3, "MP3", lambda path: Length(120.0))
    automatic = Track("T", ["A"], duration=173)
    chosen = Track("T", ["A"], duration=173, audio_id=PATH)
    assert downloader.cut_short(mp3, automatic, {"duration": 120})  # a faixa pedida tem 173 s
    assert not downloader.cut_short(mp3, chosen, {"duration": 120})  # a pessoa escolheu um áudio de 120 s
    assert downloader.cut_short(mp3, chosen, {"duration": 173})
    assert not downloader.cut_short(mp3, Track("T", ["A"]), {})  # sem duração conhecida, nada a dizer
    monkeypatch.setattr(mutagen.mp3, "MP3", lambda path: (_ for _ in ()).throw(ValueError("não abre")))
    assert not downloader.cut_short(mp3, automatic, {"duration": 173})


def test_youtube_download_is_unchanged(tmp_path, monkeypatch):
    calls = []

    class YouTubeYDL:
        def __init__(self, opts):
            self.opts = opts

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def download(self, urls):
            calls.append((urls, self.opts))
            base = self.opts["outtmpl"].replace("%%", "%").removesuffix(".%(ext)s")
            open(base + ".mp3", "wb").close()

    monkeypatch.setattr(yt_dlp, "YoutubeDL", YouTubeYDL)
    monkeypatch.setattr(tagger, "fetch_cover", lambda t, *a: None)
    monkeypatch.setattr(loudness, "measure", lambda path: None)
    cand = matcher.Candidate(VID, "TEKU-ISING", "TV-FM", 173, True, matcher.SURE, 0, [])
    with_find(monkeypatch, cand, [cand])
    status, name = downloader.download(TEKU, tmp_path, "0")
    [(urls, opts)] = calls
    assert status == downloader.OK and urls == [f"https://music.youtube.com/watch?v={VID}"]
    # o YouTube vem pelo cliente sem o desafio JavaScript, e nada das travas do SoundCloud vale para ele
    assert opts["format"] == ytdlp.NO_JS_FORMAT and "allowed_extractors" not in opts
    assert opts["extractor_args"]["youtube"]["player_client"] == list(ytdlp.NO_JS_CLIENTS)
    audio = origin.read_audio(ID3(tmp_path / f"{name}.mp3"))
    assert audio["service"] == "youtube_music" and audio["url"] == f"https://music.youtube.com/watch?v={VID}"
