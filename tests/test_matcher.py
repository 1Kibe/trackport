from __future__ import annotations

import pytest

from trackport import matcher, ytmusic
from trackport.matcher import Candidate, SearchError, clean_title, find, from_link, norm, search
from trackport.models import Track


def r(vid, title, artist, dur):
    return {"videoId": vid, "title": title, "artists": [{"name": artist}], "duration_seconds": dur}


class Fake:
    """Busca falsa: guarda o que foi pedido e devolve resultados por filtro."""

    def __init__(self, songs=(), videos=(), fail=()):
        self.songs, self.videos, self.fail = list(songs), list(videos), set(fail)
        self.calls: list[tuple[str, str]] = []

    def __call__(self, query, flt):
        self.calls.append((query, flt))
        if flt in self.fail:
            raise RuntimeError("rede caiu")
        return list(self.songs if flt == "songs" else self.videos)


TWENTY = Track("my twenty first reason </3", ["wifiskeleton"], duration=105)


def verdicts(result):
    return {c.video_id: c.verdict for c in result.options}


def test_twenty_sucks_is_rejected():
    fake = Fake(songs=[r("bad", "twenty sucks", "wifiskeleton", 102)])
    res = find(TWENTY, searches=fake)
    assert res.sure is None and res.options == []


def test_other_channel_is_review():
    fake = Fake(videos=[r("v1", "wifiskeleton - my twenty first reason!", "Cars From Jupiter", 104)])
    res = find(TWENTY, searches=fake)
    assert res.sure is None
    assert verdicts(res) == {"v1": "review"}
    assert res.options[0].diff == -1 and "channel" in res.options[0].reasons


def test_remaster_by_other_channel_is_never_sure():
    fake = Fake(videos=[r("v1", "WIFISKELETON - my twenty first reason [ Akio remaster ]", "Akio", 106)])
    res = find(TWENTY, searches=fake)
    assert res.sure is None and verdicts(res) == {"v1": "review"}


def test_same_title_other_artist_five_seconds_is_not_sure():
    t = Track("Wii Party", ["void angel"], duration=152)
    res = find(t, searches=Fake(songs=[r("v", "Wii Party", "VGR", 157)]))
    assert res.sure is None and res.options == []


def test_extra_words_in_result_title_are_review():
    t = Track("angel", ["Lana"], duration=200)
    res = find(t, searches=Fake(songs=[r("v", "angel of death", "Lana", 201)]))
    assert res.sure is None and verdicts(res) == {"v": "review"}
    assert "title" in res.options[0].reasons


def test_different_number_is_review():
    t = Track("Part 1", ["Lana"], duration=200)
    res = find(t, searches=Fake(songs=[r("v", "Part 2", "Lana", 200)]))
    assert res.sure is None and verdicts(res) == {"v": "review"}
    assert "number" in res.options[0].reasons


def test_exact_match_on_artist_channel_is_sure_and_stops():
    t = Track("Evidências", ["Chitãozinho & Xororó"], duration=281)
    fake = Fake(
        songs=[r("good", "Evidências", "Chitãozinho & Xororó", 283)],
        videos=[r("never", "Evidências", "Chitãozinho & Xororó", 281)],
    )
    res = find(t, searches=fake)
    assert res.sure and res.sure.video_id == "good" and res.sure.verdict == "sure"
    assert res.sure.official is True and res.sure.diff == 2
    assert fake.calls == [("Chitãozinho & Xororó Evidências", "songs")]


def test_live_and_cover_never_win_over_original():
    t = Track("Evidências", ["Chitãozinho & Xororó"], duration=281)
    songs = [
        r("live", "Evidências (Ao Vivo)", "Chitãozinho & Xororó", 300),
        r("cover", "Evidências", "Fulano Cover", 281),
        r("good", "Evidências", "Chitãozinho & Xororó", 283),
    ]
    res = find(t, searches=Fake(songs=songs))
    assert res.sure.video_id == "good"
    assert "live" not in verdicts(res)


def test_version_in_result_is_rejected_and_in_track_is_review():
    plain = Track("Song", ["X"], duration=100)
    assert find(plain, searches=Fake(songs=[r("a", "Song (Live)", "X", 100)])).options == []
    for word in ("Remix", "Karaoke", "Instrumental", "Slowed", "Nightcore", "Acústico", "Demo"):
        assert find(plain, searches=Fake(songs=[r("a", f"Song - {word}", "X", 100)])).options == [], word
    wanted = Track("Song (Live)", ["X"], duration=100)
    res = find(wanted, searches=Fake(songs=[r("a", "Song", "X", 100)]))
    assert res.sure is None and verdicts(res) == {"a": "review"} and "version" in res.options[0].reasons


def test_version_words_are_whole_words_and_remix_in_track_is_fine():
    t = Track("Oliver", ["X"], duration=100)
    assert find(t, searches=Fake(songs=[r("v", "Oliver", "X", 100)])).sure
    t = Track("High Forever - Marlon Hoffstadt Remix", ["Petite Meller"], duration=229)
    hit = r("ok", "High Forever (Marlon Hoffstadt Remix)", "Petite Meller", 230)
    assert find(t, searches=Fake(songs=[hit])).sure.video_id == "ok"


def test_artist_name_in_result_title_is_not_a_version():
    t = Track("Lightning Crashes", ["Live"], duration=200)
    res = find(t, searches=Fake(songs=[r("v", "Live - Lightning Crashes", "Live", 200)]))
    assert res.sure and res.sure.video_id == "v"


def test_unknown_duration_is_never_sure():
    nodur = Track("Song", ["X"], duration=0)
    res = find(nodur, searches=Fake(songs=[r("a", "Song", "X", 100)]))
    assert res.sure is None and verdicts(res) == {"a": "review"}
    t = Track("Song", ["X"], duration=100)
    res = find(t, searches=Fake(songs=[r("a", "Song", "X", 0)]))
    assert res.sure is None and verdicts(res) == {"a": "review"}
    # sem duração e sem o artista: recusada
    assert find(t, searches=Fake(songs=[r("a", "Song", "Z", 0)])).options == []


def test_without_artist_only_within_three_seconds():
    t = Track("Song", ["X"], duration=100)
    assert verdicts(find(t, searches=Fake(songs=[r("a", "Song", "Z", 103)]))) == {"a": "review"}
    assert find(t, searches=Fake(songs=[r("a", "Song", "Z", 104)])).options == []


def test_more_than_ten_seconds_is_rejected_even_with_artist():
    t = Track("Song", ["X"], duration=100)
    assert find(t, searches=Fake(songs=[r("a", "Song", "X", 111)])).options == []
    assert verdicts(find(t, searches=Fake(songs=[r("a", "Song", "X", 110)]))) == {"a": "review"}


def test_unrelated_results_are_rejected():
    t = Track("TEKU-ISING (Shirako Takamoto Theme) [Hot Wheels Acceleracers]", ["TV-FM"], duration=173)
    res = [
        r("a", "AcceleRacers OST - Mark Mrdeza - Go", "Wordgamelive", 166),
        r("b", "Bassline", "DJCaponex", 164),
        r("c", "Battle Spec (Shirako Takamoto)", "AcePopcorn", 158),
    ]
    assert find(t, searches=Fake(songs=res)).options == []
    # o título-base só leva até "conferir": os títulos de fato diferem, mas não é outra música
    res = find(t, searches=Fake(songs=[r("ok", "Teku-Ising", "TV FM", 174)]))
    assert res.sure is None and verdicts(res) == {"ok": "review"} and "title" in res.options[0].reasons


def test_accents_and_punctuation_are_ignored():
    assert norm("Teku-Ising (Remix)") == "teku ising remix"
    t = Track("Evidencias", ["Chitaozinho & Xororo"], duration=281)
    assert find(t, searches=Fake(songs=[r("ok", "Evidências", "Chitãozinho & Xororó", 282)])).sure


def test_clean_title_removes_emoticons_and_noise_but_keeps_numbers_and_versions():
    assert clean_title("my twenty first reason </3") == "my twenty first reason"
    assert clean_title("so sad ˂/3 and <3 :( ok") == "so sad and ok"
    assert clean_title("Song (feat. Someone) [Official Video]") == "song"
    assert clean_title("Song (Lyrics) (prod. Z)") == "song"
    assert clean_title("Part 3") == "part 3"
    assert clean_title("1979") == "1979"
    assert clean_title("3") == "3"
    assert clean_title("Song (Remastered 2011)") == "song remastered 2011"
    assert clean_title("Song (Live)") == "song live"
    assert clean_title("Re:Zero - 12:30") == "re zero 12 30"


def test_emoticon_only_title_is_never_sure():
    t = Track("</3", ["X"], duration=100)
    res = find(t, searches=Fake(songs=[r("a", "</3", "X", 100)]))
    assert res.sure is None and verdicts(res) == {"a": "review"}


def test_number_only_title_can_be_sure():
    t = Track("1979", ["Smashing Pumpkins"], duration=265)
    assert find(t, searches=Fake(songs=[r("a", "1979", "Smashing Pumpkins", 265)])).sure
    assert find(t, searches=Fake(songs=[r("a", "1980", "Smashing Pumpkins", 265)])).options == []


def test_unspaced_scripts_compare_by_contained_text():
    t = Track("夜に駆ける", ["YOASOBI"], duration=261)
    assert find(t, searches=Fake(songs=[r("a", "夜に駆ける", "YOASOBI", 261)])).sure
    res = find(t, searches=Fake(songs=[r("a", "YOASOBI「夜に駆ける」 Official", "Other", 262)]))
    assert res.sure is None and verdicts(res) == {"a": "review"}
    assert find(t, searches=Fake(songs=[r("a", "全然違う曲です", "YOASOBI", 261)])).options == []


def test_searches_go_on_to_videos_and_cleaned_query_when_not_sure():
    fake = Fake(videos=[r("v", "wifiskeleton - my twenty first reason", "wifiskeleton", 105)])
    res = find(TWENTY, searches=fake)
    assert res.sure.video_id == "v"
    assert fake.calls == [
        ("wifiskeleton my twenty first reason </3", "songs"),
        ("wifiskeleton my twenty first reason </3", "videos"),
    ]
    fake = Fake()
    find(TWENTY, searches=fake)
    assert fake.calls == [
        ("wifiskeleton my twenty first reason </3", "songs"),
        ("wifiskeleton my twenty first reason </3", "videos"),
        ("wifiskeleton my twenty first reason", "songs"),
        ("wifiskeleton my twenty first reason", "videos"),
    ]
    fake = Fake()
    find(Track("Plain", ["A"], duration=10), searches=fake)
    assert len(fake.calls) == 2  # texto igual sem os símbolos: não repete


def test_options_are_deduped_ordered_and_limited_to_ten():
    t = Track("Song", ["X"], duration=100)
    songs = [r("dup", "Song", "Y", 102)]
    videos = [r(f"v{i:02d}", "Song", "Y", 100 + (i % 3)) for i in range(14)] + [r("dup", "Song", "Y", 100)]
    res = find(t, searches=Fake(songs=songs, videos=videos))
    ids = [c.video_id for c in res.options]
    assert len(ids) == 10 and len(set(ids)) == 10
    assert ids[0] == "dup" and res.options[0].official  # oficial primeiro
    diffs = [abs(c.diff) for c in res.options[1:]]
    assert diffs == sorted(diffs)


def test_sure_comes_before_official_review():
    t = Track("Song", ["X"], duration=100)
    songs = [r("rev", "Song", "Other", 101)]
    videos = [r("sure", "Song", "X", 100)]
    res = find(t, searches=Fake(songs=songs, videos=videos))
    assert [c.video_id for c in res.options] == ["sure", "rev"] and res.sure.video_id == "sure"


def test_one_failing_search_does_not_stop_the_others():
    t = Track("Song", ["X"], duration=100)
    res = find(t, searches=Fake(videos=[r("v", "Song", "X", 100)], fail={"songs"}))
    assert res.sure.video_id == "v"


def test_all_searches_failing_raises_search_error():
    with pytest.raises(SearchError):
        find(Track("Song", ["X"], duration=100), searches=Fake(fail={"songs", "videos"}))


def test_empty_results_are_not_an_error():
    res = find(Track("Song", ["X"], duration=100), searches=Fake())
    assert res.sure is None and res.options == []


def test_video_id_on_track_is_used_without_search():
    fake = Fake()
    res = find(Track("Song", ["X"], video_id="abcdefghijk"), searches=fake)
    assert res.sure.video_id == "abcdefghijk" and fake.calls == []


def test_search_includes_rejected_with_reasons_and_limits_to_ten():
    t = Track("Song", ["X"], duration=100)
    songs = [r("ok", "Song", "X", 100), r("far", "Song", "X", 150), r("other", "Totally Different", "Z", 100)]
    videos = [r(f"v{i}", "Song live", "X", 100) for i in range(12)]
    out = search("manual query", t, searches=Fake(songs=songs, videos=videos))
    assert len(out) == 10
    by_id = {c.video_id: c for c in out}
    assert out[0].video_id == "ok" and out[0].verdict == "sure"
    assert by_id["far"].verdict == "rejected" and "duration" in by_id["far"].reasons
    assert by_id["other"].verdict == "rejected" and "artist" in by_id["other"].reasons
    assert by_id["v0"].verdict == "rejected" and "version" in by_id["v0"].reasons
    assert [c.verdict for c in out] == sorted(
        (c.verdict for c in out), key=["sure", "review", "rejected"].index
    )


def test_search_raises_when_everything_fails():
    with pytest.raises(SearchError):
        search("q", Track("S", ["X"]), searches=Fake(fail={"songs", "videos"}))


@pytest.mark.parametrize(
    "link",
    [
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        "http://youtube.com/watch?v=dQw4w9WgXcQ&list=x",
        "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
        "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
        "https://youtu.be/dQw4w9WgXcQ?t=3",
        "https://www.youtube.com/shorts/dQw4w9WgXcQ",
    ],
)
def test_from_link_accepts_youtube_forms_and_never_touches_the_address(link, monkeypatch):
    seen = []

    class Client:
        def get_song(self, vid):
            seen.append(vid)
            return {
                "videoDetails": {
                    "videoId": vid,
                    "title": "Song",
                    "author": "X",
                    "lengthSeconds": "101",
                    "musicVideoType": "MUSIC_VIDEO_TYPE_ATV",
                }
            }

    monkeypatch.setattr(ytmusic, "client", lambda: Client())
    c = from_link(link, Track("Song", ["X"], duration=100))
    assert seen == ["dQw4w9WgXcQ"] and c.video_id == "dQw4w9WgXcQ"
    assert c.verdict == "sure" and c.official and c.diff == 1 and c.channel == "X"


@pytest.mark.parametrize(
    "link",
    [
        "",
        "ftp://youtube.com/watch?v=dQw4w9WgXcQ",
        "javascript:alert(1)",
        "https://evil.com/watch?v=dQw4w9WgXcQ",
        "https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ",
        "https://evilyoutube.com/watch?v=dQw4w9WgXcQ",
        "https://youtube.com@evil.com/watch?v=dQw4w9WgXcQ",
        "https://www.youtube.com/watch?v=curto",
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ%00",
        "https://www.youtube.com/watch",
        "https://www.youtube.com/playlist?list=PL123",
        "https://youtu.be/",
        "https://youtu.be/dQw4w9WgXc!",
        "dQw4w9WgXcQ",
    ],
)
def test_from_link_refuses_everything_else(link, monkeypatch):
    monkeypatch.setattr(ytmusic, "client", lambda: pytest.fail("não devia consultar"))
    with pytest.raises(matcher.InvalidLink):
        from_link(link, Track("S", ["X"]))


def test_from_link_without_details_is_not_found_and_network_error_is_search_error(monkeypatch):
    class Empty:
        def get_song(self, vid):
            return {"playabilityStatus": {"status": "ERROR"}}

    class Broken:
        def get_song(self, vid):
            raise RuntimeError("rede")

    t = Track("S", ["X"])
    monkeypatch.setattr(ytmusic, "client", lambda: Empty())
    with pytest.raises(matcher.NotFound):
        from_link("https://youtu.be/dQw4w9WgXcQ", t)
    monkeypatch.setattr(ytmusic, "client", lambda: Broken())
    with pytest.raises(SearchError):
        from_link("https://youtu.be/dQw4w9WgXcQ", t)


def test_candidate_has_the_documented_fields():
    c = Candidate("id", "t", "ch", 10, False, "review", None, [])
    assert (c.video_id, c.title, c.channel, c.duration, c.official, c.verdict, c.diff, c.reasons) == (
        "id",
        "t",
        "ch",
        10,
        False,
        "review",
        None,
        [],
    )


# ───────────── correções da revisão ─────────────


def only(track, result, flt="songs"):
    fake = Fake(songs=[result]) if flt == "songs" else Fake(videos=[result])
    return find(track, searches=fake)


@pytest.mark.parametrize(
    ("wanted", "got"),
    [("Song (Part 2)", "Song"), ("Intro - Chapter Two", "Intro"), ("Song [Live Mix]", "Song")],
)
def test_base_title_never_gives_sure(wanted, got):
    res = only(Track(wanted, ["X"], duration=100), r("v", got, "X", 100))
    assert res.sure is None and verdicts(res) == {"v": "review"}


@pytest.mark.parametrize(
    ("wanted", "got"),
    [
        ("Song pt2", "Song pt3"),
        ("Song Vol.3", "Song Vol.4"),
        ("Song 2", "Song 22"),
        ("A Long Name of the Song Part II", "A Long Name of the Song Part I"),
        ("夜に駆ける 2", "夜に駆ける 3"),
        ("Song 2 2", "Song 2"),
    ],
)
def test_all_number_groups_are_compared(wanted, got):
    res = only(Track(wanted, ["X"], duration=100), r("v", got, "X", 100))
    assert res.sure is None and "number" in res.options[0].reasons


def test_roman_numerals_after_part_words_count_as_numbers_and_equal_arabic():
    t = Track("A Long Name of the Song Part II", ["X"], duration=100)
    assert only(t, r("v", "A Long Name of the Song Part 2", "X", 100)).sure
    assert only(t, r("v", "A Long Name of the Song Part II", "X", 100)).sure
    t = Track("Chapter IV", ["X"], duration=100)
    assert only(t, r("v", "Chapter III", "X", 100)).sure is None


def test_digits_in_version_words_are_not_counted_twice():
    assert matcher._numbers("song 8d 432hz") == {}
    assert matcher._numbers("song pt2 vol 3 part ii") == {2: 2, 3: 1}


def test_words_are_a_multiset():
    t = Track("Girls", ["X"], duration=100)
    res = only(t, r("v", "Girls Girls Girls", "X", 100))
    assert res.sure is None and verdicts(res) == {"v": "review"}
    t = Track("Girls Girls Girls", ["X"], duration=100)
    assert only(t, r("v", "Girls", "X", 100)).sure is None


@pytest.mark.parametrize(
    ("artist", "channel"),
    [("wifiskeleton", "wifiskeleton fan"), ("Air", "Air Supply"), ("Air", "Air Fans Club")],
)
def test_channel_that_only_contains_the_artist_is_review(artist, channel):
    t = Track("Song", [artist], duration=100)
    res = only(t, r("v", "Song", channel, 100), flt="videos")
    assert res.sure is None and verdicts(res) == {"v": "review"} and "channel" in res.options[0].reasons


@pytest.mark.parametrize("channel", ["Air", "AirVEVO", "Air - Topic", "Air Official", "Air Music", "The Air"])
def test_channel_that_is_the_artist_can_be_sure_for_videos(channel):
    t = Track("Song", ["Air"], duration=100)
    assert only(t, r("v", "Song", channel, 100), flt="videos").sure


def test_official_results_need_the_listed_artist_to_be_equal():
    t = Track("Song", ["Air"], duration=100)
    assert only(t, r("v", "Song", "Air Supply", 100)).sure is None
    assert only(t, r("v", "Song", "Air Official", 100)).sure is None  # afixos só valem para vídeos
    assert only(t, r("v", "Song", "Air", 100)).sure
    both = {
        "videoId": "v",
        "title": "Song",
        "artists": [{"name": "Other"}, {"name": "Air"}],
        "duration_seconds": 100,
    }
    assert only(t, both).sure
    assert only(Track("Song", ["The Beatles"], duration=100), r("v", "Song", "Beatles", 100)).sure


@pytest.mark.parametrize(
    "title", ["Song (with slowed audio)", "Song (feat. X - live)", "Song (prod. X, sped up)"]
)
def test_version_inside_noise_groups_is_still_a_version(title):
    assert only(Track("Song", ["X"], duration=100), r("v", title, "X", 100)).options == []


def test_failed_search_without_options_is_an_error_but_with_options_is_not():
    t = Track("Song", ["X"], duration=100)
    with pytest.raises(SearchError):
        find(t, searches=Fake(videos=[], fail={"songs"}))
    with pytest.raises(SearchError):
        search("q", t, searches=Fake(songs=[], fail={"videos"}))
    assert find(t, searches=Fake(videos=[r("v", "Song", "X", 100)], fail={"songs"})).sure


DUO = Track("Evidências", ["Chitãozinho", "Xororó"], duration=281)


@pytest.mark.parametrize(
    "channel",
    ["Chitãozinho & Xororó", "Chitãozinho e Xororó", "Chitaozinho and Xororo", "Xororó x Chitãozinho"],
)
def test_duo_listed_as_two_artists_matches_the_joined_channel(channel):
    res = find(DUO, searches=Fake(songs=[r("ok", "Evidências", channel, 282)]))
    assert res.sure and res.sure.video_id == "ok"


def test_duo_joined_channel_counts_for_videos_with_affixes_too():
    hit = r("v", "Evidências", "Chitãozinho & Xororó - Topic", 282)
    assert find(DUO, searches=Fake(videos=[hit])).sure


@pytest.mark.parametrize(
    "channel", ["Chitãozinho & Maria", "Chitão & Xororó", "Chitãozinho & Xororó Cover Band"]
)
def test_duo_partial_names_are_not_sure(channel):
    res = find(DUO, searches=Fake(songs=[r("v", "Evidências", channel, 282)]))
    assert res.sure is None


def test_bilingual_title_is_sure():
    t = Track("Mephisto", ["QUEEN BEE"], duration=180)
    assert (
        find(t, searches=Fake(songs=[r("a", "メフィスト - Mephisto", "QUEEN BEE", 181)])).sure.video_id == "a"
    )
    t = Track("夜に駆ける", ["YOASOBI"], duration=261)
    assert (
        find(t, searches=Fake(songs=[r("a", "夜に駆ける - Yoru ni Kakeru", "YOASOBI", 261)])).sure.video_id
        == "a"
    )


def test_bilingual_title_skips_artist_part():
    t = Track("Mephisto", ["QUEEN BEE"], duration=180)
    fake = Fake(videos=[r("a", "QUEEN BEE - メフィスト - Mephisto", "QUEEN BEE", 180)])
    assert find(t, searches=fake).sure.video_id == "a"


def test_bilingual_title_from_other_channel_is_review():
    t = Track("Mephisto", ["QUEEN BEE"], duration=180)
    res = find(t, searches=Fake(videos=[r("a", "メフィスト - Mephisto", "Cover Person", 181)]))
    assert res.sure is None and verdicts(res) == {"a": "review"}


def test_bilingual_rule_needs_two_scripts_two_parts_and_no_foreign_version():
    t = Track("Mephisto", ["QUEEN BEE"], duration=180)
    for title in (
        "Mephisto - Something Else",  # as duas em latino
        "メフィスト - Mephisto - Off Vocal",  # três partes
        "メフィスト (歌ってみた) - Mephisto",  # marca de versão em japonês
        "メフィスト (インスト) - Mephisto",
    ):
        assert find(t, searches=Fake(songs=[r("a", title, "QUEEN BEE", 180)])).sure is None, title


def test_bilingual_title_keeps_number_check():
    t = Track("Odo 2", ["ShiroNeko"], duration=200)
    assert find(t, searches=Fake(songs=[r("a", "踊 - Odo 3", "ShiroNeko", 200)])).sure is None


class ByQuery:
    """Busca falsa por (texto, filtro); `fail` são os textos (ou pares texto e filtro) que dão erro."""

    def __init__(self, answers=None, fail=()):
        self.answers, self.fail = dict(answers or {}), set(fail)
        self.calls: list[tuple[str, str]] = []

    def __call__(self, query, flt):
        self.calls.append((query, flt))
        if query in self.fail or (query, flt) in self.fail:
            raise RuntimeError("rede caiu")
        return list(self.answers.get((query, flt), []))


GURENGE = Track("Gurenge", ["LiSA"], duration=239, isrc="JPU901900905")
JUNK = r("junk", "Ford 6610", "Jpf Music", 296)


def test_isrc_rescues_when_text_has_no_sure():
    fake = ByQuery({("JPU901900905", "songs"): [JUNK, r("g", "紅蓮華", "LiSA", 240)]})
    res = find(GURENGE, searches=fake)
    assert res.sure.video_id == "g"
    assert fake.calls[-1] == ("JPU901900905", "songs")
    assert sum(1 for q, _ in fake.calls if q == "JPU901900905") == 1


def test_isrc_is_not_searched_when_text_is_sure():
    fake = ByQuery({("LiSA Gurenge", "songs"): [r("t", "Gurenge", "LiSA", 239)]})
    assert find(GURENGE, searches=fake).sure.video_id == "t"
    assert all(q != "JPU901900905" for q, _ in fake.calls)


def test_isrc_result_still_needs_artist_and_duration():
    fake = ByQuery(
        {("JPU901900905", "songs"): [r("a", "紅蓮華", "Other", 240), r("b", "紅蓮華", "LiSA", 250)]}
    )
    assert find(GURENGE, searches=fake).sure is None


def test_isrc_extra_version_or_other_number_is_not_sure():
    fake = ByQuery({("JPU901900905", "songs"): [r("a", "紅蓮華 (Live)", "LiSA", 240)]})
    assert find(GURENGE, searches=fake).sure is None
    t = Track("Song 2", ["A"], duration=200, isrc="QZDA82165855")
    fake = ByQuery({("QZDA82165855", "songs"): [r("a", "歌 3", "A", 200)]})
    assert find(t, searches=fake).sure is None


def test_isrc_missing_version_word_is_fine():
    t = Track("Hollow Purple Theme (Cover)", ["Samuel Kim"], duration=200, isrc="QZDA82165855")
    fake = ByQuery({("QZDA82165855", "songs"): [r("s", "Hollow Purple Theme", "Samuel Kim", 200)]})
    assert find(t, searches=fake).sure.video_id == "s"


def test_isrc_is_normalized_and_invalid_is_not_searched():
    t = Track("Gurenge", ["LiSA"], duration=239, isrc=" jp-u90-19-00905 ")
    fake = ByQuery()
    find(t, searches=fake)
    assert ("JPU901900905", "songs") in fake.calls
    for bad in ("not-an-isrc", "", "JPU9019009"):
        fake = ByQuery()
        find(Track("Gurenge", ["LiSA"], duration=239, isrc=bad), searches=fake)
        assert all(q.startswith("LiSA") for q, _ in fake.calls), bad


def test_isrc_search_error_is_ignored():
    fake = ByQuery(
        {("LiSA Gurenge", "songs"): [r("x", "Gurenge from Demon Slayer", "LiSA", 239)]}, fail={"JPU901900905"}
    )
    res = find(GURENGE, searches=fake)
    assert res.sure is None and verdicts(res) == {"x": "review"}  # sem SearchError; a opção do texto continua


def test_all_text_failing_raises_without_isrc():
    fake = ByQuery(fail={"LiSA Gurenge"})
    with pytest.raises(SearchError):
        find(GURENGE, searches=fake)
    assert all(q != "JPU901900905" for q, _ in fake.calls)


def test_isrc_sure_is_kept_even_if_a_text_search_failed():
    fake = ByQuery(
        {("JPU901900905", "songs"): [r("g", "紅蓮華", "LiSA", 240)]}, fail={("LiSA Gurenge", "videos")}
    )
    assert find(GURENGE, searches=fake).sure.video_id == "g"


def test_bilingual_rule_ignores_annotated_other_part():
    t = Track("Mephisto", ["QUEEN BEE"], duration=180)
    for title in (
        "メフィスト (Off Vocal) - Mephisto",
        "メフィスト (Inst.) - Mephisto",
        "メフィスト2 - Mephisto",
        "メフィスト (TVサイズ) - Mephisto",
        "Mephisto - メフィスト (ゲームサイズ)",
    ):
        assert find(t, searches=Fake(songs=[r("a", title, "QUEEN BEE", 180)])).sure is None, title
    t = Track("夜に駆ける", ["YOASOBI"], duration=261)
    fake = Fake(songs=[r("a", "夜に駆ける - Yoru ni Kakeru (Off Vocal)", "YOASOBI", 261)])
    assert find(t, searches=fake).sure is None


def test_bilingual_title_allows_same_annotation_on_both_sides():
    t = Track("Tetoris (Sped Up Version)", ["ShiroNeko"], duration=150)
    fake = Fake(songs=[r("a", "テトリス (Sped Up Version) - Tetoris (Sped Up Version)", "ShiroNeko", 150)])
    assert find(t, searches=fake).sure.video_id == "a"


def test_isrc_does_not_lift_unrelated_title_in_same_script():
    t = Track("Mephisto", ["Ado"], duration=200, isrc="JPU902301574")
    fake = ByQuery({("JPU902301574", "songs"): [r("x", "Totally Different Song", "Ado", 201)]})
    assert find(t, searches=fake).sure is None


def test_isrc_two_results_that_would_be_lifted_are_not_sure():
    fake = ByQuery({("JPU901900905", "songs"): [r("a", "紅蓮華", "LiSA", 240), r("b", "炎", "LiSA", 239)]})
    assert find(GURENGE, searches=fake).sure is None


def test_isrc_does_not_lift_symbol_only_title():
    t = Track("♡", ["Ado"], duration=200, isrc="JPU902301574")
    fake = ByQuery({("JPU902301574", "songs"): [r("x", "愛", "Ado", 200)]})
    assert find(t, searches=fake).sure is None
