"""Compara os resultados do YouTube Music e do SoundCloud com a faixa pedida.

Cada resultado vira um `Candidate` com um veredito: `sure` (pode baixar sem perguntar), `review` (a
pessoa confere) ou `rejected` (outra música). Na dúvida, o TrackPort não escolhe sozinho: o que não é
`sure` espera a escolha da pessoa.

O YouTube Music vem primeiro. O SoundCloud só é procurado quando ele não traz nenhuma opção certa, e os
resultados de lá são julgados com as mesmas regras (o canal é quem publicou a faixa no SoundCloud). A
prévia de 30 s das faixas Go+ é sempre recusada.
"""

from __future__ import annotations

import re
import unicodedata
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from difflib import SequenceMatcher
from urllib.parse import parse_qs, urlsplit

from trackport import origin, soundcloud, ytmusic
from trackport.models import Track

SURE, REVIEW, REJECTED = "sure", "review", "rejected"
MAX_OPTIONS = 10
SOUNDCLOUD_ROOM = 3  # lugares das opções guardados para o SoundCloud, se ele achou alguma

SURE_WORDS = 0.8  # parte das palavras (nos dois sentidos) para ser `sure`
REVIEW_WORDS = 0.6  # parte das palavras pedidas para ser `review`
SURE_SECONDS = 3  # diferença de duração aceita no `sure` (e no `review` sem o artista)
REVIEW_SECONDS = 10

# Versões que não são a gravação original: palavras inteiras, já normalizadas (ver `norm`)
VERSIONS = (
    "live",
    "ao vivo",
    "cover",
    "karaoke",
    "remix",
    "8d",
    "slowed",
    "sped up",
    "nightcore",
    "reverb",
    "432hz",
    "extended",
    "instrumental",
    "acoustic",
    "acustico",
    "demo",
    "fixed",
)

# Ruído de título: carinhas e o que vem entre parênteses/colchetes só para enfeitar
_EMOTICON = re.compile(r"[<˂]\s*/?\s*3+(?!\d)|(?<!\w)[:;=][-']?[()DPp/|\\](?!\w)")
_BRACKET = re.compile(r"[(\[][^()\[\]]*[)\]]")
_TRAILING_NOISE = re.compile(
    r"\s[-–—|]\s*(official\s+)?(music\s+)?(video|audio|lyrics?|lyric\s+video|visuali[sz]er)\s*$", re.I
)
_NOISE_WORDS = frozenset(
    {"official", "oficial", "video", "videoclip", "videoclipe", "clip", "music", "lyrics", "lyric"}
    | {"letra", "audio", "visualizer", "visualiser", "hd", "hq", "4k", "mv", "full"}
)
_LEAD_WORDS = frozenset(["feat", "ft", "featuring", "with", "prod", "produced"])
# escritas sem espaço entre as palavras: japonês, chinês e tailandês
_UNSPACED = re.compile("[\u0e00-\u0e7f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]")
_VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
_YOUTUBE_HOSTS = frozenset(
    {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"}
)
_OFFICIAL_AUDIO = "MUSIC_VIDEO_TYPE_ATV"  # faixa de áudio oficial no YouTube Music
_DASH_SPLIT = re.compile(r"\s[-–—]\s")
_ISRC = re.compile(r"[A-Z]{2}[A-Z0-9]{3}\d{7}")  # país, registrante, ano e número da gravação
# marcas de versão em outras escritas: com uma delas no título, a regra dos dois idiomas não vale
_FOREIGN_VERSIONS = (
    "インスト",
    "カラオケ",
    "オフボーカル",
    "歌ってみた",
    "弾いてみた",
    "カバー",
    "ライブ",
    "リミックス",
    "サイズ",  # TVサイズ, ゲームサイズ: outra duração ou outro corte
    "アカペラ",
    "ボーカル抜き",
    "オルゴール",
    "ピアノ",
    "弾き語り",
    "アコースティック",
    "伴奏",
    "翻唱",
    "라이브",
    "커버",
    "리믹스",
    "반주",
)


class SearchError(Exception):
    """Nenhuma busca respondeu (rede, serviço): não é o mesmo que "não encontrada". `service` diz qual."""

    def __init__(self, message: str, service: str = origin.YOUTUBE_MUSIC) -> None:
        super().__init__(message)
        self.service = service


class InvalidLink(ValueError):
    """O link colado não é de um vídeo do YouTube nem de uma faixa do SoundCloud que o TrackPort aceita."""


class NotFound(LookupError):
    """O vídeo ou a faixa do link não existe ou não pôde ser lido."""


@dataclass
class Candidate:
    # o id do áudio no serviço: o vídeo do YouTube ou `artista/faixa` do SoundCloud
    video_id: str
    title: str
    channel: str
    duration: int  # segundos; 0 se desconhecida
    official: bool  # veio de "songs" (áudio oficial)
    verdict: str  # sure | review | rejected
    diff: int | None  # duração do resultado menos a da faixa; None se alguma é desconhecida
    # title, artist, channel, duration, version, number, preview
    reasons: list[str] = field(default_factory=list)
    service: str = origin.YOUTUBE_MUSIC  # de onde vem o áudio: youtube_music ou soundcloud


@dataclass
class Result:
    sure: Candidate | None = None
    options: list[Candidate] = field(default_factory=list)


Searches = Callable[[str, str], list[dict]]
# busca do SoundCloud: texto -> faixas como `soundcloud.search` devolve
SoundSearches = Callable[[str], list[dict]]


def norm(s: str) -> str:
    """Minúsculas, sem acento e com pontuação virando espaço: 'Teku-Ising' == 'teku ising'."""
    s = unicodedata.normalize("NFKD", s.lower())
    s = "".join(c for c in s if not unicodedata.combining(c))
    return " ".join(re.sub(r"[\W_]+", " ", s).split())


def has_words(text: str, words: str) -> bool:
    """`words` aparece em `text` como palavras inteiras (ambos já normalizados)."""
    return bool(words) and f" {words} " in f" {text} "


def strip_symbols(text: str) -> str:
    """Tira as carinhas (`</3`, `<3`, `:(`...) e deixa o resto como está."""
    return " ".join(_EMOTICON.sub(" ", text).split())


def _drop_noise_group(m: re.Match) -> str:
    words = norm(m.group(0)).split()
    noisy = bool(words) and (words[0] in _LEAD_WORDS or all(w in _NOISE_WORDS for w in words))
    return " " if noisy else m.group(0)


def clean_title(text: str) -> str:
    """Título normalizado sem carinhas e sem o ruído entre parênteses ou colchetes ("feat.", "official
    video", "lyrics"...). "Remaster", "live" e outras versões ficam: dizem qual gravação é. Números de
    verdade ("3", "Part 3", "1979") nunca são apagados: só o que parece carinha."""
    text = _TRAILING_NOISE.sub("", _BRACKET.sub(_drop_noise_group, strip_symbols(text)))
    return norm(text)


def _base_title(text: str) -> str:
    """O título sem a parte depois de " (", " [" ou " - " (subtítulo, versão, tema)."""
    return re.split(r"\s[(\[]|\s[-–—]\s", text, maxsplit=1)[0]


def _without_artists(got: str, artists: list[str], wanted: str) -> str:
    """O título do resultado sem o nome do artista ("Artista - Música"), a não ser que o nome faça
    parte do título pedido. Se não sobrar nada, fica como estava."""
    out = f" {got} "
    for name in artists:
        if name and not has_words(wanted, name):
            out = out.replace(f" {name} ", " ")
    out = " ".join(out.split())
    return out or got


def _has_foreign_letters(text: str) -> bool:
    """Tem alguma letra fora do alfabeto latino (japonês, coreano, chinês, cirílico...)."""
    return any(c.isalpha() and not unicodedata.name(c, "").startswith("LATIN") for c in text)


def _has_latin_letters(text: str) -> bool:
    return any(c.isalpha() and unicodedata.name(c, "").startswith("LATIN") for c in text)


def _bilingual_parts(title: str, wanted_artists: list[str], want_full: str) -> list[tuple[str, str]]:
    """As duas partes de um título escrito em dois idiomas ("メフィスト - Mephisto"), para comparar cada
    uma com o título pedido: (a parte já limpa, a outra parte como veio). Só vale com exatamente duas
    partes separadas por traço (a que é só o nome do artista não conta), uma em outra escrita e a outra
    só com letras latinas, e sem marca de versão em outra escrita. Fora disso, lista vazia."""
    if any(mark in title for mark in _FOREIGN_VERSIONS):
        return []
    raw = [p for p in _DASH_SPLIT.split(title) if norm(p) and norm(p) not in wanted_artists]
    if len(raw) != 2 or _has_foreign_letters(raw[0]) == _has_foreign_letters(raw[1]):
        return []
    return [
        (_without_artists(clean_title(p), wanted_artists, want_full), raw[1 - i]) for i, p in enumerate(raw)
    ]


def _adds_marks(other: str, part: str) -> bool:
    """A outra parte traz o que a parte comparada não tem: um número ("メフィスト2") ou uma palavra
    latina entre parênteses ("メフィスト (Off Vocal)"). Aí ela pode ser outra versão, e a regra dos dois
    idiomas não vale. Ruído ("official video", "feat.") não conta, e a mesma anotação dos dois lados
    ("(Sped Up Version)") também não."""
    if _numbers(norm(other)) - _numbers(part):
        return True
    have = set(part.split())
    groups = _BRACKET.findall(_BRACKET.sub(_drop_noise_group, strip_symbols(other)))
    return any(_has_latin_letters(w) and w not in have for g in groups for w in norm(g).split())


_VERSION_TOKENS = frozenset(v for v in VERSIONS if " " not in v and any(c.isdigit() for c in v))
_PART_WORDS = frozenset(["part", "pt", "parte", "vol", "volume", "chapter", "capitulo", "act", "ato"])
_AFFIXES = frozenset(["official", "oficial", "vevo", "topic", "channel", "canal", "music"])
# palavras que só ligam os nomes de uma dupla ("Chitãozinho & Xororó": o "&" já virou espaço em `norm`)
_JOINERS = frozenset(["e", "and", "x", "y"])
_ROMAN_VALUES = {"i": 1, "v": 5, "x": 10, "l": 50, "c": 100}
_ROMAN_STEPS = (
    (100, "c"),
    (90, "xc"),
    (50, "l"),
    (40, "xl"),
    (10, "x"),
    (9, "ix"),
    (5, "v"),
    (4, "iv"),
    (1, "i"),
)


def _to_roman(n: int) -> str:
    out = ""
    for value, sym in _ROMAN_STEPS:
        while n >= value:
            out, n = out + sym, n - value
    return out


def _roman_value(token: str) -> int | None:
    """O valor de um numeral romano bem formado (i, ii, iv, xii...), ou None se a palavra não é um."""
    if not token or any(c not in _ROMAN_VALUES for c in token):
        return None
    total = 0
    for i, c in enumerate(token):
        v = _ROMAN_VALUES[c]
        total += -v if i + 1 < len(token) and _ROMAN_VALUES[token[i + 1]] > v else v
    return total if 0 < total < 400 and _to_roman(total) == token else None


def _split(text: str) -> tuple[list[str], Counter]:
    """(palavras sem os números, números) de um texto já normalizado. Números: os soltos, os colados a
    letras ("pt2", "vol3") e os romanos depois de part/vol/chapter...; os dígitos de "8d" e "432hz" são
    da versão e não contam."""
    words: list[str] = []
    numbers: Counter = Counter()
    previous = ""
    for token in text.split():
        if token in _VERSION_TOKENS:
            words.append(token)
        elif previous in _PART_WORDS and _roman_value(token):
            numbers[_roman_value(token)] += 1
        elif any(c.isdigit() for c in token):
            for digits in re.findall(r"\d+", token):
                numbers[int(digits)] += 1
            rest = re.sub(r"\d+", "", token)
            if rest:
                words.append(rest)
        else:
            words.append(token)
        previous = token
    return words, numbers


def _numbers(text: str) -> Counter:
    return _split(text)[1]


def _compare(want: str, got: str) -> tuple[float, float, bool]:
    """(parte das palavras pedidas que estão no resultado, parte das do resultado que foram pedidas,
    números iguais). Textos já limpos. Palavras e números contam como multiconjuntos. Escritas sem
    espaço comparam o trecho em comum."""
    (ww, wn), (gw, gn) = _split(want), _split(got)
    if _UNSPACED.search(want) or _UNSPACED.search(got):
        a, b = want.replace(" ", ""), got.replace(" ", "")
        if not a or not b:
            return 0.0, 0.0, True
        size = SequenceMatcher(None, a, b, autojunk=False).find_longest_match(0, len(a), 0, len(b)).size
        return size / len(a), size / len(b), wn == gn
    if not ww:  # título só de números ("1979"): os números são o título
        ww, gw, wn, gn = want.split(), got.split(), Counter(), Counter()
    if not ww:
        return 0.0, 0.0, True
    common = sum((Counter(ww) & Counter(gw)).values())
    return common / len(ww), common / len(gw) if gw else 1.0, wn == gn


def _strip_the(name: str) -> str:
    return name.removeprefix("the ")


def _without_affixes(name: str) -> str:
    """O nome de um canal sem official, oficial, vevo (inclusive colado: "ArtistVEVO"), topic, channel,
    canal e music; nada mais é tirado. Se não sobrar nada, o nome como estava."""
    kept = []
    for token in name.split():
        if token in _AFFIXES:
            continue
        if token.endswith("vevo") and len(token) > 4:
            token = token[:-4]
        kept.append(token)
    return " ".join(kept) or name


def _artist_check(track: Track, official: bool) -> Callable[[str], bool]:
    """Diz se o nome de um canal É o artista da faixa (e não só contém o nome). Resultado oficial: igual;
    vídeo: igual sem os afixos de canal (vevo, topic, official...). Vale também a dupla com os nomes
    juntos ("A & B", "A e B"): nem um nome a menos nem um a mais."""
    wanted = [n for n in (norm(a) for a in track.artists) if n]
    wanted_set = {_strip_the(a) for a in wanted}
    duo = frozenset(t for a in wanted for t in a.split() if t not in _JOINERS)

    def is_duo(n: str) -> bool:
        return len(wanted) > 1 and frozenset(t for t in n.split() if t not in _JOINERS) == duo

    def is_artist(name: str) -> bool:
        n = _strip_the(norm(name))
        if n in wanted_set or is_duo(n):
            return True
        return not official and (_strip_the(_without_affixes(n)) in wanted_set or is_duo(_without_affixes(n)))

    return is_artist


def channel_is_artist(track: Track, channel: str, official: bool = False) -> bool:
    """O canal do áudio é o do artista da faixa (mesma regra da comparação dos resultados)."""
    return _artist_check(track, official)(channel)


def _judge(
    track: Track, result: dict, official: bool, service: str = origin.YOUTUBE_MUSIC, by_isrc: bool = False
) -> Candidate:
    """O veredito de um resultado. `by_isrc`: o resultado veio da busca pelo ISRC da faixa, então o
    áudio oficial no canal do artista, com a duração até 3 s, sem versão a mais e com os mesmos números,
    é a mesma gravação mesmo com outro título (outra escrita, outro nome)."""
    title = result.get("title") or ""
    artists = [a.get("name", "") for a in result.get("artists") or []]
    channel = ", ".join(a for a in artists if a)
    secs = int(result.get("duration_seconds") or 0)
    diff = secs - track.duration if secs and track.duration else None

    wanted_artists = [n for n in (norm(a) for a in track.artists) if n]
    is_artist = _artist_check(track, official)

    chan = norm(channel)
    in_channel = any(is_artist(a) for a in artists)
    in_title = any(has_words(norm(title), a) for a in wanted_artists)
    any_artist = in_channel or in_title or any(has_words(chan, a) for a in wanted_artists)

    want_full, want_raw = clean_title(track.title), norm(track.title)
    got = _without_artists(clean_title(title), wanted_artists, want_full)
    got_raw = _without_artists(norm(title), wanted_artists, want_raw)  # versões: antes de tirar o ruído
    extra = [v for v in VERSIONS if has_words(got_raw, v) and not has_words(want_raw, v)]
    missing = [v for v in VERSIONS if has_words(want_raw, v) and not has_words(got_raw, v)]

    degraded = not want_full  # título só de símbolos: compara o texto cru e nunca dá `sure`
    if degraded:
        raw, other = "".join(track.title.split()).casefold(), "".join(title.split()).casefold()
        found = bool(raw) and raw in other
        sim_want, sim_res, same_numbers = (1.0, len(raw) / len(other), True) if found else (0.0, 0.0, True)
        reach = sim_want
    else:
        sim_want, sim_res, same_numbers = _compare(want_full, got)
        for part, other in _bilingual_parts(title, wanted_artists, want_full):
            part_want, part_res, part_numbers = _compare(want_full, part)
            if (
                part_want >= SURE_WORDS
                and part_res >= SURE_WORDS
                and part_numbers
                and not _adds_marks(other, part)
            ):
                sim_want, sim_res, same_numbers = part_want, part_res, part_numbers
                break
        reach = sim_want
        base = clean_title(_base_title(track.title))
        if base and base != want_full:  # o título-base só leva até "conferir", nunca a `sure`
            reach = max(reach, _compare(base, got)[0])

    reasons: list[str] = []
    if degraded or sim_want < SURE_WORDS or sim_res < SURE_WORDS:
        reasons.append("title")
    if not same_numbers:
        reasons.append("number")
    if extra or missing:
        reasons.append("version")
    if not any_artist:
        reasons.append("artist")
    elif not in_channel:
        reasons.append("channel")
    if diff is None or abs(diff) > SURE_SECONDS:
        reasons.append("duration")

    verdict = REJECTED
    if not extra and reach >= REVIEW_WORDS:
        if diff is not None:
            near = abs(diff) <= (REVIEW_SECONDS if any_artist else SURE_SECONDS)
        else:  # sem a duração de um dos lados, só com o título quase todo e o artista
            near = any_artist and reach >= SURE_WORDS
        if near:
            verdict = REVIEW if reasons else SURE
    # pelo ISRC, um título diferente só passa se a diferença se explica: o mesmo título com outro
    # acréscimo (até "conferir") ou outra escrita ("紅蓮華" e "Gurenge"). Título só de símbolos, nunca.
    explained = reach >= REVIEW_WORDS or _has_foreign_letters(title) != _has_foreign_letters(track.title)
    same_recording = official and in_channel and not extra and same_numbers and explained and not degraded
    if by_isrc and verdict != SURE and same_recording and diff is not None and abs(diff) <= SURE_SECONDS:
        verdict, reasons = SURE, []
    vid = result.get("videoId") or ""
    return Candidate(vid, title, channel, secs, official, verdict, diff, reasons, service)


def looks_like_preview(seconds: float, track: Track) -> bool:
    """Uma faixa do SoundCloud com a duração da prévia (30 s) quando a música pedida é outra coisa: é o
    trecho de uma faixa Go+, como a busca do yt-dlp informa. Se a música pedida também tem uns 30 s, não."""
    if abs(seconds - soundcloud.PREVIEW_SECONDS) > 1:
        return False
    return not (track.duration and abs(track.duration - seconds) <= REVIEW_SECONDS)


def judge_soundcloud(track: Track, entry: dict) -> Candidate:
    """Julga uma faixa do SoundCloud com as regras de sempre. O canal é quem publicou: "publicado pelo
    artista" vale quando é o próprio artista. A prévia de 30 s é sempre recusada."""
    item = {
        "videoId": entry.get("id") or "",
        "title": entry.get("title") or "",
        "artists": [{"name": entry.get("uploader") or ""}],
        "duration_seconds": int(entry.get("duration") or 0),
    }
    cand = _judge(track, item, official=False, service=origin.SOUNDCLOUD)
    if entry.get("preview") or looks_like_preview(float(entry.get("duration") or 0), track):
        cand.verdict = REJECTED
        cand.reasons = [*cand.reasons, "preview"]
    return cand


_ORDER = {SURE: 0, REVIEW: 1, REJECTED: 2}


def _rank(c: Candidate) -> tuple[int, bool, int]:
    """Certa antes de conferir, oficial antes de vídeo, menor diferença de duração primeiro."""
    return _ORDER[c.verdict], not c.official, abs(c.diff) if c.diff is not None else 10**6


def _search(query: str, flt: str) -> list[dict]:
    return ytmusic.client().search(query, filter=flt, limit=10)


def _sc_search(query: str) -> list[dict]:
    return soundcloud.search(query)


def _queries(track: Track) -> list[str]:
    artist = track.artists[0] if track.artists else ""
    first = f"{artist} {track.title}".strip()
    second = f"{artist} {strip_symbols(track.title)}".strip()
    return [first] if second == first else [first, second]


def _sc_queries(track: Track) -> list[str]:
    """As buscas do SoundCloud: as mesmas do YouTube Music e, por último, o título sem o subtítulo
    ("TEKU-ISING (Shirako Takamoto Theme) [Hot Wheels Acceleracers]" vira "TEKU-ISING"). A busca do
    SoundCloud quer todas as palavras: com o tema e o jogo no meio, ela não acha a faixa."""
    out = _queries(track)
    artist = track.artists[0] if track.artists else ""
    short = f"{artist} {strip_symbols(_base_title(track.title))}".strip()
    return out if short in out or short == artist else [*out, short]


def _sc_manual_queries(query: str) -> list[str]:
    """A busca à mão no SoundCloud: o texto da pessoa e, se ele tem partes entre parênteses ou colchetes,
    o mesmo texto sem elas. A janela começa com "artista título", e com o título do Spotify inteiro a busca
    do SoundCloud não acha nada. O " - " não corta o texto: ele pode ser "Artista - Música"."""
    short = " ".join(_BRACKET.sub(" ", query).split())
    return [query] if not short or short == " ".join(query.split()) else [query, short]


def _merge(youtube: list[Candidate], sound: list[Candidate]) -> list[Candidate]:
    """Até MAX_OPTIONS opções dos dois serviços, na ordem de `_rank`. Se o SoundCloud achou alguma, as
    melhores dele (até SOUNDCLOUD_ROOM) sempre entram: as opções do YouTube Music não as tiram da lista."""
    youtube, sound = sorted(youtube, key=_rank), sorted(sound, key=_rank)
    kept = sound[:SOUNDCLOUD_ROOM]
    picked = youtube[: MAX_OPTIONS - len(kept)] + kept
    rest = sorted([c for c in youtube + sound if c not in picked], key=_rank)
    picked += rest[: MAX_OPTIONS - len(picked)]
    return sorted(picked, key=_rank)


def _isrc_query(isrc: str) -> str:
    """O ISRC pronto para a busca (maiúsculas, sem espaços nem hífens), ou "" se não tem o formato de um."""
    code = (isrc or "").strip().upper().replace("-", "").replace(" ", "")
    return code if _ISRC.fullmatch(code) else ""


def _add_isrc_options(track: Track, run: Searches, found: dict[str, Candidate]) -> None:
    """A reserva pelo ISRC: uma busca só, nas músicas oficiais, quando as buscas por texto não deram uma
    certa. A busca devolve a gravação misturada com resultados sem relação, então cada um passa pelo
    julgamento de sempre, e só um resultado pode virar certo por causa do ISRC (`by_isrc`): com dois ou
    mais, ou com algum já certo pelas regras normais, nenhum sobe. Uma busca com erro é ignorada: as
    opções e os erros do texto valem como antes."""
    query = _isrc_query(track.isrc)
    if not query:
        return
    try:
        results = run(query, "songs")
    except Exception:  # noqa: BLE001 — é só uma reserva
        return
    judged = [
        (
            item["videoId"],
            _judge(track, item, official=True),
            _judge(track, item, official=True, by_isrc=True),
        )
        for item in results
        if item.get("videoId")
    ]
    lifted = [isrc for _, plain, isrc in judged if isrc.verdict == SURE and plain.verdict != SURE]
    lift = len(lifted) == 1 and not any(plain.verdict == SURE for _, plain, _ in judged)
    for vid, plain, isrc in judged:
        cand = isrc if lift and isrc is lifted[0] else plain
        if cand.verdict != REJECTED and (vid not in found or _rank(cand) < _rank(found[vid])):
            found[vid] = cand


def _find_soundcloud(track: Track, run: SoundSearches) -> tuple[dict[str, Candidate], int]:
    """As opções do SoundCloud (sem as recusadas) e quantas buscas falharam. Para na primeira certa."""
    found: dict[str, Candidate] = {}
    failed = 0
    for query in _sc_queries(track):
        try:
            results = run(query)
        except Exception:  # noqa: BLE001 — uma busca com erro não derruba as outras
            failed += 1
            continue
        for entry in results:
            path = entry.get("id") if isinstance(entry, dict) else None
            if soundcloud.valid_path(path) and path not in found:
                cand = judge_soundcloud(track, entry)
                if cand.verdict != REJECTED:
                    found[path] = cand
        if any(c.verdict == SURE for c in found.values()):
            break
    return found, failed


def find(
    track: Track, *, searches: Searches | None = None, sound_searches: SoundSearches | None = None
) -> Result:
    """Procura a faixa no YouTube Music e, se lá não há uma certa, no SoundCloud. `sure` é o resultado que
    pode ser baixado sem perguntar; `options` são até 10 (certos e a conferir, dos dois serviços) para a
    pessoa escolher. Só levanta SearchError se alguma busca falhou e nada foi achado."""
    direct = track.audio_id or track.video_id
    if direct:  # a origem já é o YouTube, ou a pessoa escolheu o áudio: sem comparar
        service = origin.audio_service(direct) or origin.YOUTUBE_MUSIC
        picked = Candidate(direct, track.title, "", track.duration, False, SURE, None, [], service)
        return Result(picked, [picked])
    run = searches or _search
    steps = [(q, flt) for q in _queries(track) for flt in ("songs", "videos")]
    found: dict[str, Candidate] = {}
    failed = 0
    for query, flt in steps:
        try:
            results = run(query, flt)
        except Exception:  # noqa: BLE001 — uma busca com erro não derruba as outras
            failed += 1
            continue
        for item in results:
            vid = item.get("videoId")
            if vid and vid not in found:
                cand = _judge(track, item, official=flt == "songs")
                if cand.verdict != REJECTED:
                    found[vid] = cand
        if any(c.verdict == SURE for c in found.values()):
            break
    if failed < len(steps) and not any(c.verdict == SURE for c in found.values()):
        _add_isrc_options(track, run, found)
    if any(c.verdict == SURE for c in found.values()):
        options = sorted(found.values(), key=_rank)[:MAX_OPTIONS]
        return Result(options[0], options)
    if failed == len(steps):  # o YouTube Music vem primeiro: sem resposta dele, nada é decidido
        raise SearchError("a busca no YouTube Music não respondeu")
    sound, sound_failed = _find_soundcloud(track, sound_searches or _sc_search)
    options = _merge(list(found.values()), list(sound.values()))
    if (failed or sound_failed) and not options:  # uma busca que falhou pode esconder o resultado certo
        if failed:
            raise SearchError("a busca no YouTube Music não respondeu")
        raise SearchError("a busca no SoundCloud não respondeu", origin.SOUNDCLOUD)
    # com uma busca do YouTube Music sem resposta, a certa do SoundCloud não baixa sozinha: o áudio oficial
    # pode estar justamente na busca que falhou. Ela fica entre as opções e a pessoa decide.
    sure = options[0] if options and options[0].verdict == SURE and not failed else None
    return Result(sure, options)


def search(
    query: str, track: Track, *, searches: Searches | None = None, sound_searches: SoundSearches | None = None
) -> list[Candidate]:
    """Busca manual no YouTube Music e no SoundCloud: até 10 resultados, inclusive os recusados (com os
    motivos), para a pessoa decidir."""
    run = searches or _search
    found: dict[str, Candidate] = {}
    failed = 0
    for flt in ("songs", "videos"):
        try:
            results = run(query, flt)
        except Exception:  # noqa: BLE001
            failed += 1
            continue
        for item in results:
            vid = item.get("videoId")
            if vid and vid not in found:
                found[vid] = _judge(track, item, official=flt == "songs")
    sound: dict[str, Candidate] = {}
    sound_queries = _sc_manual_queries(query)
    sound_failures = 0
    for text in sound_queries:
        try:
            results = (sound_searches or _sc_search)(text)
        except Exception:  # noqa: BLE001 — uma busca com erro não derruba a outra
            sound_failures += 1
            continue
        for entry in results:
            path = entry.get("id") if isinstance(entry, dict) else None
            if soundcloud.valid_path(path) and path not in sound:
                sound[path] = judge_soundcloud(track, entry)
    sound_failed = sound_failures == len(sound_queries)
    options = _merge(list(found.values()), list(sound.values()))
    if not options and failed:
        raise SearchError("a busca no YouTube Music não respondeu")
    if not options and sound_failed:
        raise SearchError("a busca no SoundCloud não respondeu", origin.SOUNDCLOUD)
    return options


def video_id_from_link(link: str) -> str:
    """O id do vídeo de um link do YouTube (watch, shorts, youtu.be). Só olha o texto do link."""
    try:
        parts = urlsplit(link.strip())
        host, port = (parts.hostname or "").lower(), parts.port
    except ValueError:
        raise InvalidLink("link inválido") from None
    if parts.scheme not in ("http", "https") or parts.username or parts.password or port is not None:
        raise InvalidLink("link inválido")
    if host not in _YOUTUBE_HOSTS:
        raise InvalidLink("só links do YouTube")
    if host == "youtu.be":
        vid = parts.path.lstrip("/").split("/")[0]
    elif parts.path == "/watch":
        vid = (parse_qs(parts.query).get("v") or [""])[0]
    elif parts.path.startswith("/shorts/"):
        vid = parts.path.split("/")[2] if parts.path.count("/") >= 2 else ""
    else:
        raise InvalidLink("link de vídeo inválido")
    if not _VIDEO_ID.fullmatch(vid):
        raise InvalidLink("link de vídeo inválido")
    return vid


def audio_from_link(link: str) -> tuple[str, str]:
    """(serviço, id do áudio) de um link colado: um vídeo do YouTube ou uma faixa do SoundCloud. Só olha o
    texto do link. InvalidLink para o resto."""
    try:
        host = (urlsplit(link.strip()).hostname or "").lower()
    except ValueError:
        raise InvalidLink("link inválido") from None
    if soundcloud.is_host(host):
        try:
            return origin.SOUNDCLOUD, soundcloud.path_from_link(link)
        except soundcloud.BadLink as e:
            raise InvalidLink(str(e)) from None
    return origin.YOUTUBE_MUSIC, video_id_from_link(link)


def from_link(link: str, track: Track) -> Candidate:
    """Compara com a faixa o vídeo ou a faixa de um link colado. Nunca acessa o endereço colado: monta a
    consulta só com o id (ou o caminho `artista/faixa`) conferido."""
    service, audio_id = audio_from_link(link)
    if service == origin.SOUNDCLOUD:
        return _from_soundcloud(audio_id, track)
    vid = audio_id
    try:
        details = (ytmusic.client().get_song(vid) or {}).get("videoDetails")
    except Exception:  # noqa: BLE001
        raise SearchError("o YouTube Music não respondeu") from None
    if not isinstance(details, dict) or not details.get("title"):
        raise NotFound("vídeo não encontrado")
    try:
        secs = int(details.get("lengthSeconds") or 0)
    except (TypeError, ValueError):
        secs = 0
    item = {
        "videoId": vid,
        "title": details["title"],
        "artists": [{"name": str(details.get("author") or "")}],
        "duration_seconds": secs,
    }
    return _judge(track, item, official=details.get("musicVideoType") == _OFFICIAL_AUDIO)


def _from_soundcloud(path: str, track: Track) -> Candidate:
    try:
        entry = soundcloud.track(path)
    except soundcloud.Unavailable:
        raise NotFound("faixa não encontrada") from None
    except Exception:  # noqa: BLE001
        raise SearchError("o SoundCloud não respondeu", origin.SOUNDCLOUD) from None
    return judge_soundcloud(track, entry)
