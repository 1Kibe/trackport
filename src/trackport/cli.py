"""Linha de comando do TrackPort.

Pipeline:
  1. lê a lista de faixas (Spotify pela Web API, opcional, ou pela página embed;
     Deezer pela API pública; YouTube/YouTube Music pelo yt-dlp)
  2. procura cada faixa no YouTube Music (ytmusicapi), escolhendo por duração, artista e título
  3. baixa o áudio com yt-dlp e converte pra MP3 com ffmpeg
  4. grava tags ID3 e capa com mutagen

Use só com conteúdo que você tem direito de baixar.
"""

from __future__ import annotations

import argparse
import concurrent.futures as cf
import shutil
import sys
import time

import requests

from trackport import __version__, downloader, library, matcher, naming, review
from trackport.downloader import download
from trackport.folders import FolderSettings, resolve_output
from trackport.sources import resolve
from trackport.sources.youtube import BROWSERS, check_browser
from trackport.utils import load_dotenv, utf8_console
from trackport.youtube_settings import YouTubeSettings

LABELS = {
    downloader.OK: "ok",
    downloader.SKIPPED: "pulado",
    downloader.NOT_FOUND: "não encontrado",
    downloader.FAILED: "falhou",
}


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(
        prog="trackport",
        description="Baixa playlists, álbuns e faixas do Spotify, Deezer e YouTube Music em MP3.",
    )
    ap.add_argument(
        "links", nargs="*", help="links de playlist, álbum ou faixa (sem link: abre a interface no navegador)"
    )
    ap.add_argument(
        "-o",
        "--out",
        default=None,
        help="pasta das músicas (padrão: Músicas/TrackPort, ou a escolhida na interface)",
    )
    ap.add_argument("-j", "--jobs", type=int, default=4, help="downloads em paralelo (padrão: 4)")
    ap.add_argument(
        "--bitrate",
        default="0",
        help="0 = VBR V0 (~245 kbps, recomendado) ou 128/192/256/320 CBR. "
        "A fonte do YouTube tem ~130-160 kbps: 320 não melhora nada, só aumenta o arquivo.",
    )
    ap.add_argument("--list", action="store_true", help="só lista as faixas, não baixa")
    ap.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    ui = ap.add_argument_group("Interface", "Usadas quando o trackport roda sem link.")
    ui.add_argument(
        "--host", default="127.0.0.1", help="endereço do servidor (padrão: 127.0.0.1, só este PC)"
    )
    ui.add_argument(
        "--port", type=int, default=8765, help="porta (padrão: 8765; usa outra se estiver ocupada)"
    )
    ui.add_argument("--no-open", action="store_true", help="não abre o navegador")
    ui.add_argument(
        "--app",
        action="store_true",
        help="abre numa janela própria em vez do navegador (precisa de: pip install 'trackport[desktop]')",
    )
    ui.add_argument(
        "--allow-host",
        action="append",
        default=[],
        metavar="NOME",
        help="nome ou IP aceito no cabeçalho Host quando --host expõe na rede (pode repetir)",
    )
    yt = ap.add_argument_group(
        "YouTube (opcional)",
        "Músicas curtidas (music.youtube.com/playlist?list=LM) e playlists privadas precisam da "
        "sua sessão: o yt-dlp lê os cookies do navegador onde você entrou no YouTube, só para "
        "listar as faixas. No Windows, use o Firefox (Chrome e Edge protegem os cookies).",
    )
    yt.add_argument(
        "--youtube-cookies",
        metavar="NAVEGADOR",
        default=None,
        help=f"navegador da sessão: {', '.join(BROWSERS)}; 'nao' desliga a escolha salva na interface",
    )
    sp = ap.add_argument_group(
        "Spotify API (opcional)",
        "Sem isso, o Spotify é lido pela página embed pública (até ~100 faixas, sem álbum). "
        "Configure em Configurações, na interface, ou por SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET "
        "(variável de ambiente ou arquivo .env).",
    )
    sp.add_argument(
        "--spotify-api",
        action="store_true",
        help="exige a API (erro se não houver credenciais). Com credenciais, a API já é usada por padrão",
    )
    sp.add_argument("--no-spotify-api", action="store_true", help="ignora credenciais e usa a página embed")
    sp.add_argument(
        "--spotify-login",
        action="store_true",
        help="login do usuário (PKCE): playlists privadas e Músicas Curtidas (link 'liked')",
    )
    sp.add_argument(
        "--no-browser", action="store_true", help="não abre o navegador no login (só imprime o link)"
    )
    return ap


def main(argv: list[str] | None = None) -> int:
    utf8_console()
    args = build_parser().parse_args(argv)

    load_dotenv()
    folders = FolderSettings()
    out, out_locked = resolve_output(args.out, folders)
    youtube = YouTubeSettings()
    youtube_locked = args.youtube_cookies is not None
    try:
        off = (args.youtube_cookies or "").strip().lower() in ("nao", "não", "no", "off")
        youtube_browser = None if off else check_browser(args.youtube_cookies) or youtube.browser()
    except ValueError as e:
        print(f"--youtube-cookies: {e}", file=sys.stderr)
        return 2
    from trackport.spotify_settings import SpotifySettings

    spotify = None if args.no_spotify_api else SpotifySettings()
    spotify_api = spotify_public = None
    if spotify:
        from trackport.web.server import is_exposed

        # Interface exposta à rede ou a um proxy: a sessão salva (Curtidas, playlists privadas)
        # não é usada, senão qualquer um que alcança o servidor veria o que é do dono. Na
        # interface, sem sessão válida o servidor avisa em vez de abrir o login e esperar; com
        # --spotify-login, faz como no terminal.
        session = None if args.links or not is_exposed(args.host, args.allow_host) else False
        spotify_api = spotify.build(
            user_auth=True if args.spotify_login else session,
            open_browser=not args.no_browser,
            interactive=bool(args.links) or args.spotify_login,
        )
        if (args.spotify_api or args.spotify_login) and not spotify_api:
            need = "SPOTIFY_CLIENT_ID" + ("" if args.spotify_login else " e SPOTIFY_CLIENT_SECRET")
            msg = f"Credenciais do Spotify ausentes: configure na interface ou defina {need}"
            print(f"{msg} (veja .env.example).", file=sys.stderr)
            return 2
        # pedidos de fora deste computador (proxy) usam a API sem a sessão; com --spotify-login, a
        # sessão vale para todos, como já está documentado
        spotify_public = spotify_api if args.spotify_login else spotify.build(user_auth=False)

    if not args.links:
        if not shutil.which("ffmpeg"):
            print(
                "Aviso: ffmpeg não encontrado no PATH; os downloads vão falhar até instalar.", file=sys.stderr
            )
        options = dict(
            out=out,
            out_locked=out_locked,
            folders=folders,
            host=args.host,
            port=args.port,
            bitrate=args.bitrate,
            workers=args.jobs,
            spotify_api=spotify_api,
            spotify_public=spotify_public,
            spotify=spotify,
            allow_hosts=args.allow_host,
            youtube=youtube,
            youtube_browser=youtube_browser,
            youtube_locked=youtube_locked,
        )
        if args.app:
            from trackport.desktop import run

            return run(**options)
        from trackport.web.server import serve

        return serve(open_browser=not args.no_open, **options)

    if not args.list and not shutil.which("ffmpeg"):
        print("ffmpeg não encontrado no PATH.", file=sys.stderr)
        return 2

    rc = 0
    for link in args.links:
        try:
            extra = {"youtube_browser": youtube_browser} if youtube_browser else {}
            col = resolve(link, spotify_api, **extra)
        except (ValueError, RuntimeError, requests.RequestException) as e:
            print(f"✖ {link}: {e}", file=sys.stderr)
            rc = 1
            continue
        print(f"\n▶ {col.name} — {len(col.tracks)} faixas")
        if args.list:
            for i, t in enumerate(col.tracks, 1):
                print(f"  {i:3}. {t.artist} - {t.title} ({t.duration}s)")
            continue
        outdir = library.playlist_dir(out, col.name)
        outdir.mkdir(parents=True, exist_ok=True)
        library.cleanup_temp(out)  # sobras de downloads interrompidos há mais de um dia
        stats: dict[str, int] = {}
        pending: list[str] = []  # músicas sem resultado certo: a escolha é feita na interface
        known = review.choices(out)
        saved: dict[int, str] = {}  # índice da faixa → nome do arquivo, para a lista .m3u8 em ordem
        t0 = time.time()
        with cf.ThreadPoolExecutor(max_workers=max(1, args.jobs)) as pool:
            futs = {
                pool.submit(
                    library.fetch, download, review.with_choice(t, known), out, outdir, args.bitrate
                ): i
                for i, t in enumerate(col.tracks)
            }
            for n, f in enumerate(cf.as_completed(futs), 1):
                try:
                    result, name = f.result()
                    status = LABELS.get(result, result)
                    if result in (downloader.OK, downloader.SKIPPED):
                        saved[futs[f]] = name
                except downloader.NeedsChoice as e:
                    track = col.tracks[futs[f]]
                    name = f"{track.artist} - {track.title}"
                    try:
                        slot = naming.choose_name(library.all_songs_dir(out), track, outdir)[0]
                        review.add(out, track, outdir.name, slot, e.options)
                        status = "para conferir"
                        pending.append(name)
                    except Exception:  # noqa: BLE001 — essa faixa falha, o resto da playlist segue
                        status = "erro: não consegui guardar para conferir"
                except matcher.SearchError:
                    status, name = "erro: sem resposta da busca", col.tracks[futs[f]].title
                except Exception as e:  # noqa: BLE001 — uma faixa com erro não derruba a playlist
                    status, name = f"erro: {e.__class__.__name__}", col.tracks[futs[f]].title
                key = status.split(":")[0]
                stats[key] = stats.get(key, 0) + 1
                print(f"  [{n}/{len(futs)}] {status:14} {name}")
        with library.playlist_lock(outdir):
            library.write_playlist(outdir, [saved[i] for i in sorted(saved)])
        print(f"  ✔ {stats} em {time.time() - t0:.0f}s → {outdir}")
        if pending:
            print(f"  ⚠ {len(pending)} música(s) para conferir, não baixadas.")
            print("    A escolha é feita na interface (rode trackport sem link):")
            for name in pending:
                print(f"      - {name}")
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
