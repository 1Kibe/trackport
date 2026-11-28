import json, sys, subprocess, tempfile
from pathlib import Path
from unittest import mock
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import playlist_dl as p

# 1) Spotify embed
nd = {"props":{"pageProps":{"state":{"data":{"entity":{"type":"playlist","name":"Minha Lista",
  "coverArt":{"sources":[{"url":"https://i/64","width":64},{"url":"https://i/640","width":640}]},
  "trackList":[{"uri":"spotify:track:AAA","title":"Evidências","subtitle":"Chitãozinho & Xororó","duration":281000},
               {"uri":"spotify:track:BBB","title":"Song B","subtitle":"Ana, Bia","duration":200500}]}}}}}}
html = f'<html><script id="__NEXT_DATA__" type="application/json">{json.dumps(nd)}</script></html>'
c = p.parse_spotify_embed(html)
assert c.name=="Minha Lista" and len(c.tracks)==2
assert c.tracks[0].duration==281 and c.tracks[1].artists==["Ana","Bia"]
# playlist: a capa da entity é o mosaico da playlist, não vai pras faixas; fica o id pra buscar a capa certa
assert c.tracks[0].cover_url=="" and c.tracks[0].spotify_id=="AAA"
nd["props"]["pageProps"]["state"]["data"]["entity"]["type"] = "album"
html_alb = f'<html><script id="__NEXT_DATA__" type="application/json">{json.dumps(nd)}</script></html>'
a = p.parse_spotify_embed(html_alb)
assert a.tracks[0].cover_url=="https://i/640" and a.tracks[0].album=="Minha Lista" and a.tracks[1].track_no==2
print("spotify embed ok")

# 1b) capa por faixa via oEmbed: tenta 640 px e cai pra 300 px
import requests
seen = []
def fake_get_cover(u, **k):
    seen.append(u)
    if "oembed" in u:
        assert k["params"]["url"]=="https://open.spotify.com/track/AAA"
        return mock.Mock(json=lambda: {"thumbnail_url":"https://img/image/ab67616d00001e02abc"})
    if "ab67616d0000b273" in u:
        raise requests.HTTPError("404")
    return mock.Mock(content=b"jpg")
with mock.patch.object(p,"get",fake_get_cover):
    assert p.fetch_cover(c.tracks[0])==b"jpg"
assert seen==["https://open.spotify.com/oembed","https://img/image/ab67616d0000b273abc","https://img/image/ab67616d00001e02abc"], seen
print("capa oEmbed ok")

# 1c) origem YouTube: capa quadrada do YT Music (1200 px) e, em clipe (só 16:9), a thumbnail do vídeo
def fake_song(thumbs):
    return mock.Mock(get_song=lambda vid: {"videoDetails": {"thumbnail": {"thumbnails": thumbs}}})
yt = p.Track("Watson", ["Petite Meller"], cover_url="https://i.ytimg.com/vi/x/maxres.jpg", video_id="x")
seen.clear()
fake_img = lambda u, **k: (seen.append(u), mock.Mock(content=u.encode()))[1]
atv = [{"url": "https://yt3.googleusercontent.com/abc=w120-h120-l90-rj", "width": 120, "height": 120},
       {"url": "https://yt3.googleusercontent.com/abc=w544-h544-l90-rj", "width": 544, "height": 544}]
with mock.patch.object(p, "ytmusic", lambda: fake_song(atv)), mock.patch.object(p, "get", fake_img):
    assert p.fetch_cover(yt) == b"https://yt3.googleusercontent.com/abc=w1200-h1200-l90-rj"
omv = [{"url": "https://i.ytimg.com/vi/x/hq720.jpg", "width": 853, "height": 480}]
with mock.patch.object(p, "ytmusic", lambda: fake_song(omv)), mock.patch.object(p, "get", fake_img):
    assert p.fetch_cover(yt) == b"https://i.ytimg.com/vi/x/maxres.jpg"
print("capa YouTube ok")

# 2) Deezer com paginação
pages = {
 "https://api.deezer.com/playlist/1": {"title":"DZ","tracks":{"data":[{"title":"A","duration":100,"artist":{"name":"X"},"album":{"title":"Al","cover_xl":"c"}}],"next":"https://api.deezer.com/playlist/1/tracks?index=1"}},
 "https://api.deezer.com/playlist/1/tracks?index=1": {"data":[{"title":"B","duration":120,"artist":{"name":"Y"},"album":{"title":"Bl"}}]},
}
class R:
    def __init__(s,d): s.d=d
    def json(s): return s.d
with mock.patch.object(p,"get",lambda u,**k: R(pages[u])):
    c = p.resolve("https://www.deezer.com/br/playlist/1")
assert [t.title for t in c.tracks]==["A","B"] and c.tracks[0].album=="Al"
print("deezer paginação ok")

# 3) Regex dos links
assert p.SPOTIFY_RE.search("https://open.spotify.com/intl-pt/playlist/37i9dQZF1DX?si=x").groups()==("playlist","37i9dQZF1DX")
assert p.YT_RE.search("https://music.youtube.com/playlist?list=PLx")
print("regex ok")

# 3b) runtimes JS: deno primeiro, node/bun como alternativa
o = p.ydl_opts(quiet=True)
assert list(o["js_runtimes"]) == ["deno", "node", "bun"] and o["quiet"] is True
print("js runtimes ok")

# 3c) saída redirecionada não quebra com ▶/✔ (Windows usa cp1252 em pipe)
import os
env = {k: v for k, v in os.environ.items() if k not in ("PYTHONIOENCODING", "PYTHONUTF8")}
r = subprocess.run([sys.executable, "-c", "import playlist_dl as p; p.utf8_console(); print('▶ ✔ — ok')"],
                   capture_output=True, env=env, cwd=Path(__file__).resolve().parent.parent)
assert r.returncode == 0 and "▶ ✔ — ok" in r.stdout.decode("utf-8"), r.stderr
print("console utf-8 ok")

# 4) Escolha do resultado certo
t = p.Track("Evidências",["Chitãozinho & Xororó"],duration=281)
res = [
 {"videoId":"live","title":"Evidências (Ao Vivo)","artists":[{"name":"Chitãozinho & Xororó"}],"duration_seconds":300},
 {"videoId":"cover","title":"Evidências","artists":[{"name":"Fulano Cover"}],"duration_seconds":281},
 {"videoId":"good","title":"Evidências","artists":[{"name":"Chitãozinho & Xororó"}],"duration_seconds":283},
]
assert p.pick_best(t,res)["videoId"]=="good"
assert p.pick_best(t,[{"videoId":"x","title":"Outra coisa (karaoke)","artists":[{"name":"Z"}],"duration_seconds":30}]) is None
# acento/pontuação não atrapalham
t2 = p.Track("Evidencias",["Chitaozinho & Xororo"],duration=281)
assert p.pick_best(t2,[{"videoId":"ok","title":"Evidências","artists":[{"name":"Chitãozinho & Xororó"}],"duration_seconds":282}])["videoId"]=="ok"
# caso real: faixa que não existe no YT Music; candidatos com duração parecida mas sem artista nem título
t3 = p.Track("TEKU-ISING (Shirako Takamoto Theme) [Hot Wheels Acceleracers]",["TV-FM"],duration=173)
assert p.pick_best(t3,[
 {"videoId":"a","title":"AcceleRacers OST - Mark Mrdeza - Go","artists":[{"name":"Wordgamelive"}],"duration_seconds":166},
 {"videoId":"b","title":"Bassline","artists":[{"name":"DJCaponex"}],"duration_seconds":164},
 {"videoId":"c","title":"Battle Spec (Shirako Takamoto)","artists":[{"name":"AcePopcorn"}],"duration_seconds":158},
]) is None
assert p.pick_best(t3,[{"videoId":"ok","title":"Teku-Ising","artists":[{"name":"TV FM"}],"duration_seconds":174}])["videoId"]=="ok"
# "live" só como palavra inteira
assert p.score(p.Track("Oliver",["X"],duration=100),{"title":"Oliver","artists":[{"name":"X"}],"duration_seconds":100})==0
assert p.score(p.Track("Song",["X"],duration=100),{"title":"Song (Live)","artists":[{"name":"X"}],"duration_seconds":100})==40
print("matching ok")

# 5) Pipeline real: yt-dlp pós-processador + ffmpeg + tags, com arquivo local no lugar do YouTube
d = Path(tempfile.mkdtemp())
src = d/"src.webm"
subprocess.run(["ffmpeg","-v","error","-f","lavfi","-i","sine=frequency=440:duration=3","-c:a","libopus",str(src)],check=True)
t = p.Track("Teste",["Artista Teste"],album="Album X",track_no=3,cover_url="https://capa")
png = b"\x89PNG\r\n\x1a\n" + b"0"*100
def fake_get(u,**k):
    m = mock.Mock(); m.content=png; return m
real_ydl = __import__("yt_dlp").YoutubeDL
class FakeYDL(real_ydl):
    def download(self, urls):  # usa o arquivo local e roda o pós-processamento real do yt-dlp
        info = {"id":"x","ext":"webm","title":"t","url":src.as_uri(),"filepath":None}
        out = self.prepare_filename(info)
        Path(out).write_bytes(src.read_bytes()); info["filepath"]=out; info["__files_to_move"]={}
        self.post_process(out, info)
with mock.patch.object(p,"find_video",lambda t:"vid"), mock.patch.object(p,"get",fake_get), \
     mock.patch("yt_dlp.YoutubeDL",FakeYDL):
    st,name = p.download(t,d,"0")
mp3 = d/f"{name}.mp3"
assert st=="ok" and mp3.exists(), st
from mutagen.mp3 import MP3
from mutagen.id3 import ID3
tags = ID3(mp3); info = MP3(mp3).info
assert str(tags["TIT2"])=="Teste" and str(tags["TALB"])=="Album X" and str(tags["TRCK"])=="3" and tags.getall("APIC")[0].mime=="image/png"
print(f"download+tags ok: {mp3.name} {info.length:.1f}s {info.bitrate//1000}kbps")
assert p.download(t,d,"0")[0]=="pulado"
print("ALL OK")
